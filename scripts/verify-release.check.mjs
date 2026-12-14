// Offline regression check for the release read-back (scripts/verify-release.mjs).
//
// The 0.2.0 incident: the registry listed a 0.2.0 metadata entry whose tarball
// URL answered 404, and `npm view` still printed "0.2.0". The read-back must
// fail on exactly that shape, on a tarball whose bytes do not match the
// recorded integrity, on a missing provenance attestation and on a `latest`
// tag that points elsewhere — and it must pass only when the tarball really
// downloads and matches.
//
// Run: node scripts/verify-release.check.mjs   (offline, deterministic)

import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease, integrityForSha512Hex } from './verify-release.mjs';

const NAME = '@arcasiles/ai-shell';
const VERSION = '0.2.1';
const publishScript = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'publish-release.mjs'
);

const tarball = Buffer.from('pretend this is the built tarball\n');
const integrity = `sha512-${createHash('sha512')
  .update(tarball)
  .digest('base64')}`;
const otherBytes = Buffer.from('some other bytes entirely\n');
const otherIntegrity = integrityForSha512Hex(
  createHash('sha512').update(otherBytes).digest('hex')
);
const provenance = {
  predicateType: 'https://slsa.dev/provenance/v1',
};

let fail = 0;
const expect = (label, condition, detail = '') => {
  if (condition) {
    console.log(`ok: ${label}`);
  } else {
    fail++;
    console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// A fake registry. `state` is rewritten between cases.
let base;
const state = {
  doc: null,
  tarballStatus: 200,
  tarballBytes: tarball,
  attestations: [provenance],
  onDocument: null,
};

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, base).pathname);
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (pathname === `/${NAME}`) {
    if (state.onDocument) state.onDocument();
    if (!state.doc) return json(404, { error: 'Not found' });
    return json(200, state.doc);
  }
  if (pathname === `/${NAME}/-/${VERSION}.tgz`) {
    if (state.tarballStatus !== 200) {
      res.writeHead(state.tarballStatus, { 'content-type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(state.tarballBytes);
  }
  if (pathname === `/-/npm/v1/attestations/${NAME}@${VERSION}`) {
    return json(200, { attestations: state.attestations });
  }
  json(404, { error: 'Not found' });
});

const documentFor = ({
  tag = VERSION,
  recordedIntegrity = integrity,
} = {}) => ({
  name: NAME,
  'dist-tags': { latest: tag },
  versions: {
    [VERSION]: {
      name: NAME,
      version: VERSION,
      dist: {
        tarball: `${base}/${NAME}/-/${VERSION}.tgz`,
        integrity: recordedIntegrity,
      },
    },
  },
});

const run = (options = {}) =>
  checkRelease({ registry: base, name: NAME, version: VERSION, ...options });

const reset = () => {
  state.doc = documentFor();
  state.tarballStatus = 200;
  state.tarballBytes = tarball;
  state.attestations = [provenance];
  state.onDocument = null;
};

base = await new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => {
    resolve(`http://127.0.0.1:${server.address().port}`);
  });
});

try {
  // 1. The exact 0.2.0 shape: metadata is there, the tarball 404s. Not published.
  reset();
  state.tarballStatus = 404;
  let result = await run();
  expect(
    'metadata with a 404 tarball is not published',
    !result.ready && result.versionExists,
    result.reason
  );
  expect(
    'the reason names the tarball status',
    result.reason.includes('404'),
    result.reason
  );

  // 2. Metadata with the version missing entirely: not published, and npm
  //    would still accept a publish.
  reset();
  state.doc = { name: NAME, 'dist-tags': {}, versions: {} };
  result = await run();
  expect(
    'a version missing from the document is not published',
    !result.ready && !result.versionExists,
    result.reason
  );

  // 3. The full proof: version, tarball, integrity, provenance, latest.
  reset();
  result = await run({ expectIntegrity: integrity });
  expect(
    'a downloadable tarball matching the recorded integrity is published',
    result.ready,
    result.reason
  );

  // 4. The registry's bytes are not the bytes its integrity claims.
  reset();
  state.tarballBytes = otherBytes;
  result = await run();
  expect(
    'a tarball that does not match its recorded integrity is rejected',
    !result.ready && result.versionExists && result.reason.includes('hashes'),
    result.reason
  );

  // 5. The registry holds different bytes than this build produced.
  reset();
  result = await run({ expectIntegrity: otherIntegrity });
  expect(
    'a registry entry for different bytes than this build is rejected',
    !result.ready && result.reason.includes('integrity'),
    result.reason
  );

  // 6. No provenance attestation: the publish did not come from this workflow.
  reset();
  state.attestations = [];
  result = await run();
  expect(
    'a tarball without SLSA provenance is rejected',
    !result.ready && result.reason.includes('provenance'),
    result.reason
  );

  // 7. `latest` still points at an older version.
  reset();
  state.doc = documentFor({ tag: '0.2.0' });
  result = await run();
  expect(
    'a version that is not latest is not a finished release',
    !result.ready && result.reason.includes('latest'),
    result.reason
  );

  // 8. Eventually-consistent registry: absent first, present on a later probe.
  reset();
  state.doc = null;
  let probes = 0;
  state.onDocument = () => {
    probes++;
    if (probes >= 3) state.doc = documentFor();
  };
  const lines = [];
  result = await run({
    waitSeconds: 5,
    intervalMs: 10,
    log: (line) => lines.push(line),
  });
  expect(
    'polling succeeds when the registry commits after the first probe',
    result.ready && probes >= 3 && lines.length >= 2,
    `ready=${result.ready} probes=${probes} lines=${lines.length}`
  );

  // 9-12. The publish script's guard rails, run as the real process against
  //       the fake registry. These paths decide before touching npm, so they
  //       work offline.
  const work = await mkdtemp(path.join(tmpdir(), 'release-check-'));
  const git = (args) =>
    execFileSync('git', args, {
      cwd: work,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'check',
        GIT_AUTHOR_EMAIL: 'check@example.invalid',
        GIT_COMMITTER_NAME: 'check',
        GIT_COMMITTER_EMAIL: 'check@example.invalid',
      },
    });
  try {
    await writeFile(
      path.join(work, 'package.json'),
      JSON.stringify({
        name: NAME,
        version: VERSION,
        publishConfig: { registry: base },
      })
    );
    git(['init', '-q']);
    git(['commit', '-q', '--allow-empty', '-m', 'check']);
    const outputFile = path.join(work, 'changesets-output.ndjson');
    const runPublishScript = (env) =>
      new Promise((resolve) => {
        execFile(
          process.execPath,
          [publishScript],
          {
            cwd: work,
            env: {
              ...process.env,
              RELEASE_IN_FLIGHT_SECONDS: '0',
              RELEASE_READ_BACK_INTERVAL_MS: '10',
              ...env,
            },
          },
          (error, stdout, stderr) =>
            resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr })
        );
      });
    const readOutput = () => readFile(outputFile, 'utf8').catch(() => null);

    // 9. No CHANGESETS_OUTPUT: changesets/action could never tag the release.
    reset();
    let published = await runPublishScript({ CHANGESETS_OUTPUT: '' });
    expect(
      'the publish script refuses to publish without CHANGESETS_OUTPUT',
      published.code !== 0 && published.stderr.includes('CHANGESETS_OUTPUT'),
      published.stderr.trim()
    );

    // 10. The version is already installable and tagged: a re-run publishes
    //     nothing and writes no tag event.
    reset();
    git(['tag', `v${VERSION}`]);
    published = await runPublishScript({ CHANGESETS_OUTPUT: outputFile });
    expect(
      'a re-run on an already installable, tagged version does nothing',
      published.code === 0 &&
        published.stdout.includes('nothing to publish') &&
        (await readOutput()) === null,
      published.stdout.trim()
    );

    // 11. Already installable but the tag is missing: a previous run
    //     published and never reached the tag step. This re-run finishes it.
    reset();
    git(['tag', '-d', `v${VERSION}`]);
    published = await runPublishScript({ CHANGESETS_OUTPUT: outputFile });
    expect(
      'an installable version without its tag gets the tag event',
      published.code === 0 &&
        published.stdout.includes('does not exist yet') &&
        (await readOutput())?.includes(
          JSON.stringify({
            type: 'git-tag',
            tag: `v${VERSION}`,
            packageName: NAME,
          })
        ),
      published.stdout.trim()
    );
    await rm(outputFile, { force: true });

    // 12. Metadata exists but the tarball 404s: npm will not accept the
    //     version again, so the script asks for a bump and creates no tag.
    reset();
    state.tarballStatus = 404;
    published = await runPublishScript({ CHANGESETS_OUTPUT: outputFile });
    expect(
      'a metadata-only version fails closed and writes no tag event',
      published.code !== 0 &&
        published.stderr.includes('not installable') &&
        (await readOutput()) === null,
      published.stderr.trim()
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
} finally {
  server.close();
}

if (fail > 0) {
  console.error(`FAIL: ${fail} release read-back check(s) failed`);
  process.exit(1);
}
console.log(
  'PASS: the release read-back fails closed on every partial publish'
);

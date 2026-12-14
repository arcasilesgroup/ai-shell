// The publish script changesets/action runs on the push that releases.
//
// Why not `npx changeset publish`: changesets v3.0.1 runs
// `npm publish --json` with piped stdio and treats exit code 0 as published
// (node_modules/@changesets/cli/dist/getPublishPlan.mjs: `if (exitCode === 0)
// return { result: 'published' }`); npm's output is swallowed on success. On
// 2026-12-14 that printed "Successfully published: @arcasiles/ai-shell@0.2.0"
// while the registry only ever got a metadata entry whose tarball answered
// 404 — the registry committed it three minutes after npm exited 0.
//
// So this script publishes the packed tarball with a direct
// `npm publish --access public --provenance`, leaves npm's own output in the
// job log, and calls the read-back itself. Only a registry proof that the
// tarball downloads and hashes to this build earns the git-tag event that
// makes changesets/action push `v<version>` and create the GitHub release.
// A failed proof exits non-zero and leaves no tag and no release behind.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkRelease, DEFAULT_REGISTRY } from './verify-release.mjs';

// The registry committed 0.2.0's metadata three minutes after npm had exited
// 0. A publish is allowed to take a while to show up, so the read-back polls
// for ten minutes before it calls the release failed.
const READ_BACK_SECONDS = Number(process.env.RELEASE_READ_BACK_SECONDS ?? 600);
const READ_BACK_INTERVAL_MS = Number(
  process.env.RELEASE_READ_BACK_INTERVAL_MS ?? 10000
);
// The same patience when a re-run sees metadata for this version without a
// usable tarball yet: the first run's publish may still be committing.
const IN_FLIGHT_SECONDS = Number(process.env.RELEASE_IN_FLIGHT_SECONDS ?? 300);

class ReleaseError extends Error {}

const fail = (message) => {
  throw new ReleaseError(message);
};

const log = (line) => console.log(line);
const npm = (args, options) =>
  execFileSync('npm', args, { encoding: 'utf8', ...options });

// Does the checkout already carry this release's tag? checkout fetches tags
// (fetch-depth: 0), so the answer is local.
const tagExists = (cwd, tag) => {
  const result = spawnSync('git', ['tag', '--list', tag], {
    cwd,
    encoding: 'utf8',
  });
  return result.status === 0 && result.stdout.trim() === tag;
};

async function main() {
  const cwd = process.cwd();
  const pkg = JSON.parse(
    await readFile(path.join(cwd, 'package.json'), 'utf8')
  );
  const { name, version } = pkg;
  const registry = pkg.publishConfig?.registry ?? DEFAULT_REGISTRY;

  // changesets/action only pushes tags and creates releases for events in
  // CHANGESETS_OUTPUT. Without it a successful publish would be incomplete,
  // so refuse before publishing anything.
  const outputFile = process.env.CHANGESETS_OUTPUT;
  if (!outputFile) {
    fail(
      'CHANGESETS_OUTPUT is not set; changesets/action would have no way to tag this release'
    );
  }

  const tag = `v${version}`;

  // Last step, and only on proof: hand the git tag to changesets/action, which
  // pushes `v<version>` and creates the GitHub release from CHANGELOG.md.
  const releaseTag = async () => {
    await appendFile(
      outputFile,
      `${JSON.stringify({ type: 'git-tag', tag, packageName: name })}\n`
    );
    log(`releasing ${tag} (changesets/action pushes the tag and release)`);
  };

  // Already on npm and installable: a re-run of an already-published merge.
  // If the tag is there too, there is nothing left to do. If a previous run
  // published but never reached the tag step (its read-back gave up), this
  // re-run finishes the job. A version with metadata but no usable tarball is
  // NOT this case: if it is still unusable after the in-flight wait, npm will
  // refuse the version forever, so fail loudly and ask for a bump.
  let before = await checkRelease({ registry, name, version, log });
  if (!before.ready && before.versionExists) {
    log(
      `${name}@${version} has registry metadata without an installable tarball; waiting for a commit that may still be in flight`
    );
    before = await checkRelease({
      registry,
      name,
      version,
      waitSeconds: IN_FLIGHT_SECONDS,
      intervalMs: READ_BACK_INTERVAL_MS,
      log,
    });
  }
  if (before.ready) {
    if (tagExists(cwd, tag)) {
      log(
        `${name}@${version} is already on ${registry}, installable and tagged ${tag}; nothing to publish.`
      );
    } else {
      log(
        `${name}@${version} is already on ${registry} and installable, but ${tag} does not exist yet; tagging it.`
      );
      await releaseTag();
    }
    return;
  }
  if (before.versionExists) {
    fail(
      `${name}@${version} already has a registry entry that is not installable (${before.reason}). npm will not accept this version again; bump the version with a changeset.`
    );
  }

  const packDir = await mkdtemp(path.join(tmpdir(), 'ai-shell-release-'));
  try {
    log(`packing ${name}@${version} from ${cwd}`);
    const packOutput = npm(['pack', '--json', '--pack-destination', packDir], {
      cwd,
    });
    const [packed] = JSON.parse(packOutput);
    const tarballPath = path.join(packDir, packed.filename);
    const tarball = await readFile(tarballPath);
    const sha512Hex = createHash('sha512').update(tarball).digest('hex');
    log(`packed ${tarballPath} (sha512 ${sha512Hex})`);

    const publishArgs = [
      'publish',
      tarballPath,
      '--access',
      'public',
      '--provenance',
      '--tag',
      'latest',
      '--registry',
      registry,
    ];
    log(`$ npm ${publishArgs.join(' ')}`);
    npm(publishArgs, { cwd, stdio: 'inherit' });

    const proof = await checkRelease({
      registry,
      name,
      version,
      expectIntegrity: `sha512-${Buffer.from(sha512Hex, 'hex').toString(
        'base64'
      )}`,
      waitSeconds: READ_BACK_SECONDS,
      intervalMs: READ_BACK_INTERVAL_MS,
      log,
    });
    if (!proof.ready) {
      fail(
        `${name}@${version} did not appear on ${registry} as an installable tarball: ${proof.reason}`
      );
    }
    log(proof.detail);
  } finally {
    await rm(packDir, { recursive: true, force: true });
  }

  // Last step, and only on proof: no proof, no tag, no GitHub release.
  await releaseTag();
  log(`published ${name}@${version} to ${registry}`);
}

main().catch((error) => {
  console.error(
    `FAIL: ${
      error instanceof ReleaseError ? error.message : error?.stack ?? error
    }`
  );
  process.exitCode = 1;
});

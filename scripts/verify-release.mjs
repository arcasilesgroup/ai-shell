// Fail-closed proof that a release really is installable from npm.
//
// Run 49398089723 (2026-12-14) showed why "the tool said it published" and
// "npm view <name>@<version> answers" are not proof: `changeset publish`
// printed "Successfully published: @arcasiles/ai-shell@0.2.0" and the registry
// even grew a 0.2.0 metadata entry, yet the tarball URL returned 404 — nobody
// could install it. `npm view` reads metadata, so it passed too.
//
// A version is only published when all of these hold:
//   1. the package document lists the version;
//   2. its tarball URL answers 200 and the bytes hash to dist.integrity;
//   3. its build carries a SLSA provenance attestation;
//   4. `latest` points at it (for a stable version).
// Anything less is a failure: the CLI exits non-zero.
//
// Run: node scripts/verify-release.mjs [--wait <seconds>] [--sha512 <hex>]
//                                      [--registry <url>] [--cwd <dir>]

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function integrityForSha512Hex(hex) {
  return `sha512-${Buffer.from(hex, 'hex').toString('base64')}`;
}

// npm's own escaping for a package name in a registry URL.
export function escapedName(name) {
  return name.replace(/\//g, '%2f');
}

const sha512Integrity = (bytes) =>
  `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

const hasProvenance = (body) =>
  (body?.attestations ?? []).some(
    (attestation) =>
      typeof attestation?.predicateType === 'string' &&
      attestation.predicateType.startsWith('https://slsa.dev/provenance/')
  );

async function probe({
  base,
  escaped,
  name,
  version,
  expectIntegrity,
  fetchImpl,
}) {
  // Not ready = the registry has not caught up (or lost the publish); retry.
  // Rejected = the registry holds something that will never become right
  //            (wrong bytes, no provenance); stop at once.
  const notReady = (reason, versionExists = false) => ({
    ready: false,
    retryable: true,
    versionExists,
    reason,
  });
  const rejected = (reason) => ({
    ready: false,
    retryable: false,
    versionExists: true,
    reason,
  });

  const docResponse = await fetchImpl(`${base}/${escaped}`, {
    headers: { accept: 'application/json' },
  });
  if (!docResponse.ok) {
    return notReady(`the package document answers ${docResponse.status}`);
  }
  const doc = await docResponse.json();
  const entry = doc.versions?.[version];
  if (!entry) {
    return notReady(`${version} is not in the package document`);
  }

  // From here on the registry already holds metadata for this version, so npm
  // will refuse to publish it again (`You cannot publish over the previously
  // published versions`). Callers use versionExists to say so out loud.
  const tarball = entry.dist?.tarball;
  const integrity = entry.dist?.integrity;
  if (!tarball || !integrity) {
    return notReady(`${version} has no tarball or integrity`, true);
  }
  if (expectIntegrity && integrity !== expectIntegrity) {
    return rejected(
      `registry integrity is ${integrity}, this build is ${expectIntegrity}`
    );
  }

  const tarballResponse = await fetchImpl(tarball);
  if (!tarballResponse.ok) {
    return notReady(
      `the tarball ${tarball} answers ${tarballResponse.status}`,
      true
    );
  }
  const bytes = Buffer.from(await tarballResponse.arrayBuffer());
  const actual = sha512Integrity(bytes);
  if (actual !== integrity) {
    return rejected(
      `the tarball hashes to ${actual}, the registry says ${integrity}`
    );
  }

  const attestationResponse = await fetchImpl(
    `${base}/-/npm/v1/attestations/${escaped}@${version}`,
    { headers: { accept: 'application/json' } }
  );
  if (!attestationResponse.ok) {
    return notReady(
      `the attestations endpoint answers ${attestationResponse.status}`,
      true
    );
  }
  if (!hasProvenance(await attestationResponse.json())) {
    return rejected(`${version} carries no SLSA provenance attestation`);
  }

  const latest = doc['dist-tags']?.latest;
  if (!version.includes('-') && latest !== version) {
    return notReady(`dist-tags.latest is ${latest}, not ${version}`, true);
  }

  return {
    ready: true,
    retryable: false,
    versionExists: true,
    reason: 'ok',
    tarball,
    integrity,
    bytes: bytes.length,
    detail: `${name}@${version}: ${tarball} (${bytes.length} bytes) matches ${integrity} and carries SLSA provenance`,
  };
}

// Poll until the version is provably on the registry or waitSeconds is spent.
export async function checkRelease({
  registry = DEFAULT_REGISTRY,
  name,
  version,
  expectIntegrity,
  waitSeconds = 0,
  intervalMs = 10000,
  fetchImpl = fetch,
  log = () => {},
}) {
  const base = registry.replace(/\/+$/, '');
  const escaped = escapedName(name);
  const deadline = Date.now() + waitSeconds * 1000;

  for (;;) {
    const result = await probe({
      base,
      escaped,
      name,
      version,
      expectIntegrity,
      fetchImpl,
    });
    if (result.ready || !result.retryable || Date.now() >= deadline) {
      return result;
    }
    log(`not on ${base} yet (${result.reason}); waiting`);
    await sleep(intervalMs);
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--wait') args.wait = Number(argv[++i]);
    else if (flag === '--sha512') args.sha512 = argv[++i];
    else if (flag === '--registry') args.registry = argv[++i];
    else if (flag === '--cwd') args.cwd = argv[++i];
    else throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = args.cwd ?? process.cwd();
  const pkg = JSON.parse(
    await readFile(path.join(cwd, 'package.json'), 'utf8')
  );
  const registry =
    args.registry ?? pkg.publishConfig?.registry ?? DEFAULT_REGISTRY;
  const result = await checkRelease({
    registry,
    name: pkg.name,
    version: pkg.version,
    expectIntegrity: args.sha512
      ? integrityForSha512Hex(args.sha512)
      : undefined,
    waitSeconds: args.wait ?? 0,
    log: (line) => console.log(line),
  });
  if (!result.ready) {
    console.error(
      `FAIL: ${pkg.name}@${pkg.version} is not installable from ${registry}: ${result.reason}`
    );
    process.exit(1);
  }
  console.log(`OK: ${result.detail}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(`FAIL: ${error?.stack ?? error}`);
    process.exit(1);
  });
}

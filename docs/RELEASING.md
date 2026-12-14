# Releasing

Two moving parts: a changeset says what changed, and CI turns it into a version, a
tarball and a registry entry. Nobody runs `npm publish` here. A new package name is
reserved first as an empty `0.0.0` (npm cannot trust a publisher for a package that
does not exist yet), so the workflow owns every version a person would install — see
[Moving from `@arcasilesgroup/ai-shell`](#moving-from-arcasilesgroupai-shell).

## The loop

1. **A changeset rides with the change.** Any PR that changes what a user gets adds a
   file to `.changeset/` (`just changeset` writes one): the bump it deserves (`patch`,
   `minor`, `major`) plus one paragraph in plain words — that paragraph becomes the
   changelog line.
2. **The release workflow opens the version PR.** Merging to `main` runs
   `.github/workflows/release.yml`, which opens or updates a `chore: version packages`
   PR. That PR applies the bump, writes `CHANGELOG.md`, and deletes the changeset files.
3. **Merging the version PR publishes.** The same workflow builds, packs and publishes
   that tarball to npmjs.com with a direct `npm publish --access public --provenance`
   (`scripts/publish-release.mjs`), then creates the tag and the GitHub release from
   the changelog. The `npm` environment is where a human gate belongs: with required
   reviewers set on it, a publish waits for a person.
4. **The workflow reads the result back, and waits for it.** On the push that
   publishes — the merge of the version PR, where the action reports
   `has-changesets=false` — the publish script polls the registry for up to ten minutes
   and the last workflow step runs the same check as
   `node scripts/verify-release.mjs --wait 600`. A version counts as published only
   when the package document lists it, its tarball URL answers 200 and hashes to
   `dist.integrity`, its build carries a SLSA provenance attestation, and `latest`
   points at it. Green means a person can `npm install` it; red means they cannot, and
   the tag and GitHub release were never created, because the publish script hands the
   tag to changesets/action last. On a push that only opens or updates the version PR
   the step is skipped: `changeset version` has just bumped `package.json` in the
   runner's working tree to a version that is not published yet, so asking npm for it
   there could only ever 404.

## The 0.2.0 publish, and why the read-back waits

Run 49398089723 (2026-12-14) printed
`Successfully published: @arcasiles/ai-shell@0.2.0`, created the `v0.2.0` tag and the
GitHub release, and then failed its own read-back with `E404` three seconds later.
For a while the registry showed nothing, which looked like a publish that never
happened. It had happened:

- npm signed the SLSA provenance at 21:33:20 and exited 0 at 21:33:22;
- the registry committed the package document at 21:36:29 — three minutes and seven
  seconds later — and its own publish attestation at 21:36:32;
- the tarball came out of the CDN a few minutes after that.

The publish was fine; the read-back asked once, three seconds in, and gave up. Three
lessons are now in the workflow and the scripts:

- **Wait for the registry.** `npm publish` exiting 0 means the registry accepted the
  request, not that the version is readable yet. The read-back polls instead of asking
  once. Re-running the workflow on `main` is also safe: `scripts/publish-release.mjs`
  sees an installable version already on npm, publishes nothing, and only creates the
  `v<version>` tag event if that tag is still missing.
- **Check the tarball, not `npm view`.** `npm view <name>@<version>` reads metadata,
  and metadata can exist while the tarball URL still answers 404. The check downloads
  the tarball and compares its SHA-512 with the integrity the registry recorded, so
  `@arcasiles/ai-shell@0.2.0` (25,716-byte tarball, `sha512-Ithzq1sZ…`, SLSA provenance
  from this workflow) is the proof that the version is installable.
- **Let npm speak, and publish directly.** changesets runs `npm publish --json` with a
  piped stdio and treats exit code 0 as published, swallowing the output on success.
  The publish script runs `npm publish` itself with its output in the job log, and
  publishes the exact tarball it packed, so the hash it later reads back is its own.
  The `v<version>` tag and the GitHub release are created from changesets/action only
  after that proof, so a publish that never becomes installable leaves no tag behind.

## What the publish needs, and why

- **No token anywhere.** Publication uses npm OIDC trusted publishing: this repository,
  this workflow file and the `npm` environment are registered once as a trusted
  publisher on npmjs.com, and CI trades its OIDC token (`id-token: write`) for a
  short-lived credential. A laptop cannot publish, and there is no secret to steal.
- **npm 11.5.1 or later.** That is the first npm CLI that performs the OIDC exchange.
  The npm bundled with Node 22 is 10.x: it falls back to classic auth and dies with
  `ENEEDAUTH`. The workflow installs its own npm for this reason.
- **Node 22.14.0 or later**, the version trusted publishing requires. Both are pinned
  in the workflow; changing either means re-reading npm's requirements first.
- **The registry is named in `package.json`.** `publishConfig` carries
  `registry: https://registry.npmjs.org/`, `access: public` and `provenance: true`, so
  the publish cannot land on GitHub Packages by inheritance — that is where the
  `@arcasilesgroup` scope lives, and it is not where public packages belong.
- **Provenance.** `provenance: true` attaches a signed, verifiable record that the
  tarball was built by this workflow from this commit. It is worth nothing if the
  publish comes from anywhere else, which is why the workflow is the only path.

## Moving from `@arcasilesgroup/ai-shell`

The public package moved from `@arcasilesgroup/ai-shell` to `@arcasiles/ai-shell`.

Public Arcasiles packages are published on npmjs.com under the `@arcasiles` scope;
private ones stay on GitHub Packages under `@arcasilesgroup`. A project that routes
`@arcasilesgroup` to GitHub Packages cannot install an npmjs-only package from that
same scope, so the packages that are public move out of it.

**The new name already exists.** `@arcasiles/ai-shell` holds two placeholder versions,
`0.0.0-stage` and `0.0.0`, published 2026-12-14. They carry no binary and say so in
their description: they exist because npm will not let you configure a trusted
publisher for a package that does not exist yet, and reserving the name that way beats
publishing a first version by hand — a hand-published tarball would carry no
provenance. The trusted publisher for `arcasilesgroup/ai-shell`, workflow file
`release.yml` and environment `npm` was configured at the same time.

That leaves no interactive publish.

**That release already happened.** The `chore: version packages` PR merged, CI built
it, published `@arcasiles/ai-shell@0.2.0` with provenance, tagged it `v0.2.0`, moved
`latest` off the `0.0.0` placeholder and created the GitHub release — the job only went
red because its read-back asked the registry too early (see
[The 0.2.0 publish](#the-020-publish-and-why-the-read-back-waits)). `npm install -g
@arcasiles/ai-shell` installs 0.2.0. No extra publish or version bump is needed.

The trusted publisher that makes this work was configured at the same time as the
placeholders: npmjs.com → `@arcasiles/ai-shell` → Settings → Trusted publishing: GitHub
Actions, repository `arcasilesgroup/ai-shell`, workflow file `release.yml`, environment
`npm`. If a publish ever fails with `ENEEDAUTH`, look there first; it can be re-added
without publishing anything, because the package already exists.

**The rest is one-time maintainer cleanup, and none of it blocks publishing.** It needs
a maintainer's own `npm login` on npmjs.com; the workflow publishes with OIDC, does not
read the old name, and does not care whether the old package is deprecated yet.

1. **Require 2FA for publishes on the new package:**

   ```sh
   npm access set mfa=publish @arcasiles/ai-shell
   ```

2. **Deprecate the old package on npmjs.com,** so anyone still installing it reads the
   move (this is the step that needs the maintainer's npm login — a one-time act, and
   publishing the new name does not wait on it):

   ```sh
   npm deprecate @arcasilesgroup/ai-shell "Moved to @arcasiles/ai-shell: npm uninstall -g @arcasilesgroup/ai-shell && npm install -g @arcasiles/ai-shell"
   ```

   Deprecate, never unpublish: the old versions keep working for whoever has one
   installed. The new name's placeholders stay too — they cost nothing and 0.0.0 is a
   legal version that needs no cleanup.

Tags keep the `v<version>` shape — this is a single package at the repository root, so
changesets tags `v<version>` (for example `v0.2.0`) whatever the package is called. The
existing `v0.1.2` tag keeps its name and does not collide with `v0.2.0`.

Historical `CHANGELOG.md` entries keep the old name. They describe what shipped then,
and rewriting them would make the record lie.

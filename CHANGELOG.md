# Changelog

## 0.2.0

### Minor Changes

- [#45](https://github.com/arcasilesgroup/ai-shell/pull/45) [`231c6fc`](https://github.com/arcasilesgroup/ai-shell/commit/231c6fc4bd484be9f5102bb62740d90db442660d) Thanks [@soydachi](https://github.com/soydachi)! - The package moved to `@arcasiles/ai-shell` (was `@arcasilesgroup/ai-shell`). Public Arcasiles packages are published on npmjs.com under the `@arcasiles` scope; private ones stay on GitHub Packages under `@arcasilesgroup`, and a project that routes `@arcasilesgroup` to GitHub Packages cannot install an npmjs-only package from that same scope.

  Nothing else moves: the binaries are still `ai` and `ai-shell`, the config file is still `~/.ai-shell`, and every provider, language and setting works as it did. `ai update` now updates the new name.

  To switch:

  ```sh
  npm uninstall -g @arcasilesgroup/ai-shell && npm install -g @arcasiles/ai-shell
  ```

  The old name keeps its versions; it is deprecated, not unpublished, and receives no further releases.

### Patch Changes

- [#45](https://github.com/arcasilesgroup/ai-shell/pull/45) [`231c6fc`](https://github.com/arcasilesgroup/ai-shell/commit/231c6fc4bd484be9f5102bb62740d90db442660d) Thanks [@soydachi](https://github.com/soydachi)! - Three transitive dependencies move to their patched versions: `cross-spawn` 6.0.6 → 6.0.10 and 7.0.6 → 7.1.2 (command and argument injection on Windows when spawning), and `follow-redirects` 1.16.0 → 1.16.3 (credential headers leaking across redirects). No API, option or behaviour change; `npm audit --omit=dev` reports no vulnerabilities.

## 0.1.2

### Patch Changes

- [#28](https://github.com/arcasilesgroup/ai-shell/pull/28) [`1ffee63`](https://github.com/arcasilesgroup/ai-shell/commit/1ffee636ead237aff92139b929b95e0179bb2cb9) Thanks [@soydachi](https://github.com/soydachi)! - Pin @nexssp/os to exactly 2.0.36. The caret range let npm resolve 2.1.x for fresh installs, and those tarballs are missing legacy.mjs while their exports map points at it: every `ai` invocation died with ERR_MODULE_NOT_FOUND. Verified against the published 0.1.1 from the registry.

## 0.1.1

### Patch Changes

- [#22](https://github.com/arcasilesgroup/ai-shell/pull/22) [`f55e673`](https://github.com/arcasilesgroup/ai-shell/commit/f55e673fbef6fd7082bcc10db20b3fe130167fa5) Thanks [@soydachi](https://github.com/soydachi)! - Fix "Something went wrong" after `Your script:`. The first generation stream was consumed twice (script + explanation readers), which killed the process with an unhandled "Cannot iterate over a consumed stream" rejection, and any mid-stream provider error left the read promise unsettled so the CLI hung on a spinner with no message. The explanation now always comes from its own request, stream errors reject with a readable `KnownError`, and the keypress listener is removed when a stream ends.

## 0.1.0

- Initial fork from BuilderIO/ai-shell 1.0.12 (MIT), under the Arcasiles org.
- Config keys renamed to `API_KEY` / `API_ENDPOINT`, with backward-compatible reading of `OPENAI_*` keys in `~/.ai-shell`.
- New provider wizard: `ai config` (presets for OpenAI, NaN Builders, OpenRouter, Groq, Together, Ollama, LM Studio, llama.cpp, or a custom endpoint; real model listing and a connection test) plus `ai config test`.
- Redesigned action selector: no emojis by default (`ICONS=plain`); optional `ICONS=nerd` for Nerd Font glyphs. Configurable from `ai config` → Icons.
- 429/generic error messages rewritten without references to any specific provider.
- Hint line when a prompt yields no shell command (suggests `ai chat`).
- README and CHANGELOG rewritten from scratch; upstream history pruned.

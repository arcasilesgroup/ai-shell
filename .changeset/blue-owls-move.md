---
'@arcasiles/ai-shell': minor
---

The package moved to `@arcasiles/ai-shell` (was `@arcasilesgroup/ai-shell`). Public Arcasiles packages are published on npmjs.com under the `@arcasiles` scope; private ones stay on GitHub Packages under `@arcasilesgroup`, and a project that routes `@arcasilesgroup` to GitHub Packages cannot install an npmjs-only package from that same scope.

Nothing else moves: the binaries are still `ai` and `ai-shell`, the config file is still `~/.ai-shell`, and every provider, language and setting works as it did. `ai update` now updates the new name.

To switch:

```sh
npm uninstall -g @arcasilesgroup/ai-shell && npm install -g @arcasiles/ai-shell
```

The old name keeps its versions; it is deprecated, not unpublished, and receives no further releases.

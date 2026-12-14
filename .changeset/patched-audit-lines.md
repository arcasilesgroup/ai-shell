---
'@arcasiles/ai-shell': patch
---

Three transitive dependencies move to their patched versions: `cross-spawn` 6.0.6 → 6.0.10 and 7.0.6 → 7.1.2 (command and argument injection on Windows when spawning), and `follow-redirects` 1.16.0 → 1.16.3 (credential headers leaking across redirects). No API, option or behaviour change; `npm audit --omit=dev` reports no vulnerabilities.

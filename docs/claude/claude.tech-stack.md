# Tech Stack

| Concern | Tool |
|---------|------|
| Language | Vanilla JS (ES2020+), no framework, no bundler |
| Build | `node build.js` copies the tree to `dist/chromium` and `dist/firefox` and packs `dist/steam-ignore-like-a-pro-<version>-<platform>.zip` (stale packages removed first). `PLATFORM_EXCLUDES` drops `src/background.js`, `src/sw-handoff.js` and `src/queue-opener.js` from Firefox, and `manifestFor` writes Firefox's content scripts from the Chromium list less those. `--test` builds `dist/<platform>-test` with an empty stub SW and skips packing |
| Tests | Playwright. `npm test` (both builds, then the Chromium project), `npm run test:units`, `npm run test:auth` (manual Steam login), `npm run test:ff`, `npm run test:slow`, `npm run test:canary`. E2E runs the built `dist`, so build first |
| Lint | ESLint with `@eslint/js` recommended (`npm run lint`, `eslint.config.js`), also in CI. Versions pinned exact and audited before each release |
| Storage | `chrome.storage.local` (persistent), `sessionStorage` (per tab) |
| API | Steam `POST /recommended/ignorerecommendation/` (ignore, `remove=1` to un-ignore) |

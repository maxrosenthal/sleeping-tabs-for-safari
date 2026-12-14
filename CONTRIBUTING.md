# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Ground rules

These are what the project promises its users, so changes need to keep them:

- No network requests from the extension, apart from the optional images on sleeping tabs (YouTube thumbnail, the thumbnail or preview image a page names itself) and the favicon.
- No analytics, telemetry, accounts or remote code.
- No new permissions unless there is no other way, with the reason added to the README.
- Plain HTML, CSS and JavaScript in `extension/`: no frameworks and no build step, so the folder can be loaded into Safari as it is.

## Setup

```sh
npm test                          # unit tests (Node 20+), no install needed
npm ci && npx playwright install chromium
npm run test:smoke                # end-to-end test in headless Chromium
```

To try changes in Safari, load `extension/` via Safari > Settings > Developer > "Add Temporary Extension...", or double-click `Open in Xcode.command` and press Run.

## Where things live

- `extension/lib/core.js` holds the pure logic (URL handling, YouTube parsing, rules, relaunch recovery). Put new logic there when you can, and cover it in `test/unit/`.
- `extension/background.js` wires browser events to that logic. The background script can be stopped at any time, so keep state in `storage.local`, never in variables.
- `test/smoke/` runs the real extension in Chromium against stubbed pages.
- If you change how something looks, run `npm run screenshots` to refresh the README images.

## Releases

Maintainers bump `version` in `extension/manifest.json` and `package.json`, add an entry to `CHANGELOG.md`, then run Actions > Release > "Run workflow" on GitHub (or push a tag like `v0.2.0`). The workflow builds the app and creates a draft release to review and publish.

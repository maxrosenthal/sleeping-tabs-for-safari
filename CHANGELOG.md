# Changelog

## 0.1.1

- The placeholder page now validates the favicon and the wake address from its query string before using them (only http(s) addresses, plus raster data URLs for the dimmed favicon). Found by CodeQL code scanning.
- CI: GitHub Actions updated to versions that run on Node 24.

## 0.1.0

First public version.

- Suspends idle background tabs to a placeholder page; never the active, pinned, playing, edited, allow-listed or private ones.
- YouTube: thumbnail placeholder, saved playback position, playlists kept, autoplay handled.
- Popup, keyboard shortcuts, pause, allow-list, settings page with recovery list and diagnostics.
- Survives a Safari relaunch despite Safari's per-launch extension address.
- Xcode project generator (`Open in Xcode.command`) and build, notarisation and release scripts.

# Changelog

## 0.3.0

- Closed a sleeping tab by mistake? Safari's Reopen Closed Tab (Cmd+Shift+T) brings it back as an empty tab, and Sleeping Tabs now fills it in again when it reappears in its old place. For the last tab in a window, where new tabs also open, press Option+Shift+T afterwards. Can be turned off in Settings > Recovery.
- Closed sleeping tabs are kept for a day. Option+Shift+T reopens the last one, the popup offers a Reopen button for an hour, and Settings > Recovery has a "Recently closed" list.
- Diagnostics shows the last empty tab Sleeping Tabs saw and whether it was restored.

## 0.2.0

- Video pages on Nebula and other sites get the YouTube-style sleeping card: thumbnail, play button, channel and progress bar, and the playback position is restored after waking. The "YouTube" section in Settings is now called "Videos" and its two options apply to all video sites.
- Sleeping tabs of other sites show the page's own preview image (`og:image`), for example the channel picture on YouTube channel pages or an article's photo. Square images and logos are shown whole over a blurred backdrop. Can be turned off in Settings.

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

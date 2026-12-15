# Changelog

## Unreleased

- Closed sleeping tabs can be brought back. If Safari's Reopen Closed Tab restores one as a blank tab, or without its address details, Sleeping Tabs puts the sleeping page back. Closed sleeping tabs are kept for a day: the popup offers to reopen the last one, Option+Shift+T does the same, and Settings > Recovery lists them all.
- Safari's Reopen Closed Tab brings a sleeping tab back as a completely empty tab, without address or title. Sleeping Tabs now recognises it by its position (same window and place, within a minute) and fills it in. At the end of a window, where new tabs also open, it cannot tell the difference; there, Option+Shift+T or the popup's Reopen button fills the empty tab instead of opening another one. Can be turned off in Settings > Recovery, and Diagnostics shows the last empty tab it saw.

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

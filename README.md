<p align="center">
  <img src="docs/images/logo.svg" width="112" height="112" alt="Sleeping Tabs for Safari logo">
</p>

<h1 align="center">Sleeping Tabs for Safari</h1>

<p align="center">
  A free, open-source tab suspender for Safari on macOS.<br>
  Puts tabs you are not using to sleep to free memory, keeps YouTube and Nebula thumbnails visible, and resumes videos where you left off.
</p>

<p align="center">
  <a href="https://github.com/maxrosenthal/sleeping-tabs-for-safari/actions/workflows/ci.yml"><img src="https://github.com/maxrosenthal/sleeping-tabs-for-safari/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Safari-macOS-6a5acd.svg" alt="Safari on macOS">
  <img src="https://img.shields.io/badge/telemetry-none-2ea44f.svg" alt="No telemetry">
</p>

<p align="center">
  <img src="docs/images/suspended-youtube.jpg" width="820" alt="A sleeping YouTube tab: full-size thumbnail, title, channel and a progress bar at the saved position">
</p>

Keeping dozens of tabs open in Safari costs gigabytes of RAM. Chrome has Memory Saver and
Edge has sleeping tabs, but Safari has no built-in way to unload tabs you are not using.
Sleeping Tabs for Safari adds it: idle background tabs are swapped for a lightweight
placeholder page, and the page comes back when you click it. The tab stays where it was, with
its title, so your tab bar and Tab Overview look the same.

It was built for a YouTube watch-later queue kept in tabs: a sleeping YouTube tab shows the
video's thumbnail, title, channel and how far you got, and waking it continues playback at
that point.

MIT licensed. No telemetry, no accounts, no server, no premium tier.

## Features

**Automatic sleep**
- Puts background tabs to sleep when they have been idle longer than a set time (30 minutes by default, or never).
- Leaves alone: the active tab of every window, pinned tabs, tabs playing audio or video, tabs with unsaved form input, allow-listed sites, and private windows.
- Pause for an hour or until Safari relaunches.

**YouTube**
- Saves the playback position and resumes there (`t=` is added, playlists are kept).
- Shows the video thumbnail full-size, so sleeping videos stay recognisable in Tab Overview.
- Handles autoplay and playlists that moved on to another video in a background tab.

**Nebula and other video sites**
- Video pages on other sites get the same card as YouTube: thumbnail, play button, title, channel and a progress bar. Tested with Nebula, and works on any site that plays video in the page itself and names a thumbnail for link previews.
- Saves the playback position and seeks back to it once the woken page has loaded its player. If the site already resumed within a few seconds of that spot, it is left alone.
- Players inside an embedded frame (a Vimeo player on a blog, for example) are not read; those pages get a plain card.

**Other sites**
- Shows the page's own preview image, the one link previews use: a channel picture on YouTube channel pages, the photo of a news article. Pages without one get a plain card with title and favicon.

**Control**
- Toolbar popup: put this tab to sleep, put all other tabs to sleep, wake all tabs, never put this site to sleep, reopen the sleeping tab you just closed.
- Keyboard shortcuts: Option+Shift+S (sleep or wake this tab), Option+Shift+O (put other tabs to sleep), Option+Shift+W (wake all), Option+Shift+T (reopen the last closed sleeping tab).
- Closed a sleeping tab by mistake? Safari's Reopen Closed Tab (Cmd+Shift+T) brings it back as an empty tab, and Sleeping Tabs fills it in again when it reappears in its old place. For the last tab in a window, press Option+Shift+T afterwards. Closed sleeping tabs are also listed for a day under Settings > Recovery.
- Click, Enter or Space wakes a tab. Switching to a tab does not, so you can browse sleeping tabs without loading each one.

**Survives a Safari relaunch.** Sleeping tabs keep working after you quit and reopen Safari (see [How it works](#how-it-works)).

<p align="center">
  <img src="docs/images/suspended-grid.jpg" width="860" alt="Six sleeping YouTube tabs, each showing its thumbnail, title and progress">
</p>

<table>
  <tr>
    <td align="center" width="38%"><img src="docs/images/popup.png" width="300" alt="Toolbar popup"><br><sub>Toolbar popup</sub></td>
    <td align="center"><img src="docs/images/settings.png" width="460" alt="Settings page"><br><sub>Settings</sub></td>
  </tr>
</table>

## Install

Sleeping Tabs needs Safari 16.4 or later on macOS.

### Download a release

1. Download `SleepingTabs-<version>-macOS.zip` from [Releases](https://github.com/maxrosenthal/sleeping-tabs-for-safari/releases) and unzip it.
2. Move `Sleeping Tabs for Safari.app` to your Applications folder and open it. macOS says it cannot verify the app, because releases are not yet notarised by Apple. Go to System Settings > Privacy & Security, scroll down, click "Open Anyway" and confirm.
3. In Safari, turn on Settings > Advanced > "Show features for web developers", then Settings > Developer > "Allow unsigned extensions".
4. Safari > Settings > Extensions: tick Sleeping Tabs, click "Edit Websites..." and set "Other Websites" to Allow. Sleeping Tabs needs this to check whether a tab is playing or has unsaved input before putting it to sleep.

Safari switches "Allow unsigned extensions" off every time it quits, so you have to tick it again after each Safari launch. Until you do, sleeping tabs show an error page; Sleeping Tabs repairs them as soon as it runs again. This step goes away once releases are signed with an Apple Developer ID (see [Roadmap](#roadmap)). Until then, [building it yourself](#build-it-yourself) with a free Apple Account avoids it.

Every release is built from the tagged source by [GitHub Actions](.github/workflows/release.yml), and the release page lists SHA-256 checksums.

### Try it without installing anything

Download `SleepingTabs-<version>-extension.zip` (or clone this repository), then Safari > Settings > Developer > "Add Temporary Extension..." and pick the `extension` folder. Safari removes temporary extensions when it quits.

### Build it yourself

This is the way to avoid "Allow unsigned extensions" today: a build signed with your own Apple Account, even a free one, runs in Safari without it, and you can copy the app to your other Macs.

1. Install Xcode from the App Store, open it once, and add your Apple Account under Xcode > Settings > Accounts.
2. Download or clone this repository and double-click `Open in Xcode.command` in Finder. It creates the Xcode project and opens it.
3. Select each of the two targets, set Signing & Capabilities > Team to your account, choose "My Mac" and press Run.
4. In Safari > Settings > Extensions, tick Sleeping Tabs for Safari and allow it on all websites.
5. To keep the app, use Product > Show Build Folder in Finder and copy `Products/Debug/Sleeping Tabs for Safari.app` to Applications. If you downloaded a release before, move that copy to the Trash so Safari does not list the extension twice.

If Xcode stops with "Embedded binary's bundle identifier is not prefixed with the parent app's bundle identifier", the two targets' identifiers no longer match. Under Build Settings > Product Bundle Identifier (expand it to see Debug and Release), the extension's identifier must be the app's plus `.Extension`, for example `io.github.yourname.SleepingTabs` and `io.github.yourname.SleepingTabs.Extension`. Change the same value in `ViewController.swift`, then use Product > Clean Build Folder and Run again.

From the command line, `scripts/build-safari.sh` does the same; see the comments at the top of the script for signing options.

## How it works

Safari does not support `tabs.discard()`, the API other browsers use to unload a tab
([WebKit bug 265970](https://bugs.webkit.org/show_bug.cgi?id=265970)). The only way for an
extension to free a tab's memory is to navigate it somewhere cheap. Sleeping Tabs navigates the
tab to its own page and puts everything needed to restore it into that page's address:
original URL, title, favicon, video position and channel. Suspending and waking replace the
history entry, so the Back button is not cluttered with placeholders.

Safari gives an extension a new random address (`safari-web-extension://<UUID>/`) every time
it launches, so sleeping tabs restored after a relaunch can point at an address that no
longer exists. Sleeping Tabs detects those tabs at startup and moves them to the current
address. It also keeps a local registry of sleeping tabs, which it uses if Safari restores a
tab without its address details. Anything it cannot match is listed for 14 days under
Settings > Recovery. [docs/relaunch-experiment.md](docs/relaunch-experiment.md) explains how
to check what your Safari version does.

The background script keeps no state in memory, since Safari can stop it at any moment.
Settings, idle times and the registry live in the extension's local storage, and a
one-minute alarm drives the idle checks.

## Permissions

| Permission | Why |
| --- | --- |
| `tabs` | Read tab addresses and titles to find idle tabs, and navigate tabs to and from the placeholder. |
| `storage` | Settings, idle times and the list of sleeping tabs, stored locally. |
| `alarms` | The one-minute timer that checks for idle tabs. |
| `scripting` | Check a tab for playing media and unsaved input just before putting it to sleep, read the video position, and seek back to it after waking on sites other than YouTube. |
| Access to all websites | Needed for `scripting` to work on whatever site a background tab shows. |

No content script runs on every page and the extension fetches nothing itself. Its pages run
under a strict content security policy (no inline or remote script).

## Privacy

Sleeping Tabs has no server and sends nothing anywhere. The addresses, titles and video
positions of sleeping tabs are stored only on your Mac and are deleted when you wake or
close the tab. Private-window tabs are never stored. A sleeping tab loads two kinds of
images, both without a referrer: the YouTube thumbnail from `i.ytimg.com` on YouTube tabs, and
on other tabs the thumbnail or preview image the page itself named, from wherever the page
keeps it (for Nebula, `images.nebula.tv`).
Turn off "Show the video thumbnail" and "Show the page's preview image" in Settings to get
a neutral card that loads nothing but the favicon.

## FAQ

**Does Safari have a built-in tab suspender like Chrome's Memory Saver?**
Not one you can control. macOS may unload background tabs under heavy memory pressure, but
there is no setting for it and no way to keep a tab's title and picture while it is unloaded.

**Does it work on iPhone or iPad?**
Not yet. It is built and tested for Safari on macOS.

**Is this like The Great Suspender, Auto Tab Discard or Edge's sleeping tabs?**
Yes, the same idea for Safari, which cannot use `tabs.discard()`. Sleeping Tabs uses a
placeholder page instead, and is open source and free.

**How much memory does it save?**
Roughly what each tab used before, minus a small placeholder page. YouTube tabs often use
several hundred MB each. To measure on your Mac, run `scripts/measure-memory.sh` before and
after putting tabs to sleep, or compare the Safari and "WebKit" entries in Activity Monitor.

**Why do I have to re-enable "Allow unsigned extensions"?**
Safari resets that setting at every launch for downloaded extensions that are not signed
with an Apple Developer ID. Signed, notarised releases need a paid Apple Developer account,
which this project does not have yet. If you build the app yourself with a free Apple Account
(see [Build it yourself](#build-it-yourself)), you do not need the setting at all.

**What happens if I uninstall it while tabs are asleep?**
Those tabs show an error page. The original address is in the `u=` part of the tab's URL.
Wake all tabs (Option+Shift+W in each window) before uninstalling.

## Known limitations

- Without website access, Sleeping Tabs cannot check tabs and leaves them alone (Settings > "Also put tabs to sleep that Sleeping Tabs cannot inspect" changes this).
- After a relaunch Safari loads background tabs only when you visit them. Tabs it has not loaded use little memory and are skipped until then.
- YouTube Shorts ignore the saved position and restart from the beginning.
- On sites other than YouTube the position is restored by seeking after the page loads. A site that needs you to log in again, or shows an ad first, can start from the beginning instead.

## Roadmap

- Developer ID signing and notarisation, so releases install without warnings and without "Allow unsigned extensions". Requires a paid Apple Developer account.
- Mac App Store distribution, if there is enough interest.

Ideas and bug reports are welcome in [Issues](https://github.com/maxrosenthal/sleeping-tabs-for-safari/issues).

## Development

```
extension/          the Safari web extension (Manifest V3), loadable as-is
  background.js     idle tracking, suspend and wake, relaunch recovery
  lib/core.js       pure logic shared with the tests
  suspended/        placeholder page
  popup/ options/   toolbar popup and settings page
scripts/            Safari build, notarisation, memory measurement, icons, screenshots
test/unit/          node --test unit tests
test/smoke/         end-to-end test in headless Chromium (Playwright)
```

```sh
npm test                       # unit tests, no dependencies
npm ci && npx playwright install chromium
npm run test:smoke             # loads the extension into headless Chromium
npm run screenshots            # regenerates docs/images
```

The extension uses `browser.*` with a `chrome.*` fallback, so the same folder runs in
Chromium for automated testing. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

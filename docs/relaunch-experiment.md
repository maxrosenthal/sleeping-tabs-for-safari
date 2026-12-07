# Relaunch experiment: what does Safari do with suspended tabs?

Safari gives every web extension a new random base URL (`safari-web-extension://<UUID>/`)
each time Safari launches. A suspended tab is an extension page, so after a relaunch its
URL may point at an origin that no longer exists. Reports disagree on whether Safari
rewrites open extension tabs to the new UUID and whether it keeps the query string.

Sleeping Tabs handles all three outcomes (see "Recovery paths" below), but knowing which one
your Safari version produces tells us which path does the work and whether anything is
lost. The extension records what it sees at every start, so the experiment needs no
developer tools.

## Steps (about 3 minutes)

1. Install Sleeping Tabs by any of the paths in the README and grant it access to all websites.
2. Open three ordinary tabs, for example two YouTube videos and one news article. Play one
   video for half a minute, then pause it.
3. In each of the three tabs, click the Sleeping Tabs toolbar button and choose
   "Suspend this tab". Each should turn into a placeholder (thumbnail for YouTube).
4. Open the Sleeping Tabs settings page (toolbar button > Settings) and scroll to
   "Diagnostics". Note the "Current base URL".
5. Quit Safari completely with Cmd+Q. Make sure Safari > Settings > General >
   "Safari opens with" is set to "All windows from last session" (otherwise the tabs are
   not restored at all).
6. Unsigned builds only: re-enable Safari > Settings > Developer > "Allow unsigned
   extensions". Safari turns it off at every launch, and the extension does not run until
   it is on again.
7. Relaunch Safari, wait about ten seconds, then click each of the three tabs.
8. Open the settings page again and read "Diagnostics".

## Reading the result

| Diagnostics row | Meaning |
| --- | --- |
| Base changed at last start | `true` confirms the per-launch UUID on this Safari version. |
| Placeholders on current base | Tabs Safari already rewrote to the new UUID itself (query intact). |
| Placeholders on an old base | Tabs still pointing at the dead UUID. Sleeping Tabs rewrote them ("Rewritten to current base"). |
| Placeholders without query | Safari kept the page but dropped `?u=...`. Sleeping Tabs refilled them from its registry ("Restored from registry"). |
| Tabs with hidden URL | Safari reported no URL at all for these tabs. Sleeping Tabs matched them by title where it could. |
| Marked lost | Entries that matched no tab. They show up in the popup and under "Recovery" for 14 days. |

Please also note what each tab looked like before you clicked it (placeholder, Safari
error page, blank) and whether clicking resumed the video at the saved time.

## Recovery paths

1. Safari rewrites the UUID and keeps the query: the placeholder loads normally. Nothing to do.
2. Safari keeps the old UUID: the tab shows an error until `runtime.onStartup`, the
   base-URL check at worker start, `tabs.onUpdated` or the next one-minute tick rewrites
   it to `runtime.getURL()` with the same query.
3. Safari drops the query: the registry in `storage.local` (original URL, title,
   favicon, video position, window/index hint) is matched by key, tab id or title, and
   the tab is reloaded with the full placeholder URL.

If none of these works on some future Safari version, the fallback is to park tabs on
`about:blank` or a `data:` URL and keep all state in storage. That would survive any UUID
change, but it costs the title and thumbnail in the tab bar and Tab Overview (an extension
cannot script `about:blank`, and Safari blocks most top-level `data:` navigations), which
defeats the point of the YouTube placeholders. So it is not implemented unless the
experiment shows it is needed.

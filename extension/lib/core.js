/*
 * Sleeping Tabs core: pure functions shared by the background worker, the extension
 * pages and the Node unit tests. No browser APIs in here.
 *
 * Loaded three ways:
 *   - importScripts() in the background service worker  -> globalThis.SleepingTabsCore
 *   - <script> in extension pages                         -> globalThis.SleepingTabsCore
 *   - require() in node --test                            -> module.exports
 */
(function (root, factory) {
  'use strict';
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.SleepingTabsCore = lib;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUSPENDED_PATH = '/suspended/suspended.html';
  const EXTENSION_SCHEMES = ['safari-web-extension:', 'chrome-extension:', 'moz-extension:'];
  const MIN_RESUME_SECONDS = 10;
  const MAX_FAVICON_URL_LENGTH = 2048;

  const DEFAULT_SETTINGS = Object.freeze({
    idleMinutes: 30, // 0 = never auto-suspend
    skipPinned: true,
    skipAudible: true, // tabs playing audio or video
    skipDirtyForms: true,
    suspendUninspectable: false, // suspend tabs the probe cannot read (no site access, not loaded)
    allowlist: [],
    youtubeSavePosition: true,
    youtubeThumbnails: true,
    pagePreviews: true, // the page's own preview image (og:image) on non-video sleeping tabs
    titlePrefix: '',
    dimFavicon: true,
    wakeOnFocus: false,
    restoreReopened: true, // refill sleeping tabs that Safari's Reopen Closed Tab brings back blank
  });

  /* ---------- settings ---------- */

  function normalizeSettings(raw) {
    const out = {};
    const src = raw && typeof raw === 'object' ? raw : {};
    for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
      const val = src[key];
      if (Array.isArray(def)) {
        out[key] = Array.isArray(val) ? val.map(normalizeDomain).filter(Boolean) : [];
      } else if (typeof val === typeof def) {
        out[key] = val;
      } else {
        out[key] = def;
      }
    }
    const idle = Number(out.idleMinutes);
    out.idleMinutes = Number.isFinite(idle) && idle > 0 ? Math.min(Math.round(idle), 10080) : 0;
    out.titlePrefix = String(out.titlePrefix).slice(0, 4);
    out.allowlist = Array.from(new Set(out.allowlist));
    return out;
  }

  /* ---------- URL helpers ---------- */

  function tryUrl(value, base) {
    try {
      return new URL(value, base);
    } catch (e) {
      return null;
    }
  }

  function isHttpUrl(value) {
    if (typeof value !== 'string') return false;
    const u = tryUrl(value);
    return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
  }

  // Returns `value` if it is an absolute http(s) URL, else ''. Use this for every address taken
  // from the placeholder's query string before it reaches the DOM or a navigation.
  function safeHttpUrl(value) {
    return isHttpUrl(value) ? value : '';
  }

  // Raster data URLs made by pageFaviconData() (no SVG: it can carry markup).
  const IMAGE_DATA_URL = /^data:image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]+={0,2}$/;

  // Returns `value` if it is safe as an <img>/<link rel=icon> source, else ''.
  function safeImageSrc(value) {
    if (typeof value !== 'string') return '';
    if (value.startsWith('data:')) return value.length <= 262144 && IMAGE_DATA_URL.test(value) ? value : '';
    return value.length <= MAX_FAVICON_URL_LENGTH ? safeHttpUrl(value) : '';
  }

  function hostOf(value) {
    const u = typeof value === 'string' ? tryUrl(value) : null;
    return u && (u.protocol === 'http:' || u.protocol === 'https:') ? u.hostname.toLowerCase() : '';
  }

  // "safari-web-extension://ABCD/" -> "safari-web-extension://abcd". URL.origin is "null"
  // for non-special schemes, so build it by hand.
  function originOf(u) {
    return (u.protocol + '//' + u.host).toLowerCase();
  }

  /* ---------- suspended page URLs ---------- */

  function buildSuspendedUrl(baseUrl, info) {
    const u = new URL(SUSPENDED_PATH.slice(1), baseUrl);
    const p = new URLSearchParams();
    if (info.title) p.set('t', String(info.title));
    p.set('u', String(info.url));
    if (info.favicon && isHttpUrl(info.favicon) && info.favicon.length <= MAX_FAVICON_URL_LENGTH) {
      p.set('f', info.favicon);
    }
    if (info.image && safeImageSrc(info.image) && isHttpUrl(info.image)) p.set('i', info.image);
    if (info.position >= 1) p.set('p', String(Math.floor(info.position)));
    if (info.duration > 0 && Number.isFinite(info.duration)) p.set('d', String(Math.floor(info.duration)));
    if (info.channel) p.set('c', String(info.channel));
    if (info.key) p.set('k', String(info.key));
    if (info.video) p.set('v', '1');
    u.search = p.toString();
    return u.toString();
  }

  function num(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  // Returns null unless `value` is a Sleeping Tabs placeholder URL (from any extension origin).
  // `hasPayload` is false when the query string is missing or carries no usable target URL.
  function parseSuspendedUrl(value) {
    if (typeof value !== 'string') return null;
    const u = tryUrl(value);
    if (!u || !EXTENSION_SCHEMES.includes(u.protocol)) return null;
    if (u.pathname !== SUSPENDED_PATH) return null;
    const sp = u.searchParams;
    const target = safeHttpUrl(sp.get('u'));
    const valid = target !== '';
    const origin = originOf(u);
    return {
      origin,
      base: origin + '/',
      url: valid ? target : null,
      title: sp.get('t') || '',
      favicon: safeHttpUrl(safeImageSrc(sp.get('f'))), // only http(s), never data: or javascript:
      image: safeHttpUrl(safeImageSrc(sp.get('i'))),
      position: num(sp.get('p')),
      duration: num(sp.get('d')),
      channel: sp.get('c') || '',
      key: sp.get('k') || '',
      video: sp.get('v') === '1',
      hasPayload: valid,
    };
  }

  function isSuspendedUrl(value) {
    return parseSuspendedUrl(value) !== null;
  }

  // If `value` is a placeholder URL on a different extension origin (Safari hands out a new
  // UUID per launch), returns the same path, query and hash on `currentBase`. Otherwise null.
  function rewriteToCurrentBase(value, currentBase) {
    const info = parseSuspendedUrl(value);
    if (!info) return null;
    const cur = tryUrl(currentBase);
    if (!cur) return null;
    const curOrigin = originOf(cur);
    if (info.origin === curOrigin) return null;
    const u = new URL(value);
    return cur.protocol + '//' + cur.host + u.pathname + u.search + u.hash;
  }

  /* ---------- YouTube ---------- */

  const YT_ID = /^[A-Za-z0-9_-]{11}$/;

  function parseTimestamp(value) {
    if (value === null || value === undefined) return null;
    const s = String(value).trim().toLowerCase();
    if (!s) return null;
    if (/^\d+(\.\d+)?s?$/.test(s)) return Math.floor(parseFloat(s));
    const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
    if (hms && (hms[1] || hms[2] || hms[3])) {
      return (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (+hms[3] || 0);
    }
    const colon = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
    if (colon) {
      return colon[3] !== undefined
        ? +colon[1] * 3600 + +colon[2] * 60 + +colon[3]
        : +colon[1] * 60 + +colon[2];
    }
    return null;
  }

  function parseYouTube(value) {
    const u = typeof value === 'string' ? tryUrl(value) : null;
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    let id = null;
    let kind = null;
    if (host === 'youtu.be') {
      id = u.pathname.slice(1).split('/')[0];
      kind = 'watch';
    } else if (host === 'youtube.com') {
      if (u.pathname === '/watch') {
        id = u.searchParams.get('v');
        kind = 'watch';
      } else {
        const m = /^\/(shorts|live)\/([^/]+)/.exec(u.pathname);
        if (m) {
          id = m[2];
          kind = m[1] === 'shorts' ? 'shorts' : 'watch';
        }
      }
    }
    if (!id || !YT_ID.test(id)) return null;
    return {
      id,
      kind,
      list: u.searchParams.get('list') || null,
      start: parseTimestamp(u.searchParams.get('t')),
    };
  }

  // Adds or replaces t=<seconds>s. Leaves other parameters (list=, index=, ...) alone.
  // Shorts ignore t=, so they are returned unchanged.
  function withTimestamp(value, seconds) {
    const yt = parseYouTube(value);
    if (!yt || yt.kind === 'shorts') return value;
    const s = Math.floor(Number(seconds));
    if (!(s >= MIN_RESUME_SECONDS)) return value;
    const u = new URL(value);
    u.searchParams.set('t', s + 's');
    return u.toString();
  }

  function thumbnailUrls(id) {
    return [
      'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg',
      'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
    ];
  }

  // "(3) Some video - YouTube" -> "Some video - YouTube" (drops the notification counter).
  function cleanTitle(title) {
    return String(title || '').replace(/^\(\d+\+?\)\s+/, '').trim();
  }

  function displayTitle(title, url) {
    let t = cleanTitle(title);
    if (parseYouTube(url)) t = t.replace(/\s+-\s+YouTube$/, '');
    return t;
  }

  // Picks the preview image for a non-video page from what the probe read: the og:image /
  // twitter:image URL and the og:title next to it. Returns '' when there is none, when it is
  // unsafe, or when it probably describes another page: single-page apps (YouTube among
  // them) often leave the previous page's meta tags in place, so the og:title has to match
  // the tab's title.
  function pickPreviewImage(meta, pageUrl, docTitle) {
    if (!meta || typeof meta !== 'object') return '';
    const image = safeImageSrc(meta.image);
    if (!image || !isHttpUrl(image)) return '';
    if (parseYouTube(pageUrl)) return ''; // videos use the real thumbnail
    const host = hostOf(pageUrl);
    if (/(^|\.)youtube\.com$/.test(host) && /\/img\/desktop\/yt_1200/.test(image)) return ''; // generic logo
    if (!titlesMatch(meta.title, docTitle)) return '';
    return image;
  }

  // True when two titles describe the same page, allowing for a site name or channel added
  // on either side ("Video | Nebula" and "Channel - Video"). Stale meta tags left behind by
  // single-page navigation name a different page and do not match. Missing titles match.
  const TITLE_SEPARATORS = /\s+[|\u2013\u2014\u00b7\u2022-]\s+/;
  function titlesMatch(a, b) {
    const norm = (t) => cleanTitle(t).toLowerCase().replace(/\s+/g, ' ').trim();
    const x = norm(a);
    const y = norm(b);
    if (!x || !y || x.includes(y) || y.includes(x)) return true;
    const parts = (t) => t.split(TITLE_SEPARATORS).filter((p) => p.length >= 8);
    return parts(x).some((p) => y.includes(p)) || parts(y).some((p) => x.includes(p));
  }

  // "Some video | Nebula" -> "Some video" when the page names its site "Nebula".
  function stripSiteName(title, siteName) {
    const t = String(title || '').trim();
    const site = String(siteName || '').trim();
    if (!site || t.length <= site.length) return t;
    const tail = t.slice(-site.length);
    if (tail.toLowerCase() !== site.toLowerCase()) return t;
    const head = t.slice(0, -site.length);
    const m = head.match(/\s+[|\u2013\u2014\u00b7\u2022:-]\s*$/);
    return m ? head.slice(0, m.index).trim() || t : t;
  }

  /*
   * Video pages on sites other than YouTube (Nebula, Vimeo, news sites with a player...).
   * `media` comes from the in-page probe: the main <video> element's state plus the page's
   * video metadata. Returns null when the page is not a video page.
   */
  function videoFromProbe(media, preview, pageUrl, docTitle) {
    if (!media || typeof media !== 'object' || !media.isVideo) return null;
    if (parseYouTube(pageUrl)) return null;
    const current = titlesMatch(preview && preview.title, docTitle); // meta tags describe this video
    const poster = safeHttpUrl(safeImageSrc(media.poster));
    const image = poster || pickPreviewImage(preview, pageUrl, docTitle);
    const site = String(media.siteName || '');
    let channel = current ? String(media.channel || '').trim() : '';
    if (channel && site && channel.toLowerCase() === site.toLowerCase()) channel = '';
    const live = Number(media.duration);
    const fromMeta = current ? Number(media.metaDuration) : 0;
    const duration = live > 0 && Number.isFinite(live) ? live : fromMeta > 0 && Number.isFinite(fromMeta) ? fromMeta : 0;
    const position = Number(media.currentTime) > 0 ? Number(media.currentTime) : 0;
    return {
      title: stripSiteName(cleanTitle(docTitle), site),
      image,
      channel: channel.slice(0, 200),
      duration,
      position: duration && position > duration ? 0 : position,
    };
  }

  function formatDuration(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
  }

  /*
   * YouTube updates the URL, the player and document.title at different moments. In a
   * background tab, autoplay or a playlist can move the player to the next video while
   * the title still names the previous one. `yt.videoId` and `yt.title` come from the
   * watch page itself (ytd-watch-flexy[video-id] and its <h1>), so prefer them and make
   * URL and title describe the same video.
   */
  function resolveYouTube(href, docTitle, yt) {
    const parsed = parseYouTube(href);
    const title = cleanTitle(docTitle);
    if (!parsed || !yt) return { url: href, title };
    let url = href;
    const id = typeof yt.videoId === 'string' && YT_ID.test(yt.videoId) ? yt.videoId : null;
    if (id && id !== parsed.id && parsed.kind === 'watch') {
      const u = new URL(href);
      const out = new URL('https://www.youtube.com/watch');
      out.searchParams.set('v', id);
      const list = u.searchParams.get('list');
      if (list) out.searchParams.set('list', list);
      // t= and index= belonged to the previous video.
      url = out.toString();
    }
    const metaTitle = typeof yt.title === 'string' ? yt.title.trim() : '';
    if (metaTitle && !title.includes(metaTitle)) {
      return { url, title: metaTitle + ' - YouTube' };
    }
    return { url, title };
  }

  // The URL a placeholder navigates back to.
  function wakeUrl(info, settings) {
    const url = safeHttpUrl(info && info.url);
    if (!url) return null;
    const s = settings || DEFAULT_SETTINGS;
    if (s.youtubeSavePosition && info.position >= MIN_RESUME_SECONDS) {
      return safeHttpUrl(withTimestamp(url, info.position)) || null;
    }
    return url;
  }

  /* ---------- allow-list ---------- */

  function normalizeDomain(input) {
    let s = String(input || '').trim().toLowerCase();
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
    s = s.split(/[/?#]/)[0];
    s = s.replace(/:\d+$/, '').replace(/^\*\./, '').replace(/^www\./, '').replace(/\.$/, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(s) ? s : '';
  }

  function domainMatches(host, domain) {
    if (!host || !domain) return false;
    const h = host.toLowerCase().replace(/^www\./, '');
    return h === domain || h.endsWith('.' + domain);
  }

  function isAllowlisted(url, list) {
    const host = hostOf(url);
    return !!host && (list || []).some((d) => domainMatches(host, normalizeDomain(d)));
  }

  // Adds the host, or removes every entry covering it. Returns { list, allowlisted }.
  function toggleDomain(list, url) {
    const host = normalizeDomain(hostOf(url) || url);
    const current = (list || []).map(normalizeDomain).filter(Boolean);
    if (!host) return { list: current, allowlisted: false };
    if (current.some((d) => domainMatches(host, d))) {
      return { list: current.filter((d) => !domainMatches(host, d)), allowlisted: false };
    }
    return { list: current.concat(host), allowlisted: true };
  }

  /* ---------- eligibility ---------- */

  function isPaused(state, now) {
    const s = state || {};
    return s.pausedUntilRelaunch === true || (typeof s.pausedUntil === 'number' && s.pausedUntil > now);
  }

  const yes = { ok: true, reason: null };
  const no = (reason) => ({ ok: false, reason });

  /*
   * Static checks that need only the tab object. mode:
   *   'auto'   - idle timer (all rules)
   *   'others' - "suspend other tabs in this window": all rules except idle time and pause
   *   'manual' - "suspend this tab": only refuses what cannot be suspended at all
   */
  function eligibility(tab, ctx) {
    const c = ctx || {};
    const settings = c.settings || DEFAULT_SETTINGS;
    const mode = c.mode || 'auto';
    if (!tab || typeof tab.url !== 'string') return no('no-url');
    if (isSuspendedUrl(tab.url)) return no('suspended');
    if (!isHttpUrl(tab.url)) return no('not-http');
    if (mode === 'manual') return yes;
    if (tab.active) return no('active');
    if (settings.skipPinned && tab.pinned) return no('pinned');
    if (settings.skipAudible && tab.audible) return no('audible');
    if (isAllowlisted(tab.url, settings.allowlist)) return no('allowlisted');
    if (mode === 'others') return yes;
    if (tab.incognito) return no('incognito');
    if (c.paused) return no('paused');
    if (!(settings.idleMinutes > 0)) return no('disabled');
    if (typeof c.lastActive !== 'number') return no('unknown-idle');
    if (c.now - c.lastActive < settings.idleMinutes * 60000) return no('recent');
    return yes;
  }

  // Checks that need the in-page probe result. `probe` is null when the script could not run.
  function probeVerdict(probe, settings) {
    const s = settings || DEFAULT_SETTINGS;
    if (!probe) return s.suspendUninspectable ? yes : no('uninspectable');
    if (s.skipAudible && probe.playing) return no('playing');
    if (s.skipDirtyForms && probe.dirty) return no('dirty-form');
    return yes;
  }

  /* ---------- registry and relaunch recovery ---------- */

  function randomKey() {
    const bytes = new Uint8Array(8);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function entryFromInfo(info, key, tab, now) {
    return {
      key,
      url: info.url,
      title: info.title || '',
      favicon: info.favicon || '',
      image: info.image || '',
      position: info.position || 0,
      duration: info.duration || 0,
      channel: info.channel || '',
      video: !!info.video,
      tabId: tab ? tab.id : null,
      windowId: tab ? tab.windowId : null,
      index: tab ? tab.index : null,
      suspendedAt: now || Date.now(),
      lost: false,
    };
  }

  /*
   * Matches open tabs against registry entries and decides what to fix. Pure: returns a plan.
   *
   * launch=true right after a browser start: tab ids from the registry are meaningless, and
   * entries that match no tab become "lost" (offered for reopening).
   * launch=false during a session: entries whose tab is gone become lost, entries whose tab
   * is still open but no longer suspended are stale (woken without us noticing).
   */
  function planRecovery(tabs, entries, currentBase, opts) {
    const launch = !!(opts && opts.launch);
    const byKey = new Map(entries.map((e) => [e.key, e]));
    const used = new Set();
    const plan = { rewrites: [], rebinds: [], restores: [], adopt: [], lost: [], stale: [] };
    const survey = { currentOrigin: 0, foreignOrigin: 0, payloadless: 0, unknownUrl: 0 };
    const orphans = [];
    const cur = tryUrl(currentBase);
    const curOrigin = cur ? originOf(cur) : '';

    for (const tab of tabs) {
      if (!tab.url) {
        survey.unknownUrl++;
        if (launch && tab.title) orphans.push(tab);
        continue;
      }
      const info = parseSuspendedUrl(tab.url);
      if (!info) continue;
      if (info.origin === curOrigin) survey.currentOrigin++;
      else survey.foreignOrigin++;
      const entry = info.key ? byKey.get(info.key) : undefined;
      if (info.hasPayload) {
        const rw = rewriteToCurrentBase(tab.url, currentBase);
        if (rw) plan.rewrites.push({ tabId: tab.id, url: rw });
        if (entry) {
          used.add(entry.key);
          if (entry.tabId !== tab.id || entry.lost) {
            plan.rebinds.push({ key: entry.key, tabId: tab.id, windowId: tab.windowId, index: tab.index });
          }
        } else {
          plan.adopt.push({ tab, info });
        }
      } else {
        survey.payloadless++;
        if (entry) {
          used.add(entry.key);
          plan.restores.push({ tabId: tab.id, key: entry.key, url: buildSuspendedUrl(currentBase, entry) });
        } else {
          orphans.push(tab);
        }
      }
    }

    for (const tab of orphans) {
      const free = entries.filter((e) => !used.has(e.key));
      const match =
        (!launch && free.find((e) => e.tabId === tab.id && !e.lost)) ||
        (tab.title && free.find((e) => e.title && e.title === tab.title));
      if (match) {
        used.add(match.key);
        plan.restores.push({ tabId: tab.id, key: match.key, url: buildSuspendedUrl(currentBase, match) });
      }
    }

    const liveIds = new Set(tabs.map((t) => t.id));
    for (const e of entries) {
      if (used.has(e.key) || e.lost) continue;
      if (launch || !liveIds.has(e.tabId)) plan.lost.push(e.key);
      else plan.stale.push(e.key);
    }
    plan.survey = survey;
    return plan;
  }

  /*
   * Safari's "Reopen closed tab" brings a closed sleeping tab back in one of several
   * shapes: the placeholder URL (sometimes without its query string), or a blank tab that
   * only kept the title. Finds the recently closed entry such a tab belongs to.
   */
  const REOPEN_WINDOW_MS = 10 * 60 * 1000;
  const BLANK_REOPEN_MS = 60 * 1000;
  const isBlankTab = (tab) =>
    !!tab && (!tab.url || /^about:blank$/i.test(tab.url)) && (!tab.title || tab.title === tab.url);

  // `tabCount` is the number of tabs in the tab's window. A tab that came back completely
  // blank is matched by position: same window, same place, within a minute of the close,
  // and not at the end of the window, where a new empty tab (Cmd+T) would also appear.
  function findReopened(tab, entries, now, tabCount) {
    if (!tab) return null;
    const closed = (entries || [])
      .filter((e) => e && e.closed && now - (e.closedAt || 0) <= REOPEN_WINDOW_MS)
      .sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
    if (!closed.length) return null;
    const info = parseSuspendedUrl(tab.url);
    if (info && info.key) return closed.find((e) => e.key === info.key) || null;
    if (info && info.hasPayload) return closed.find((e) => e.url === info.url) || null;
    if (!info && tab.url && !/^about:blank$/i.test(tab.url)) return null; // a real page
    if (isBlankTab(tab)) {
      if (!(typeof tabCount === 'number' && tab.index < tabCount - 1)) return null;
      return closed.find((e) => e.windowId === tab.windowId && e.index === tab.index &&
        now - (e.closedAt || 0) <= BLANK_REOPEN_MS) || null;
    }
    const title = String(tab.title || '').trim();
    if (!title) return null;
    return closed.find((e) => e.title && (title === e.title || title.endsWith(' ' + e.title))) || null;
  }

  return {
    SUSPENDED_PATH,
    MIN_RESUME_SECONDS,
    DEFAULT_SETTINGS,
    normalizeSettings,
    isHttpUrl,
    safeHttpUrl,
    safeImageSrc,
    pickPreviewImage,
    titlesMatch,
    stripSiteName,
    videoFromProbe,
    hostOf,
    buildSuspendedUrl,
    parseSuspendedUrl,
    isSuspendedUrl,
    rewriteToCurrentBase,
    parseTimestamp,
    parseYouTube,
    withTimestamp,
    thumbnailUrls,
    cleanTitle,
    displayTitle,
    resolveYouTube,
    formatDuration,
    wakeUrl,
    normalizeDomain,
    domainMatches,
    isAllowlisted,
    toggleDomain,
    isPaused,
    eligibility,
    probeVerdict,
    randomKey,
    entryFromInfo,
    planRecovery,
    findReopened,
    isBlankTab,
  };
});

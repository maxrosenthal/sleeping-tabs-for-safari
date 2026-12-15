/*
 * Sleeping Tabs background service worker.
 *
 * MV3 workers can be terminated at any moment, so nothing important lives in memory:
 * settings, pause state, idle stamps and the suspended-tab registry are all in
 * storage.local, and timing runs on a repeating alarm.
 */
'use strict';

importScripts('lib/compat.js', 'lib/core.js');

const api = globalThis.ext;
const C = globalThis.SleepingTabsCore;
const BASE = api.runtime.getURL('');

const TICK_ALARM = 'tick';
const TICK_MINUTES = 1;
const PROBE_TIMEOUT_MS = 4000;
const FAVICON_TIMEOUT_MS = 2500;
const LOST_TTL_MS = 14 * 24 * 3600 * 1000;
// Sleeping tabs closed one by one are kept this long, so they can be reopened.
const CLOSED_TTL_MS = 24 * 3600 * 1000;
const CLOSED_MAX = 30;
const IN_FLIGHT_GRACE_MS = 30 * 1000;
const FAVICON_CACHE_MAX = 300;
const CONCURRENCY = 4;

const local = api.storage.local;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

async function runLimited(items, limit, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try {
        results[idx] = await fn(items[idx]);
      } catch (e) {
        results[idx] = { ok: false, reason: String(e && e.message ? e.message : e) };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/* ---------- storage ---------- */

// Read-modify-write updates go through one promise chain so concurrent events in the
// same worker don't overwrite each other.
let chain = Promise.resolve();
function serial(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

function updateKey(key, mutate) {
  return serial(async () => {
    const data = await local.get(key);
    const next = mutate(data[key]);
    await local.set({ [key]: next });
    return next;
  });
}

const updateRegistry = (mutate) =>
  updateKey('registry', (reg) => {
    const r = reg && typeof reg === 'object' ? reg : {};
    mutate(r);
    return r;
  });

async function getSettings() {
  const { settings } = await local.get('settings');
  return C.normalizeSettings(settings);
}

async function getState() {
  const { state } = await local.get('state');
  return state && typeof state === 'object' ? state : {};
}

function stamp(tabIds, ts) {
  const ids = tabIds.filter((id) => typeof id === 'number');
  if (!ids.length) return Promise.resolve();
  const now = ts || Date.now();
  return updateKey('lastActive', (m) => {
    const map = m || {};
    for (const id of ids) map[id] = now;
    return map;
  });
}

/* ---------- startup and relaunch recovery ---------- */

let bootPromise = null;
let launchHandled = false;

function boot() {
  if (!bootPromise) bootPromise = doBoot().catch((e) => { bootPromise = null; throw e; });
  return bootPromise;
}

async function doBoot() {
  await ensureAlarm();
  const { meta } = await local.get('meta');
  // Safari gives the extension a new base URL on every launch; a changed base is the most
  // reliable "this is a new browser session" signal there, even if onStartup is missed.
  if (!meta || meta.lastBase !== BASE) await onNewLaunch('base-changed');
}

async function ensureAlarm() {
  const existing = await api.alarms.get(TICK_ALARM);
  if (!existing) api.alarms.create(TICK_ALARM, { periodInMinutes: TICK_MINUTES, delayInMinutes: TICK_MINUTES });
}

async function onNewLaunch(reason) {
  launchHandled = true;
  const now = Date.now();
  await updateKey('state', (s) => {
    const st = s || {};
    delete st.pausedUntilRelaunch;
    return st;
  });
  const tabs = await api.tabs.query({});
  // Tab ids do not survive a restart. Start every tab's idle clock now.
  await local.set({ lastActive: Object.fromEntries(tabs.map((t) => [t.id, now])), activeTabs: {} });
  const report = await reconcile(tabs, { launch: true });
  await updateKey('meta', (m) => {
    const prev = m || {};
    return {
      ...prev,
      lastBase: BASE,
      previousBase: prev.lastBase && prev.lastBase !== BASE ? prev.lastBase : prev.previousBase || null,
      lastLaunch: { reason, at: now, base: BASE, previousBase: prev.lastBase || null, ...report },
    };
  });
}

async function reconcile(tabs, { launch }) {
  const now = Date.now();
  let plan = null;
  await updateRegistry((reg) => {
    const entries = Object.values(reg).filter(
      (e) => e && !e.closed && (launch || e.lost || now - (e.suspendedAt || 0) > IN_FLIGHT_GRACE_MS),
    );
    plan = C.planRecovery(tabs, entries, BASE, { launch });
    for (const r of plan.rebinds) {
      Object.assign(reg[r.key], { tabId: r.tabId, windowId: r.windowId, index: r.index, lost: false, lostAt: null });
    }
    for (const r of plan.restores) Object.assign(reg[r.key], { tabId: r.tabId, lost: false, lostAt: null });
    for (const a of plan.adopt) {
      if (a.tab.incognito) continue;
      const key = a.info.key || C.randomKey();
      reg[key] = C.entryFromInfo(a.info, key, a.tab, now);
    }
    for (const k of plan.lost) Object.assign(reg[k], { lost: true, lostAt: now, tabId: null });
    // Keep each sleeping tab's position current, so a tab Safari reopens blank can be
    // recognised by where it appears.
    const byId = new Map(tabs.map((t) => [t.id, t]));
    for (const e of Object.values(reg)) {
      const t = e && !e.lost && !e.closed && byId.get(e.tabId);
      if (t) Object.assign(e, { windowId: t.windowId, index: t.index });
    }
    for (const k of plan.stale) delete reg[k];
    for (const [k, e] of Object.entries(reg)) {
      if (!e || (e.lost && now - (e.lostAt || 0) > LOST_TTL_MS)) delete reg[k];
    }
    pruneClosed(reg, now);
  });
  for (const r of plan.rewrites.concat(plan.restores)) {
    await api.tabs.update(r.tabId, { url: r.url }).catch(() => {});
  }
  return {
    tabs: tabs.length,
    rewritten: plan.rewrites.length,
    restored: plan.restores.length,
    rebound: plan.rebinds.length,
    adopted: plan.adopt.length,
    lost: plan.lost.length,
    stale: plan.stale.length,
    survey: plan.survey,
  };
}

/* ---------- in-page probe (runs in the tab, must be self-contained) ---------- */

function pageProbe() {
  const out = {
    href: location.href, title: document.title, favicon: '', preview: null, media: null,
    playing: false, dirty: false, yt: null,
  };
  const content = (sel) => {
    const m = document.querySelector(sel);
    return m ? (m.getAttribute('content') || '').trim() : '';
  };
  try {
    const icons = Array.from(document.querySelectorAll('link[rel~="icon"]'));
    const isSvg = (l) => /svg/i.test(l.type || '') || /\.svg(\?|$)/i.test(l.href);
    const pick =
      icons.find((l) => /(^|\s)32x32(\s|$)/.test(l.getAttribute('sizes') || '') && !isSvg(l)) ||
      icons.find((l) => !isSvg(l)) ||
      icons[0];
    out.favicon = pick ? pick.href : new URL('/favicon.ico', location.href).href;
  } catch (e) { /* ignore */ }

  // The page's own preview image (what link previews show), plus the og:title it belongs to.
  try {
    const image =
      content('meta[property="og:image:secure_url"]') || content('meta[property="og:image"]') ||
      content('meta[property="og:image:url"]') || content('meta[name="twitter:image"]') ||
      content('meta[property="twitter:image"]') || content('meta[name="twitter:image:src"]');
    out.preview = {
      image: image && image.length <= 4096 ? new URL(image, location.href).href : '',
      title: (content('meta[property="og:title"]') || content('meta[name="twitter:title"]')).slice(0, 300),
    };
  } catch (e) { /* ignore */ }

  // The page's main video, if it has one: the largest visible <video> that is not a short
  // looping background clip. Pages that declare og:type video.* count even before their
  // player has loaded.
  try {
    let main = null;
    let best = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      const d = v.duration;
      const real = Number.isFinite(d) ? d >= 30 : v.currentTime > 0;
      if (v.loop || !real || area < 160 * 90 || area <= best) continue;
      best = area;
      main = v;
    }
    let channel = content('meta[name="author"]');
    if (!channel) {
      for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const items = [].concat(JSON.parse(s.textContent));
          const vo = items.find((x) => x && /VideoObject/.test(String(x['@type'])));
          const who = vo && [].concat(vo.author || vo.creator || [])[0];
          if (who) channel = String(typeof who === 'string' ? who : who.name || '');
          if (vo) break;
        } catch (e) { /* not JSON */ }
      }
    }
    const isVideo = !!main || /^video(\.|$)/i.test(content('meta[property="og:type"]'));
    if (isVideo) {
      out.media = {
        isVideo,
        currentTime: main ? main.currentTime : null,
        duration: main && Number.isFinite(main.duration) ? main.duration : null,
        metaDuration: Number(content('meta[property="video:duration"]')) || null,
        poster: main && main.poster && main.poster.length <= 4096 ? new URL(main.poster, location.href).href : '',
        channel: channel.trim().slice(0, 200),
        siteName: content('meta[property="og:site_name"]').slice(0, 100),
      };
    }
  } catch (e) { /* ignore */ }

  out.playing = Array.from(document.querySelectorAll('video, audio')).some(
    (m) => !m.paused && !m.ended && m.readyState > 2 && !m.muted,
  );

  const skipTypes = /^(hidden|submit|button|reset|image|file|range|color|checkbox|radio)$/i;
  for (const el of document.querySelectorAll('input, textarea')) {
    if (el.disabled || el.readOnly) continue;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (el.tagName === 'INPUT' && skipTypes.test(type)) continue;
    // Search boxes get their value set by scripts all the time; losing them costs nothing.
    if (type === 'search' || el.getAttribute('role') === 'searchbox' || /search|^q$/i.test(el.name || '') ||
        el.closest('[role="search"]')) continue;
    if (el.value && el.value !== el.defaultValue && el.getClientRects().length > 0) {
      out.dirty = true;
      break;
    }
  }
  const ae = document.activeElement;
  if (ae && ae.isContentEditable && (ae.textContent || '').trim()) out.dirty = true;

  if (/(^|\.)youtube\.com$/.test(location.hostname)) {
    const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    const video =
      (player && player.querySelector('video')) ||
      document.querySelector('ytd-reel-video-renderer[is-active] video') ||
      document.querySelector('video');
    const ad = !!(player && player.classList.contains('ad-showing'));
    let channel = '';
    const channelEl = document.querySelector(
      '#owner #channel-name a, ytd-video-owner-renderer #channel-name a, ' +
      'ytd-reel-video-renderer[is-active] #channel-name a, #channel-name a',
    );
    if (channelEl) channel = channelEl.textContent.trim();
    if (!channel) {
      const meta = document.querySelector('[itemprop="author"] [itemprop="name"]');
      if (meta) channel = (meta.getAttribute('content') || '').trim();
    }
    // The watch page's own idea of the current video; more reliable than URL + title.
    const flexy = document.querySelector('ytd-watch-flexy:not([hidden])');
    const h1 = document.querySelector(
      'ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1, #above-the-fold #title h1',
    );
    out.yt = {
      videoId: flexy ? flexy.getAttribute('video-id') || '' : '',
      title: h1 ? h1.textContent.trim().slice(0, 300) : '',
      currentTime: video && !ad ? video.currentTime : null,
      duration: video && !ad && Number.isFinite(video.duration) ? video.duration : null,
      channel: channel.slice(0, 200),
      ad,
    };
  }
  return out;
}

// Draws the page's favicon at half opacity into a data URL. Runs in the page, where the
// favicon is usually same-origin (so the canvas is not tainted) and already cached.
function pageFaviconData(href) {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      if (new URL(href).origin !== location.origin) img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(null), 2000);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const c = document.createElement('canvas');
          c.width = 32;
          c.height = 32;
          const ctx = c.getContext('2d');
          ctx.globalAlpha = 0.45;
          ctx.drawImage(img, 0, 0, 32, 32);
          resolve(c.toDataURL('image/png'));
        } catch (e) {
          resolve(null); // tainted canvas: CORS did not permit
        }
      };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = href;
    } catch (e) {
      resolve(null);
    }
  });
}

// Runs in a woken tab: waits for its main video and seeks it to where the tab fell asleep.
// Leaves the player alone when the site already restored a nearby position by itself.
function pageSeek(position) {
  return new Promise((resolve) => {
    const end = Date.now() + 20000;
    const pick = () => {
      let main = null;
      let best = 0;
      for (const v of document.querySelectorAll('video')) {
        if (v.loop || !(v.readyState >= 1) || !(v.duration > position)) continue;
        const r = v.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > best) { best = area; main = v; }
      }
      return main;
    };
    const attempt = () => {
      const v = pick();
      if (v) {
        if (Math.abs(v.currentTime - position) > 5) v.currentTime = position;
        // Some players reset to 0 right after loading; set it once more if that happened.
        setTimeout(() => {
          if (v.currentTime < 3) v.currentTime = position;
          resolve(true);
        }, 1500);
        return;
      }
      if (Date.now() > end) return resolve(false);
      setTimeout(attempt, 400);
    };
    attempt();
  });
}

function pageReplace(url) {
  location.replace(url);
}

async function runProbe(tabId) {
  try {
    const res = await withTimeout(api.scripting.executeScript({ target: { tabId }, func: pageProbe }), PROBE_TIMEOUT_MS);
    const r = res && res[0] && res[0].result;
    return r && typeof r === 'object' ? r : null;
  } catch (e) {
    return null;
  }
}

async function captureFavicon(tabId, href) {
  if (!C.isHttpUrl(href)) return;
  const { favicons } = await local.get('favicons');
  if (favicons && href in favicons) return;
  let data;
  try {
    const res = await withTimeout(
      api.scripting.executeScript({ target: { tabId }, func: pageFaviconData, args: [href] }),
      FAVICON_TIMEOUT_MS,
    );
    data = res && res[0] ? res[0].result : undefined;
  } catch (e) {
    return; // timed out or not allowed; try again next time
  }
  await updateKey('favicons', (m) => {
    const map = m || {};
    map[href] = typeof data === 'string' && data.startsWith('data:image/') ? data : '';
    const keys = Object.keys(map);
    for (const k of keys.slice(0, Math.max(0, keys.length - FAVICON_CACHE_MAX))) delete map[k];
    return map;
  });
}

/* ---------- suspend / wake ---------- */

async function waitForSuspended(tabId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(100);
    const t = await api.tabs.get(tabId).catch(() => null);
    if (!t) return true;
    if (C.isSuspendedUrl(t.url) || C.isSuspendedUrl(t.pendingUrl)) return true;
  }
  return false;
}

async function suspendTab(tab, probe) {
  const now = Date.now();
  const resolved = C.resolveYouTube(
    probe && C.isHttpUrl(probe.href) ? probe.href : tab.url,
    (probe && probe.title) || tab.title || '',
    probe && probe.yt,
  );
  const href = resolved.url;
  const yt = C.parseYouTube(href);
  let position = 0;
  let duration = 0;
  let channel = '';
  if (yt && probe && probe.yt) {
    position = Number(probe.yt.currentTime) || 0;
    duration = Number(probe.yt.duration) || 0;
    channel = probe.yt.channel || '';
  }
  // No usable reading (ad playing, tab never loaded): fall back to the URL's own t=.
  if (yt && position < C.MIN_RESUME_SECONDS && yt.start) position = yt.start;
  const video = !yt && probe ? C.videoFromProbe(probe.media, probe.preview, href, resolved.title) : null;
  if (video) ({ position, duration, channel } = video);

  const entry = C.entryFromInfo(
    {
      url: href,
      title: (video && video.title) || resolved.title || href,
      favicon: (probe && probe.favicon) || tab.favIconUrl || '',
      image: video ? video.image : yt || !probe ? '' : C.pickPreviewImage(probe.preview, href, resolved.title),
      position,
      duration,
      channel,
      video: !!video,
    },
    C.randomKey(),
    tab,
    now,
  );
  // Private-window tabs are never written to storage.
  if (!tab.incognito) {
    await updateRegistry((reg) => { reg[entry.key] = entry; });
  }
  const url = C.buildSuspendedUrl(BASE, entry);

  if (probe && entry.favicon && !tab.incognito) await captureFavicon(tab.id, entry.favicon).catch(() => {});

  // Prefer a history-replacing navigation from inside the page, so Back does not land on
  // the original page twice. Falls back to tabs.update if the page refuses.
  let done = false;
  if (probe) {
    try {
      await api.scripting.executeScript({ target: { tabId: tab.id }, func: pageReplace, args: [url] });
      done = await waitForSuspended(tab.id, 1500);
    } catch (e) { /* fall through */ }
  }
  if (!done) await api.tabs.update(tab.id, { url });
  return { ok: true, key: entry.key };
}

async function trySuspend(tab, settings, mode) {
  const probe = await runProbe(tab.id);
  if (mode !== 'manual') {
    const verdict = C.probeVerdict(probe, settings);
    if (!verdict.ok) {
      // Playing or being edited counts as activity: restart the idle clock.
      if (verdict.reason === 'playing' || verdict.reason === 'dirty-form') await stamp([tab.id]);
      return verdict;
    }
  }
  return suspendTab(tab, probe);
}

/* ---------- resume position on other video sites ---------- */

// YouTube resumes through ?t= in the URL. Other sites get a seek once the woken page has
// loaded. The request is kept in storage, since the worker may stop in between.
const SEEK_WINDOW_MS = 2 * 60 * 1000;

async function queueSeek(tabId, info, settings) {
  if (typeof tabId !== 'number' || !info || !info.video) return;
  if (!settings.youtubeSavePosition || !(info.position >= C.MIN_RESUME_SECONDS)) return;
  const url = C.safeHttpUrl(info.url);
  if (!url) return;
  await updateKey('pendingSeeks', (m) => {
    const map = m || {};
    const now = Date.now();
    for (const [k, v] of Object.entries(map)) if (!v || now - v.at > SEEK_WINDOW_MS) delete map[k];
    map[tabId] = { url, position: Math.floor(info.position), at: now };
    return map;
  });
}

async function runPendingSeek(tabId, tab) {
  const { pendingSeeks } = await local.get('pendingSeeks');
  const job = pendingSeeks && pendingSeeks[tabId];
  if (!job) return;
  const expired = Date.now() - job.at > SEEK_WINDOW_MS;
  // A different host means a redirect is still on its way (or the tab went elsewhere).
  if (!expired && C.hostOf(tab.url) !== C.hostOf(job.url)) return;
  await updateKey('pendingSeeks', (m) => {
    const map = m || {};
    delete map[tabId];
    return map;
  });
  if (!expired) api.scripting.executeScript({ target: { tabId }, func: pageSeek, args: [job.position] }).catch(() => {});
}

async function wakeTabs(tabIds) {
  const tabs = (await Promise.all(tabIds.map((id) => api.tabs.get(id).catch(() => null)))).filter(
    (t) => t && C.isSuspendedUrl(t.url),
  );
  if (!tabs.length) return { ok: true, woken: 0 };
  // Loaded placeholders wake themselves with location.replace() (no extra history entry).
  try {
    await api.runtime.sendMessage({ type: 'wake-request', tabIds: tabs.map((t) => t.id) });
  } catch (e) { /* no listener */ }
  await sleep(600);
  const settings = await getSettings();
  const { registry } = await local.get('registry');
  const entries = Object.values(registry || {});
  for (const t of tabs) {
    const cur = await api.tabs.get(t.id).catch(() => null);
    const info = cur && C.parseSuspendedUrl(cur.url);
    if (!info) continue;
    const source = info.hasPayload
      ? info
      : entries.find((e) => (info.key && e.key === info.key) || (e.tabId === t.id && !e.lost));
    const url = C.wakeUrl(source, settings);
    if (!url) continue;
    await queueSeek(t.id, { ...source, video: info.video || source.video }, settings);
    await api.tabs.update(t.id, { url }).catch(() => {});
  }
  return { ok: true, woken: tabs.length };
}

/* ---------- actions ---------- */

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function suspendManual(tab) {
  const settings = await getSettings();
  const e = C.eligibility(tab, { settings, mode: 'manual' });
  if (!e.ok) return e;
  return trySuspend(tab, settings, 'manual');
}

async function suspendOthers(windowId) {
  const settings = await getSettings();
  const tabs = await api.tabs.query({ windowId });
  const candidates = tabs.filter((t) => C.eligibility(t, { settings, mode: 'others' }).ok);
  const results = await runLimited(candidates, CONCURRENCY, (t) => trySuspend(t, settings, 'others'));
  return { ok: true, suspended: results.filter((r) => r && r.ok).length, considered: candidates.length };
}

async function wakeWindow(windowId) {
  const tabs = await api.tabs.query({ windowId });
  return wakeTabs(tabs.filter((t) => C.isSuspendedUrl(t.url)).map((t) => t.id));
}

async function toggleSite(url) {
  const target = C.parseSuspendedUrl(url);
  const real = target ? target.url : url;
  let allowlisted = false;
  await updateKey('settings', (raw) => {
    const s = C.normalizeSettings(raw);
    const r = C.toggleDomain(s.allowlist, real);
    allowlisted = r.allowlisted;
    return { ...s, allowlist: r.list };
  });
  return { ok: true, allowlisted };
}

async function setPause(mode) {
  await updateKey('state', (s) => {
    const st = s || {};
    delete st.pausedUntil;
    delete st.pausedUntilRelaunch;
    if (mode === 'hour') st.pausedUntil = Date.now() + 3600 * 1000;
    if (mode === 'relaunch') st.pausedUntilRelaunch = true;
    return st;
  });
  return { ok: true };
}

async function reopenLost(keys) {
  const { registry } = await local.get('registry');
  const lost = Object.values(registry || {}).filter((e) => e.lost && (!keys || keys.includes(e.key)));
  for (const e of lost) {
    const tab = await api.tabs.create({ url: C.buildSuspendedUrl(BASE, e), active: false });
    await updateRegistry((reg) => {
      if (reg[e.key]) Object.assign(reg[e.key], { lost: false, lostAt: null, tabId: tab.id, windowId: tab.windowId, index: tab.index, suspendedAt: Date.now() });
    });
  }
  return { ok: true, reopened: lost.length };
}

function pruneClosed(reg, now) {
  const closed = Object.values(reg).filter((e) => e && e.closed).sort((a, b) => b.closedAt - a.closedAt);
  closed.forEach((e, i) => {
    if (i >= CLOSED_MAX || now - (e.closedAt || 0) > CLOSED_TTL_MS) delete reg[e.key];
  });
}

// Reopens recently closed sleeping tabs (the newest one when no keys are given), next to
// where they were if that window is still open.
async function reopenClosed(keys) {
  const { registry } = await local.get('registry');
  let picked = Object.values(registry || {})
    .filter((e) => e.closed && (!keys || keys.includes(e.key)))
    .sort((a, b) => b.closedAt - a.closedAt);
  if (!keys) picked = picked.slice(0, 1);
  // Reopened with Safari's Cmd+Shift+T and got an empty tab? Fill that tab instead of
  // opening another one.
  if (picked.length === 1) {
    const current = await activeTab();
    if (current && C.isBlankTab({ url: current.url, title: current.title })) {
      const e = picked[0];
      await api.tabs.update(current.id, { url: C.buildSuspendedUrl(BASE, e) });
      await updateRegistry((reg) => {
        if (reg[e.key]) {
          Object.assign(reg[e.key], { closed: false, closedAt: null, shown: false, tabId: current.id, windowId: current.windowId, index: current.index });
        }
      });
      return { ok: true, reopened: 1, reused: true };
    }
  }
  for (const e of picked) {
    const props = { url: C.buildSuspendedUrl(BASE, e), active: !keys || picked.length === 1 };
    const win = typeof e.windowId === 'number' ? await api.windows.get(e.windowId).catch(() => null) : null;
    if (win) {
      props.windowId = e.windowId;
      if (typeof e.index === 'number') props.index = e.index;
    }
    const tab = await api.tabs.create(props).catch(() => api.tabs.create({ url: props.url, active: props.active }));
    await updateRegistry((reg) => {
      if (reg[e.key]) {
        Object.assign(reg[e.key], { closed: false, closedAt: null, shown: false, tabId: tab.id, windowId: tab.windowId, index: tab.index });
      }
    });
  }
  return { ok: true, reopened: picked.length };
}

// Safari's own "Reopen closed tab" (Cmd+Shift+T, Undo Close Tab): give the tab its
// sleeping page back if it came back blank or without its query string.
async function checkReopened(tab) {
  if (C.isBlankTab(tab)) {
    // A tab opened from a link also starts out empty. Only a tab that stays empty and was
    // not opened from another tab can be a sleeping tab that Safari reopened blank.
    if (typeof tab.openerTabId === 'number') return;
    await sleep(1000);
    const now = await api.tabs.get(tab.id).catch(() => null);
    if (!now || !C.isBlankTab(now) || now.index !== tab.index) return;
    tab = now;
  }
  const { registry } = await local.get('registry');
  const entries = Object.values(registry || {});
  if (!entries.some((e) => e && e.closed)) return;
  const settings = await getSettings();
  if (!settings.restoreReopened) return;
  const siblings = typeof tab.windowId === 'number' ? await api.tabs.query({ windowId: tab.windowId }) : [];
  const entry = C.findReopened(tab, entries, Date.now(), siblings.length);
  if (C.isBlankTab(tab)) {
    // What Safari reported for an empty tab, for Diagnostics.
    await updateKey('meta', (m) => ({
      ...(m || {}),
      lastBlankTab: { at: Date.now(), index: tab.index, tabs: siblings.length, matched: entry ? entry.title || entry.url : null },
    }));
  }
  if (!entry) return;
  const url = C.buildSuspendedUrl(BASE, entry);
  const info = C.parseSuspendedUrl(tab.url);
  // "shown" only once the placeholder is actually in the tab, so events from the empty
  // page it replaces are not taken as "woken" (which forgets the entry).
  const shown = !!(info && info.hasPayload);
  await updateRegistry((reg) => {
    const e = reg[entry.key];
    if (e) Object.assign(e, { closed: false, closedAt: null, shown, tabId: tab.id, windowId: tab.windowId, index: tab.index });
  });
  if (!info || !info.hasPayload) {
    await api.tabs.update(tab.id, { url }).catch(() => {});
    return;
  }
  // The address is right, but the page may not have loaded. Ask it, and load it if not.
  await sleep(1500);
  let alive = false;
  try {
    alive = (await api.runtime.sendMessage({ type: 'ping', tabIds: [tab.id] })) === true;
  } catch (e) { /* no page answered */ }
  if (!alive) await api.tabs.update(tab.id, { url }).catch(() => {});
}

async function dismissLost(keys) {
  await updateRegistry((reg) => {
    for (const [k, e] of Object.entries(reg)) if (e.lost && (!keys || keys.includes(k))) delete reg[k];
  });
  return { ok: true };
}

async function status({ tabId, windowId }) {
  const [settings, state, data] = await Promise.all([getSettings(), getState(), local.get(['registry', 'meta'])]);
  const now = Date.now();
  let tab = null;
  if (typeof tabId === 'number') tab = await api.tabs.get(tabId).catch(() => null);
  const info = tab && C.parseSuspendedUrl(tab.url);
  const realUrl = info ? info.url : tab && tab.url;
  const windowTabs = typeof windowId === 'number' ? await api.tabs.query({ windowId }) : [];
  const lost = Object.values(data.registry || {})
    .filter((e) => e.lost)
    .map((e) => ({ key: e.key, title: e.title, url: e.url, lostAt: e.lostAt }));
  const closed = Object.values(data.registry || {})
    .filter((e) => e.closed)
    .sort((a, b) => b.closedAt - a.closedAt)
    .map((e) => ({ key: e.key, title: e.title, url: e.url, closedAt: e.closedAt }));
  return {
    paused: C.isPaused(state, now),
    pausedUntil: state.pausedUntil > now ? state.pausedUntil : null,
    pausedUntilRelaunch: !!state.pausedUntilRelaunch,
    idleMinutes: settings.idleMinutes,
    tab: tab && {
      id: tab.id,
      suspended: !!info,
      http: C.isHttpUrl(realUrl),
      host: C.hostOf(realUrl),
      allowlisted: C.isAllowlisted(realUrl, settings.allowlist),
    },
    window: {
      total: windowTabs.length,
      suspended: windowTabs.filter((t) => C.isSuspendedUrl(t.url)).length,
    },
    lost,
    closed,
    meta: data.meta || null,
    base: BASE,
  };
}

async function lookup(tab) {
  if (!tab) return null;
  const { registry } = await local.get('registry');
  const entry = Object.values(registry || {}).find((e) => e.tabId === tab.id && !e.lost && !e.closed);
  return entry ? { url: C.buildSuspendedUrl(BASE, entry) } : null;
}

/* ---------- periodic tick ---------- */

async function tick() {
  const [settings, state, tabs, data] = await Promise.all([
    getSettings(),
    getState(),
    api.tabs.query({}),
    local.get('lastActive'),
  ]);
  const now = Date.now();
  const lastActive = data.lastActive || {};

  const toStamp = tabs.filter((t) => t.active || typeof lastActive[t.id] !== 'number').map((t) => t.id);
  const live = new Set(tabs.map((t) => t.id));
  await updateKey('lastActive', (m) => {
    const map = m || {};
    for (const id of toStamp) map[id] = now;
    for (const id of Object.keys(map)) if (!live.has(Number(id))) delete map[id];
    return map;
  });
  for (const id of toStamp) lastActive[id] = now;

  await reconcile(tabs, { launch: false });

  if (state.pausedUntil && state.pausedUntil <= now) {
    await updateKey('state', (s) => {
      const st = s || {};
      delete st.pausedUntil;
      return st;
    });
  }
  const paused = C.isPaused(state, now);
  const candidates = tabs.filter(
    (t) => C.eligibility(t, { settings, now, lastActive: lastActive[t.id], paused, mode: 'auto' }).ok,
  );
  if (!candidates.length) return { suspended: 0 };
  const results = await runLimited(candidates, CONCURRENCY, (t) => trySuspend(t, settings, 'auto'));
  return { suspended: results.filter((r) => r && r.ok).length };
}

/* ---------- event wiring (top level, so events wake the worker) ---------- */

function handle(fn) {
  return boot().then(fn).catch((e) => console.warn('[Sleeping Tabs]', e));
}

api.runtime.onInstalled.addListener(() =>
  handle(async () => {
    const { settings } = await local.get('settings');
    await local.set({ settings: C.normalizeSettings(settings) });
    await reconcile(await api.tabs.query({}), { launch: false });
  }),
);

api.runtime.onStartup.addListener(() =>
  handle(async () => {
    if (!launchHandled) await onNewLaunch('startup');
  }),
);

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK_ALARM) handle(tick);
});

api.tabs.onActivated.addListener(({ tabId, windowId }) =>
  handle(async () => {
    let prev;
    await updateKey('activeTabs', (m) => {
      const map = m || {};
      prev = map[windowId];
      map[windowId] = tabId;
      return map;
    });
    // The tab we just left was in use until now.
    await stamp(prev !== undefined && prev !== tabId ? [tabId, prev] : [tabId]);
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (tab && C.isSuspendedUrl(tab.url)) {
      await updateRegistry((reg) => {
        for (const e of Object.values(reg)) {
          if (e && e.tabId === tabId && !e.lost && !e.closed) Object.assign(e, { windowId: tab.windowId, index: tab.index });
        }
      });
    }
  }),
);

if (api.windows && api.windows.onFocusChanged) {
  api.windows.onFocusChanged.addListener(() =>
    handle(async () => {
      const tabs = await api.tabs.query({ active: true });
      await stamp(tabs.map((t) => t.id));
    }),
  );
}

api.tabs.onCreated.addListener((tab) =>
  handle(async () => {
    await stamp([tab.id]);
    await checkReopened(tab);
  }),
);

api.tabs.onRemoved.addListener((tabId, removeInfo) =>
  handle(async () => {
    await updateKey('lastActive', (m) => {
      const map = m || {};
      delete map[tabId];
      return map;
    });
    const closing = !!(removeInfo && removeInfo.isWindowClosing);
    await updateRegistry((reg) => {
      for (const [k, e] of Object.entries(reg)) {
        if (e.tabId !== tabId || e.lost) continue;
        // A window closing (or the browser quitting) keeps the entry so it can be reopened.
        if (closing) Object.assign(e, { lost: true, lostAt: Date.now(), tabId: null });
        // A single closed tab is kept for a day as "recently closed".
        else if (e.shown) Object.assign(e, { closed: true, closedAt: Date.now(), tabId: null });
        else delete reg[k];
      }
      pruneClosed(reg, Date.now());
    });
  }),
);

if (api.tabs.onReplaced) {
  api.tabs.onReplaced.addListener((added, removed) =>
    handle(async () => {
      await updateRegistry((reg) => {
        for (const e of Object.values(reg)) if (e.tabId === removed) e.tabId = added;
      });
      await stamp([added]);
    }),
  );
}

api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const blank = !tab.url || /^about:blank$/i.test(tab.url);
  if (!changeInfo.url && changeInfo.status !== 'complete' && !(blank && changeInfo.title)) return;
  handle(async () => {
    const url = changeInfo.url || tab.url;
    const info = C.parseSuspendedUrl(url);
    if (blank || (info && changeInfo.url)) await checkReopened({ ...tab, url });
    if (info) {
      const rewritten = C.rewriteToCurrentBase(url, BASE);
      if (rewritten) {
        await api.tabs.update(tabId, { url: rewritten });
      } else if (!info.hasPayload && changeInfo.status === 'complete') {
        const found = await lookup(tab);
        if (found) await api.tabs.update(tabId, { url: found.url });
      } else if (info.key && changeInfo.url) {
        // The placeholder is showing in this tab. From now on, navigating away means "woken".
        await updateRegistry((reg) => {
          const e = reg[info.key];
          if (e && (!e.shown || e.tabId !== tabId)) Object.assign(e, { shown: true, tabId, lost: false, lostAt: null });
        });
      }
    } else if (changeInfo.url) {
      // The tab left its placeholder (woken): forget it. Entries not yet shown belong to a
      // suspension still in flight (the original page may fire URL changes meanwhile).
      await updateRegistry((reg) => {
        for (const [k, e] of Object.entries(reg)) {
          if (e.tabId === tabId && e.shown && !e.lost) delete reg[k];
        }
      });
    }
    if (!info && changeInfo.status === 'complete') await runPendingSeek(tabId, tab);
  });
});

if (api.commands && api.commands.onCommand) {
  api.commands.onCommand.addListener((command, cmdTab) =>
    handle(async () => {
      const tab = cmdTab && typeof cmdTab.id === 'number' ? cmdTab : await activeTab();
      if (!tab) return;
      if (command === 'suspend-tab') {
        if (C.isSuspendedUrl(tab.url)) await wakeTabs([tab.id]);
        else await suspendManual(tab);
      } else if (command === 'suspend-others') {
        await suspendOthers(tab.windowId);
      } else if (command === 'wake-window') {
        await wakeWindow(tab.windowId);
      } else if (command === 'reopen-closed') {
        await reopenClosed();
      } else if (command === 'toggle-site') {
        await toggleSite(tab.url);
      } else if (command === 'pause-hour') {
        const st = await getState();
        await setPause(C.isPaused(st, Date.now()) ? 'off' : 'hour');
      }
    }),
  );
}

async function onMessage(msg, sender) {
  await boot();
  switch (msg && msg.type) {
    case 'status':
      return status(msg);
    case 'suspend':
      return suspendManual(await api.tabs.get(msg.tabId));
    case 'wake':
      return wakeTabs([msg.tabId]);
    case 'suspend-others':
      return suspendOthers(msg.windowId);
    case 'wake-window':
      return wakeWindow(msg.windowId);
    case 'toggle-site':
      return toggleSite(msg.url);
    case 'pause':
      return setPause(msg.mode);
    case 'reopen-lost':
      return reopenLost(msg.keys);
    case 'dismiss-lost':
      return dismissLost(msg.keys);
    case 'reopen-closed':
      return reopenClosed(msg.keys);
    case 'lookup':
      return lookup(sender && sender.tab);
    case 'resume-video':
      // Sent by a placeholder right before it wakes itself.
      return queueSeek(
        sender && sender.tab && sender.tab.id,
        C.parseSuspendedUrl(msg.placeholder || (sender && sender.url)),
        await getSettings(),
      );
    case 'tick':
      return tick();
    default:
      return null;
  }
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type === 'wake-request') return false;
  onMessage(msg, sender).then(
    (r) => sendResponse(r),
    (e) => sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }),
  );
  return true;
});

// Make sure the alarm exists and relaunch detection runs whenever the worker starts.
boot().catch((e) => console.warn('[Sleeping Tabs] boot', e));

// Test hook for the Chromium smoke test (harmless in production).
globalThis.__sleepingTabs = { tick, suspendManual, wakeTabs, reconcile, onNewLaunch, reopenClosed, BASE };

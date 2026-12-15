/*
 * Placeholder page for a suspended tab. Everything it needs is in its own query string:
 *   u = original URL   t = title   f = favicon URL   p = saved position (s)
 *   d = duration (s)   c = channel name              k = registry key
 *   i = preview image  v = 1 for a video page on a site other than YouTube
 * It never wakes on its own unless "Wake on focus" is enabled.
 */
(function () {
  'use strict';
  const api = globalThis.ext;
  const C = globalThis.SleepingTabsCore;
  const $ = (id) => document.getElementById(id);

  const info = C.parseSuspendedUrl(location.href) || { hasPayload: false };
  let settings = C.normalizeSettings(null);
  let waking = false;
  let myTabId = null;

  // Set the title before anything async so the tab bar looks right immediately.
  if (info.hasPayload) document.title = info.title || info.url;

  async function wake() {
    if (waking || !info.hasPayload) return;
    const target = C.wakeUrl(info, settings);
    if (!target) return;
    waking = true;
    document.body.classList.add('waking');
    if (info.video && settings.youtubeSavePosition && info.position >= C.MIN_RESUME_SECONDS) {
      // Other video sites have no ?t= to resume with; the background seeks once the page loads.
      try {
        await Promise.race([
          api.runtime.sendMessage({ type: 'resume-video', placeholder: location.href }),
          new Promise((r) => setTimeout(r, 1000)),
        ]);
      } catch (e) { /* resume is best effort */ }
    }
    location.replace(target); // replaces the placeholder in session history
  }

  function setFavicon(value) {
    const href = C.safeImageSrc(value);
    if (!href) return;
    const icon = $('site-icon');
    icon.onerror = () => {
      icon.removeAttribute('src');
      $('favicon').removeAttribute('href');
    };
    $('favicon').href = href;
    icon.src = href;
  }

  async function applyFavicon() {
    const href = info.favicon;
    if (!href) return;
    if (!settings.dimFavicon) return setFavicon(href);
    let cache = {};
    try {
      cache = (await api.storage.local.get('favicons')).favicons || {};
    } catch (e) { /* ignore */ }
    // Cached dimmed copy (made in the original page before suspending), else the original.
    setFavicon(cache[href] || href);
  }

  function showThumbnail(videoId) {
    const [maxres, hq] = C.thumbnailUrls(videoId);
    const img = $('thumb-img');
    let fellBack = false;
    const fallback = () => {
      if (fellBack) {
        document.body.classList.remove('thumb');
        document.body.classList.add('plain');
        return;
      }
      fellBack = true;
      img.classList.add('letterboxed');
      img.src = hq;
    };
    img.addEventListener('error', fallback);
    img.addEventListener('load', () => {
      // A missing maxresdefault comes back as a 120x90 grey placeholder.
      if (img.naturalWidth <= 120) fallback();
    });
    document.body.classList.remove('plain');
    document.body.classList.add('thumb');
    img.src = maxres;
  }

  // The page's own preview image. Shown only once it has loaded and is big enough, so a
  // missing or tiny image leaves the plain card. Images far from the usual 1.91:1 link
  // preview shape (channel pictures, logos) are shown whole over a blurred copy.
  function showPreview(value, video) {
    const src = C.safeImageSrc(value);
    if (!src) return;
    const img = $('thumb-img');
    img.addEventListener('load', () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (w < 200 || h < 100) return;
      const ratio = w / h;
      if (ratio < 1.5 || ratio > 2.2) {
        document.body.classList.add('contain');
        try {
          const bg = $('thumb-bg');
          bg.getContext('2d').drawImage(img, 0, 0, bg.width, bg.height);
        } catch (e) { /* the black background stays */ }
      }
      document.body.classList.remove('plain');
      document.body.classList.add('thumb');
      if (!video) document.body.classList.add('preview'); // no play button on non-video pages
    }, { once: true });
    img.src = src;
  }

  function render() {
    document.title = (settings.titlePrefix ? settings.titlePrefix + ' ' : '') + (info.title || info.url);
    const yt = C.parseYouTube(info.url);
    $('title').textContent = C.displayTitle(info.title, info.url) || info.url;
    $('site-host').textContent = C.hostOf(info.url).replace(/^www\./, '');
    if (info.channel) {
      $('channel').textContent = info.channel;
      $('channel').hidden = false;
    }
    if ((yt || info.video) && info.position >= 1) {
      $('progress').hidden = false;
      if (info.duration > 0) {
        const pct = Math.min(100, (info.position / info.duration) * 100);
        $('progress-fill').style.width = pct.toFixed(1) + '%';
        $('progress-text').textContent = C.formatDuration(info.position) + ' / ' + C.formatDuration(info.duration);
      } else {
        $('progress-track').hidden = true;
        $('progress-text').textContent = 'Resume at ' + C.formatDuration(info.position);
      }
    }
    if (yt && settings.youtubeThumbnails) showThumbnail(yt.id);
    else if (info.video && info.image && settings.youtubeThumbnails) showPreview(info.image, true);
    else if (!yt && !info.video && info.image && settings.pagePreviews) showPreview(info.image, false);
    applyFavicon();
  }

  async function recoverPayload() {
    // Safari restored this page without its query string. Ask the background for the
    // registry entry of this tab and reload with the full URL.
    try {
      const res = await api.runtime.sendMessage({ type: 'lookup' });
      if (res && res.url) {
        location.replace(res.url);
        return;
      }
    } catch (e) { /* ignore */ }
    $('card').hidden = true;
    $('broken').hidden = false;
    document.title = 'Sleeping tab (lost)';
  }

  async function init() {
    try {
      settings = C.normalizeSettings((await api.storage.local.get('settings')).settings);
    } catch (e) { /* defaults */ }
    if (!info.hasPayload) return recoverPayload();
    render();
    try {
      const tab = await api.tabs.getCurrent();
      myTabId = tab ? tab.id : null;
    } catch (e) { /* ignore */ }
  }

  $('stage').addEventListener('click', (e) => {
    if (e.button === 0 && !e.target.closest('a')) wake();
  });
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      wake();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (settings.wakeOnFocus && document.visibilityState === 'visible') wake();
  });
  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || myTabId === null || !Array.isArray(msg.tabIds) || !msg.tabIds.includes(myTabId)) return false;
    if (msg.type === 'wake-request') wake();
    if (msg.type === 'ping') sendResponse(true); // "this sleeping page is loaded"
    return false;
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings || !info.hasPayload) return;
    settings = C.normalizeSettings(changes.settings.newValue);
    document.title = (settings.titlePrefix ? settings.titlePrefix + ' ' : '') + (info.title || info.url);
  });

  init();
})();

'use strict';
/*
 * Chromium smoke test: loads extension/ unpacked and checks suspend/wake round-trips,
 * auto-suspension rules and relaunch recovery. Network is fully stubbed with page routes:
 * a fake YouTube watch page with a real (silent) media track, a fake thumbnail and a
 * plain test site.
 *
 *   npm run test:smoke                    (needs Playwright + Chromium)
 *   SMOKE_SHOTS=dir npm run test:smoke    (also saves screenshots)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '../../extension');
const SHOTS = process.env.SMOKE_SHOTS || '';
const VIDEO_ID = 'dQw4w9WgXcQ';
const WATCH_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}&list=PL123&t=5s`;

function silentWav(seconds) {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40);
  b.fill(128, 44);
  return b;
}

async function thumbnailPng(w = 1280, h = 720) {
  const { encodePng } = await import('../../scripts/lib/png.mjs');
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = Math.round(40 + 180 * (x / w));
      px[i + 1] = Math.round(60 + 80 * (y / h));
      px[i + 2] = Math.round(160 - 100 * (x / w));
      px[i + 3] = 255;
    }
  }
  return encodePng(w, h, px);
}

const youtubeHtml = (autoplay) => `<!doctype html><html><head>
<title>(2) Fake Video - YouTube</title>
<link rel="icon" sizes="32x32" href="/favicon_32x32.png">
</head><body>
<div id="movie_player" class="html5-video-player"><video ${autoplay ? 'autoplay' : ''}></video></div>
<script>
  // Blob URLs are seekable; the routed response has no range support.
  fetch('/silence.wav').then((r) => r.blob()).then((b) => { document.querySelector('video').src = URL.createObjectURL(b); });
</script>
<div id="owner"><div id="channel-name"><a href="/@test">Test Channel</a></div></div>
<input id="search" name="search_query">
</body></html>`;

const plainHtml = (title, extra = '', head = '') =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body><h1>${title}</h1>${extra}</body></html>`;
const ogHead = (image, ogTitle) =>
  `<meta property="og:image" content="${image}"><meta property="og:title" content="${ogTitle}">`;

// Modelled on a real nebula.tv watch page: server-rendered meta tags, player in the page.
const NEBULA_URL = 'https://nebula.tv/videos/testcreator-some-video-title';
const nebulaHtml = () => `<!doctype html><html><head>
<title>Some Video Title | Nebula</title>
<meta property="og:title" content="Test Creator — Some Video Title">
<meta property="og:type" content="video.other">
<meta property="og:image" content="https://images.nebula.tv/thumb-1?format=jpeg&amp;width=1280">
<meta property="og:site_name" content="Nebula">
<meta name="author" content="Test Creator">
<meta property="video:duration" content="60">
</head><body>
<video style="width:640px;height:360px"></video>
<script>
  fetch('/silence.wav').then((r) => r.blob()).then((b) => { document.querySelector('video').src = URL.createObjectURL(b); });
</script>
</body></html>`;

let ctx;
let sw;
let extId;

async function sw$(fn, arg) {
  return sw.evaluate(fn, arg);
}

async function tabIdFor(urlPattern) {
  return sw$(async (pattern) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => (x.url || '').includes(pattern));
    return t ? t.id : null;
  }, urlPattern);
}

async function waitFor(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + '.png') });
}

async function openYouTube(autoplay = false, position = 42) {
  const page = await ctx.newPage();
  await page.goto(WATCH_URL + (autoplay ? '&autoplay=1' : ''));
  await page.evaluate(async ({ position, autoplay }) => {
    const v = document.querySelector('video');
    while (!v.src) await new Promise((r) => setTimeout(r, 20));
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    v.currentTime = position;
    if (autoplay) await v.play();
    else v.pause();
  }, { position, autoplay });
  return page;
}

test.before(async () => {
  const thumb = await thumbnailPng();
  const wav = silentWav(60);
  const icon = fs.readFileSync(path.join(EXT, 'icons/icon-32.png'));
  const wide = await thumbnailPng(1200, 630);
  const square = await thumbnailPng(400, 400);
  ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required'],
  });
  await ctx.route('https://www.youtube.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/silence.wav') return route.fulfill({ body: wav, contentType: 'audio/wav' });
    if (u.pathname === '/favicon_32x32.png') return route.fulfill({ body: icon, contentType: 'image/png' });
    return route.fulfill({ body: youtubeHtml(u.searchParams.has('autoplay')), contentType: 'text/html' });
  });
  await ctx.route('https://i.ytimg.com/**', (route) => {
    if (route.request().url().includes('maxresdefault')) return route.fulfill({ body: thumb, contentType: 'image/jpeg' });
    return route.fulfill({ status: 404, body: '' });
  });
  await ctx.route('https://nebula.tv/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/silence.wav') return route.fulfill({ body: wav, contentType: 'audio/wav' });
    return route.fulfill({ body: nebulaHtml(), contentType: 'text/html' });
  });
  await ctx.route('https://images.nebula.tv/**', (route) => route.fulfill({ body: thumb, contentType: 'image/png' }));
  await ctx.route('https://example.test/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/wide.png') return route.fulfill({ body: wide, contentType: 'image/png' });
    if (u.pathname === '/square.png') return route.fulfill({ body: square, contentType: 'image/png' });
    if (u.pathname === '/article') {
      return route.fulfill({ body: plainHtml('Big news - Example Times', '', ogHead('/wide.png', 'Big news')), contentType: 'text/html' });
    }
    if (u.pathname === '/channel') {
      return route.fulfill({ body: plainHtml('Some Channel', '', ogHead('https://example.test/square.png', 'Some Channel')), contentType: 'text/html' });
    }
    if (u.pathname === '/stale') {
      return route.fulfill({ body: plainHtml('Current page', '', ogHead('/wide.png', 'Previous page')), contentType: 'text/html' });
    }
    if (u.pathname === '/form') return route.fulfill({ body: plainHtml('Form page', '<textarea id="ta"></textarea>'), contentType: 'text/html' });
    return route.fulfill({ body: plainHtml('Example ' + u.pathname), contentType: 'text/html' });
  });
  [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  extId = new URL(sw.url()).host;
  // Close the initial about:blank tab.
  for (const p of ctx.pages()) if (p.url() === 'about:blank') await p.close();
});

test.after(async () => {
  if (ctx) await ctx.close();
});

test('manual suspend and wake round-trip on a YouTube tab', async () => {
  const yt = await openYouTube(false, 42);
  const other = await ctx.newPage();
  await other.goto('https://example.test/active');
  const historyLength = await yt.evaluate(() => history.length);

  const tabId = await tabIdFor('youtube.com/watch');
  const res = await sw$((id) => chrome.tabs.get(id).then((t) => globalThis.__sleepingTabs.suspendManual(t)), tabId);
  assert.equal(res.ok, true);

  await yt.waitForURL(/^chrome-extension:\/\/.*\/suspended\/suspended\.html\?/);
  const params = new URL(yt.url()).searchParams;
  assert.equal(params.get('u'), WATCH_URL);
  assert.equal(params.get('p'), '42');
  assert.equal(params.get('d'), '60');
  assert.equal(params.get('c'), 'Test Channel');
  assert.equal(params.get('t'), 'Fake Video - YouTube');
  assert.ok(params.get('k'));

  // The in-page location.replace() path was used: no extra history entry.
  assert.equal(await yt.evaluate(() => history.length), historyLength);
  await yt.waitForFunction(() => document.body.classList.contains('thumb'));
  await yt.waitForFunction(() => document.getElementById('thumb-img').naturalWidth === 1280);
  assert.equal(await yt.title(), 'Fake Video - YouTube');
  assert.equal(await yt.textContent('#title'), 'Fake Video');
  assert.match(await yt.textContent('#progress-text'), /0:42 \/ 1:00/);

  // Dimmed favicon was captured in the original page and cached.
  const favicon = await yt.getAttribute('#favicon', 'href');
  assert.match(favicon, /^data:image\/png;base64,/);

  const reg = await sw$(() => chrome.storage.local.get('registry').then((d) => Object.values(d.registry)));
  assert.equal(reg.length, 1);
  assert.equal(reg[0].tabId, tabId);
  await shot(yt, 'suspended-youtube');

  // Activating the tab must not wake it.
  await yt.bringToFront();
  await new Promise((r) => setTimeout(r, 500));
  assert.match(yt.url(), /suspended\.html/);

  await yt.click('#stage');
  await yt.waitForURL(/youtube\.com\/watch/);
  const woke = new URL(yt.url());
  assert.equal(woke.searchParams.get('v'), VIDEO_ID);
  assert.equal(woke.searchParams.get('list'), 'PL123');
  assert.equal(woke.searchParams.get('t'), '42s');
  assert.equal(await yt.evaluate(() => history.length), historyLength);

  await waitFor(
    () => sw$(() => chrome.storage.local.get('registry').then((d) => Object.keys(d.registry || {}).length === 0)),
    'registry entry removed after wake',
  );
  await yt.close();
  await other.close();
});

test('keyboard wake and background-initiated wake', async () => {
  const page = await ctx.newPage();
  await page.goto('https://example.test/kbd');
  const historyLength = await page.evaluate(() => history.length);
  const id = await tabIdFor('example.test/kbd');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  await shot(page, 'suspended-plain');
  await page.keyboard.press('Enter');
  await page.waitForURL('https://example.test/kbd');

  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  await page.waitForFunction(() => document.title === 'Example /kbd');
  await sw$((i) => globalThis.__sleepingTabs.wakeTabs([i]), id);
  await page.waitForURL('https://example.test/kbd');
  assert.equal(await page.evaluate(() => history.length), historyLength);
  await page.close();
});

test('auto-suspend respects idle time, playback, dirty forms and the allow-list', async () => {
  const idle = await ctx.newPage();
  await idle.goto('https://example.test/idle');
  const allowed = await ctx.newPage();
  await allowed.goto('https://example.test/allowed?x');
  const playing = await openYouTube(true, 10);
  const form = await ctx.newPage();
  await form.goto('https://example.test/form');
  await form.fill('#ta', 'half-written comment');
  const recent = await ctx.newPage();
  await recent.goto('https://example.test/recent');
  const active = await ctx.newPage();
  await active.goto('https://example.test/active-now');

  const ids = {
    idle: await tabIdFor('/idle'),
    allowed: await tabIdFor('/allowed'),
    playing: await tabIdFor('youtube.com/watch'),
    form: await tabIdFor('/form'),
    recent: await tabIdFor('/recent'),
    active: await tabIdFor('/active-now'),
  };
  await sw$(async (ids) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, idleMinutes: 5, allowlist: [] } });
    const { lastActive = {} } = await chrome.storage.local.get('lastActive');
    const old = Date.now() - 10 * 60000;
    for (const k of ['idle', 'allowed', 'playing', 'form', 'active']) lastActive[ids[k]] = old;
    lastActive[ids.recent] = Date.now() - 60000;
    await chrome.storage.local.set({ lastActive });
  }, ids);

  // Allow-list via the same code path as the popup toggle.
  await sw$(() => chrome.storage.local.get('settings').then(({ settings }) =>
    chrome.storage.local.set({ settings: { ...settings, allowlist: ['example.test'] } })));
  let r = await sw$(() => globalThis.__sleepingTabs.tick());
  assert.equal(r.suspended, 0, 'allow-listed domain must not be suspended');
  await sw$(() => chrome.storage.local.get('settings').then(({ settings }) =>
    chrome.storage.local.set({ settings: { ...settings, allowlist: [] } })));

  // The first tick re-stamped the playing tab (playback counts as activity); reset the clocks.
  await sw$(async (ids) => {
    const { lastActive = {} } = await chrome.storage.local.get('lastActive');
    const old = Date.now() - 10 * 60000;
    for (const k of ['idle', 'allowed', 'playing', 'form']) lastActive[ids[k]] = old;
    await chrome.storage.local.set({ lastActive });
  }, ids);
  r = await sw$(() => globalThis.__sleepingTabs.tick());
  assert.equal(r.suspended, 2, 'idle tab and the allowed one are suspended'); // /idle and /allowed

  await idle.waitForURL(/suspended\.html/);
  await allowed.waitForURL(/suspended\.html/);
  assert.match(playing.url(), /youtube\.com/);
  assert.match(form.url(), /example\.test\/form/);
  assert.match(recent.url(), /example\.test\/recent/);
  assert.match(active.url(), /example\.test\/active-now/);

  // Playback restarted the playing tab's idle clock.
  const stamped = await sw$((id) => chrome.storage.local.get('lastActive').then((d) => Date.now() - d.lastActive[id] < 30000), ids.playing);
  assert.equal(stamped, true);

  // Pause blocks auto-suspend entirely.
  await sw$(() => chrome.storage.local.set({ state: { pausedUntil: Date.now() + 3600000 } }));
  await sw$(async (ids) => {
    const { lastActive = {} } = await chrome.storage.local.get('lastActive');
    lastActive[ids.recent] = Date.now() - 10 * 60000;
    await chrome.storage.local.set({ lastActive });
  }, ids);
  r = await sw$(() => globalThis.__sleepingTabs.tick());
  assert.equal(r.suspended, 0);
  await sw$(() => chrome.storage.local.set({ state: {} }));

  for (const p of [idle, allowed, playing, form, recent, active]) await p.close();
});

test('relaunch recovery: foreign extension origin and dropped query string', async () => {
  const page = await ctx.newPage();
  await page.goto('https://example.test/relaunch');
  const id = await tabIdFor('/relaunch');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  const good = page.url();

  // Simulate Safari's new-UUID-per-launch: the tab now points at a dead extension origin.
  const foreign = good.replace(`chrome-extension://${extId}/`, 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/');
  await sw$(({ i, url }) => chrome.tabs.update(i, { url }).catch(() => null), { i: id, url: foreign });
  await sw$(() => globalThis.__sleepingTabs.onNewLaunch('smoke-test'));
  await waitFor(async () => page.url() === good, 'tab rewritten to the current extension origin');

  const meta = await sw$(() => chrome.storage.local.get('meta').then((d) => d.meta.lastLaunch));
  assert.equal(meta.reason, 'smoke-test');

  // Simulate Safari restoring the page without its query string.
  const bare = `chrome-extension://${extId}/suspended/suspended.html`;
  await sw$(({ i, url }) => chrome.tabs.update(i, { url }), { i: id, url: bare });
  await waitFor(async () => new URL(page.url()).searchParams.get('u') === 'https://example.test/relaunch', 'payload restored from registry');
  await page.waitForFunction(() => document.title === 'Example /relaunch');
  await page.close();
});

test('autoplay moved a background tab to the next video: thumbnail, title and URL agree', async () => {
  const page = await openYouTube(false, 30);
  const NEXT = 'NeXtViDeO_1';
  // What YouTube does on autoplay: pushState + new watch metadata, while a throttled
  // background tab keeps the old document.title.
  await page.evaluate((next) => {
    history.pushState({}, '', `/watch?v=${next}&list=PL123&index=2`);
    const flexy = document.createElement('ytd-watch-flexy');
    flexy.setAttribute('video-id', next);
    flexy.innerHTML = '<ytd-watch-metadata><h1><yt-formatted-string>The Next Video</yt-formatted-string></h1></ytd-watch-metadata>';
    document.body.appendChild(flexy);
  }, NEXT);
  assert.equal(await page.title(), '(2) Fake Video - YouTube');

  const id = await tabIdFor(NEXT);
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  const params = new URL(page.url()).searchParams;
  assert.equal(new URL(params.get('u')).searchParams.get('v'), NEXT);
  assert.equal(params.get('t'), 'The Next Video - YouTube');
  await page.waitForFunction(() => document.getElementById('thumb-img').src.includes('NeXtViDeO_1'));
  assert.equal(await page.textContent('#title'), 'The Next Video');
  await page.close();
});

test('preview images for other pages: wide, square, and stale meta tags', async () => {
  const pages = {};
  for (const name of ['article', 'channel', 'stale']) {
    pages[name] = await ctx.newPage();
    await pages[name].goto('https://example.test/' + name);
  }
  const keep = await ctx.newPage();
  await keep.goto('https://example.test/keep-active');
  for (const name of Object.keys(pages)) {
    const tabId = await tabIdFor('example.test/' + name);
    const res = await sw$((id) => chrome.tabs.get(id).then((t) => globalThis.__sleepingTabs.suspendManual(t)), tabId);
    assert.equal(res.ok, true, name);
    await pages[name].waitForURL(/suspended\.html\?/);
  }
  const image = (name) => new URL(pages[name].url()).searchParams.get('i');
  assert.equal(image('article'), 'https://example.test/wide.png'); // relative og:image resolved
  assert.equal(image('channel'), 'https://example.test/square.png');
  assert.equal(image('stale'), null); // og:title belongs to another page

  await pages.article.waitForFunction(() => document.body.classList.contains('preview'));
  assert.equal(await pages.article.evaluate(() => document.body.classList.contains('contain')), false);
  await pages.channel.waitForFunction(() => document.body.classList.contains('preview'));
  assert.equal(await pages.channel.evaluate(() => document.body.classList.contains('contain')), true);
  assert.equal(await pages.channel.isVisible('#play'), false);
  await shot(pages.channel, 'preview-square');
  await shot(pages.article, 'preview-wide');
  await pages.stale.waitForSelector('#title');
  assert.equal(await pages.stale.evaluate(() => document.body.classList.contains('plain')), true);
  for (const p of Object.values(pages).concat(keep)) await p.close();
});

test('video pages on other sites (Nebula): card, progress, and resume after waking', async () => {
  const page = await ctx.newPage();
  await page.goto(NEBULA_URL);
  await page.evaluate(async () => {
    const v = document.querySelector('video');
    while (!v.src) await new Promise((r) => setTimeout(r, 20));
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    v.currentTime = 25;
    v.pause();
  });
  const id = await tabIdFor('nebula.tv/videos');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  const params = new URL(page.url()).searchParams;
  assert.equal(params.get('u'), NEBULA_URL);
  assert.equal(params.get('v'), '1');
  assert.equal(params.get('p'), '25');
  assert.equal(params.get('d'), '60');
  assert.equal(params.get('c'), 'Test Creator');
  assert.equal(params.get('t'), 'Some Video Title');
  assert.equal(params.get('i'), 'https://images.nebula.tv/thumb-1?format=jpeg&width=1280');

  await page.waitForFunction(() => document.body.classList.contains('thumb'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('preview')), false);
  assert.equal(await page.isVisible('#play'), true);
  assert.equal(await page.textContent('#title'), 'Some Video Title');
  assert.equal(await page.textContent('#channel'), 'Test Creator');
  assert.match(await page.textContent('#progress-text'), /0:25 \/ 1:00/);
  await shot(page, 'suspended-nebula');

  await page.click('#stage');
  await page.waitForURL(NEBULA_URL);
  assert.equal(new URL(page.url()).search, ''); // no made-up URL parameters
  await waitFor(
    () => page.evaluate(() => Math.round(document.querySelector('video').currentTime)).catch(() => 0),
    'video seeked back to 25 s',
  );
  assert.equal(await page.evaluate(() => Math.round(document.querySelector('video').currentTime)), 25);
  await page.close();
});

test('closed sleeping tabs can be reopened: blank restore, full restore, and the reopen command', async () => {
  const keep = await ctx.newPage(); // so closing the test tab does not close the window
  await keep.goto('https://example.test/keep');
  const registry = () => sw$(() => chrome.storage.local.get('registry').then((d) => Object.values(d.registry || {})));
  const entryFor = async (url) => (await registry()).find((e) => e.url === url);
  const URL_ = 'https://example.test/closeme';

  const page = await ctx.newPage();
  await page.goto(URL_);
  const id = await tabIdFor('example.test/closeme');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  const placeholder = page.url();
  await waitFor(async () => (await entryFor(URL_))?.shown, 'placeholder shown');
  await page.close();
  await waitFor(async () => (await entryFor(URL_))?.closed, 'entry kept as closed');

  // 1. Safari brings it back as a blank tab that only kept the title.
  const blank = await ctx.newPage();
  await blank.evaluate(() => { document.title = 'Example /closeme'; });
  await blank.waitForURL(/suspended\.html/);
  assert.equal(new URL(blank.url()).searchParams.get('u'), URL_);
  await waitFor(async () => (await entryFor(URL_))?.closed === false, 'entry reopened');
  await blank.close();
  await waitFor(async () => (await entryFor(URL_))?.closed, 'closed again');

  // 2. Safari brings back the full placeholder address.
  const full = await ctx.newPage();
  await full.goto(placeholder);
  await waitFor(async () => (await entryFor(URL_))?.closed === false, 'entry rebound');
  await full.close();
  await waitFor(async () => (await entryFor(URL_))?.closed, 'closed a third time');

  // 3. The extension's own reopen command.
  const res = await sw$(() => globalThis.__sleepingTabs.reopenClosed());
  assert.equal(res.reopened, 1);
  const reopened = await waitFor(() => ctx.pages().find((p) => p.url().includes('suspended.html') && p.url().includes('closeme')), 'reopened tab');
  await reopened.waitForFunction(() => document.getElementById('title').textContent === 'Example /closeme');
  assert.equal((await entryFor(URL_)).closed, false);
  await reopened.close();
  await keep.close();
});

test('a sleeping tab that Safari reopens completely empty is filled in', async () => {
  const registry = () => sw$(() => chrome.storage.local.get('registry').then((d) => Object.values(d.registry || {})));
  const entryFor = async (url) => (await registry()).find((e) => e.url === url);
  const URL_ = 'https://example.test/middle';
  const left = await ctx.newPage();
  await left.goto('https://example.test/left');
  const page = await ctx.newPage();
  await page.goto(URL_);
  const right = await ctx.newPage();
  await right.goto('https://example.test/right');

  const id = await tabIdFor('example.test/middle');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await page.waitForURL(/suspended\.html/);
  await page.bringToFront(); // switching to it records its current position
  await waitFor(async () => (await entryFor(URL_))?.shown, 'placeholder shown');
  const { index, windowId } = await sw$((i) => chrome.tabs.get(i), id);
  await page.close();
  await waitFor(async () => (await entryFor(URL_))?.closed, 'kept as closed');

  // Safari's Reopen Closed Tab: an empty tab at the old position, no address, no title.
  const newTab = ctx.waitForEvent('page');
  await sw$(({ index, windowId }) => chrome.tabs.create({ index, windowId, url: 'about:blank' }), { index, windowId });
  const reopened = await newTab;
  await reopened.waitForURL(/suspended\.html/);
  assert.equal(new URL(reopened.url()).searchParams.get('u'), URL_);
  await reopened.close();
  await waitFor(async () => (await entryFor(URL_))?.closed, 'closed again');

  // An empty tab at the end of the window is left alone, but Option+Shift+T fills it.
  const endTab = ctx.waitForEvent('page');
  await sw$((windowId) => chrome.tabs.create({ windowId, url: 'about:blank', active: true }), windowId);
  const end = await endTab;
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal(end.url(), 'about:blank');
  const endId = await sw$(() => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id));
  const res = await sw$(() => globalThis.__sleepingTabs.reopenClosed());
  assert.equal(res.reused, true);
  await end.waitForURL(/suspended\.html/);
  assert.equal((await entryFor(URL_)).tabId, endId);
  for (const p of [end, left, right]) await p.close();
});

test('popup and options pages render', async () => {
  const yt = await openYouTube(false, 100);
  const id = await tabIdFor('youtube.com/watch');
  await sw$((i) => chrome.tabs.get(i).then((t) => globalThis.__sleepingTabs.suspendManual(t)), id);
  await yt.waitForURL(/suspended\.html/);

  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 300, height: 420 });
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForFunction(() => document.getElementById('counts').textContent.includes('asleep'));
  await shot(popup, 'popup');

  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${extId}/options/options.html`);
  await options.waitForFunction(() => document.querySelectorAll('#diag dt').length > 5);
  assert.equal(await options.inputValue('#idleMinutes'), '5');
  await options.selectOption('#idleMinutes', '30');
  await waitFor(() => sw$(() => chrome.storage.local.get('settings').then((d) => d.settings.idleMinutes === 30)), 'setting saved');
  await shot(options, 'options');
  for (const p of [yt, popup, options]) await p.close();
});

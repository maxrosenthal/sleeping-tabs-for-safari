'use strict';
/*
 * Regenerates the README images in docs/images/ from the real extension running in
 * Chromium. YouTube is stubbed: the "videos" are fictional and their thumbnails are
 * generated SVG artwork, so the images contain no third-party content.
 *
 *   npm run screenshots        (needs Playwright + Chromium, like the smoke test)
 */
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const OUT = path.join(ROOT, 'docs', 'images');

const VIDEOS = [
  { id: 'DemoSunset1', title: 'Chasing the last light: a timelapse over the mountains', channel: 'Slow Travel Films', pos: 754, dur: 1520, art: 'sunset' },
  { id: 'DemoOcean01', title: 'Why ocean waves arrive in sets', channel: 'Physics in Five', pos: 312, dur: 615, art: 'ocean' },
  { id: 'DemoCity001', title: 'Night walk through a city that never sleeps (ambient)', channel: 'Quiet Streets', pos: 2410, dur: 5400, art: 'city' },
  { id: 'DemoForest1', title: 'Building a log cabin with hand tools, part 3', channel: 'Northwoods Workshop', pos: 1033, dur: 2650, art: 'forest' },
  { id: 'DemoSpace01', title: 'How far away is the nearest star, really?', channel: 'Big Sky Explained', pos: 95, dur: 880, art: 'space' },
  { id: 'DemoShapes1', title: 'Designing with circles: a 20 minute masterclass', channel: 'Form & Colour', pos: 640, dur: 1210, art: 'shapes' },
];

/* ---------- generated thumbnail artwork (1280x720 SVG) ---------- */

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function art(kind) {
  const r = rng(kind.length * 7919);
  const W = 1280, H = 720;
  let body = '';
  if (kind === 'sunset') {
    body = `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1a5c"/><stop offset=".55" stop-color="#e2604a"/><stop offset="1" stop-color="#f7c26b"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#s)"/><circle cx="820" cy="430" r="120" fill="#ffd98a"/>
      <path d="M0 520 L180 360 L330 470 L520 300 L700 480 L860 380 L1060 500 L1280 340 L1280 720 L0 720Z" fill="#5b2d5e"/>
      <path d="M0 600 L220 470 L420 580 L640 450 L880 590 L1100 480 L1280 560 L1280 720 L0 720Z" fill="#33183f"/>`;
  } else if (kind === 'ocean') {
    let waves = '';
    for (let i = 0; i < 7; i++) {
      const y = 380 + i * 52;
      waves += `<path d="M0 ${y} Q 160 ${y - 26} 320 ${y} T 640 ${y} T 960 ${y} T 1280 ${y} V720 H0Z" fill="hsl(${200 + i * 4} 70% ${48 - i * 5}%)" opacity=".9"/>`;
    }
    body = `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd8f5"/><stop offset="1" stop-color="#e9f6fb"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#s)"/><circle cx="1050" cy="150" r="70" fill="#fff6c9"/>${waves}`;
  } else if (kind === 'city') {
    let b = '';
    let x = 0;
    while (x < W) {
      const w = 60 + r() * 90, h = 180 + r() * 360;
      b += `<rect x="${x}" y="${H - h}" width="${w}" height="${h}" fill="#141a33"/>`;
      for (let wy = H - h + 16; wy < H - 20; wy += 26) {
        for (let wx = x + 10; wx < x + w - 14; wx += 18) {
          if (r() < 0.35) b += `<rect x="${wx}" y="${wy}" width="8" height="12" fill="#ffd27a" opacity="${0.5 + r() * 0.5}"/>`;
        }
      }
      x += w + 6;
    }
    body = `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1026"/><stop offset="1" stop-color="#3a2a6b"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#s)"/><circle cx="220" cy="140" r="54" fill="#f1ecd6"/>${b}`;
  } else if (kind === 'forest') {
    let t = '';
    for (let layer = 0; layer < 3; layer++) {
      const base = 430 + layer * 110;
      const col = ['#5f8f6b', '#3d6b4c', '#22442f'][layer];
      for (let i = -1; i < 18; i++) {
        const cx = i * 80 + r() * 40, h = 160 + r() * 120;
        t += `<path d="M${cx} ${base - h} L${cx + 55} ${base + 40} L${cx - 55} ${base + 40}Z" fill="${col}"/>`;
      }
      t += `<rect x="0" y="${base + 38}" width="${W}" height="${H}" fill="${col}"/>`;
    }
    body = `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9e8d4"/><stop offset="1" stop-color="#a8c7a3"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#s)"/>${t}`;
  } else if (kind === 'space') {
    let st = '';
    for (let i = 0; i < 260; i++) st += `<circle cx="${r() * W}" cy="${r() * H}" r="${r() * 1.8 + 0.3}" fill="#fff" opacity="${0.3 + r() * 0.7}"/>`;
    body = `<defs><radialGradient id="p" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#f3b26b"/><stop offset="1" stop-color="#8a3d1f"/></radialGradient></defs>
      <rect width="${W}" height="${H}" fill="#05060f"/>${st}
      <circle cx="760" cy="380" r="170" fill="url(#p)"/>
      <ellipse cx="760" cy="380" rx="300" ry="54" fill="none" stroke="#e8d3b0" stroke-width="10" opacity=".8" transform="rotate(-14 760 380)"/>`;
  } else {
    const cols = ['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#073b4c'];
    let c = '';
    for (let i = 0; i < 14; i++) c += `<circle cx="${r() * W}" cy="${r() * H}" r="${60 + r() * 200}" fill="${cols[i % cols.length]}" opacity=".85"/>`;
    body = `<rect width="${W}" height="${H}" fill="#fdf6ec"/>${c}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`;
}

function silentWav(seconds) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36);
  b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}

function watchPage(v) {
  // Duration is faked by the progress values passed to the suspended page directly.
  return `<!doctype html><html><head><title>${v.title} - YouTube</title></head><body>
    <div id="movie_player" class="html5-video-player"><video></video></div>
    <div id="owner"><div id="channel-name"><a href="#">${v.channel}</a></div></div>
    <script>fetch('/silence.wav').then(r => r.blob()).then(b => { document.querySelector('video').src = URL.createObjectURL(b); });</script>
    </body></html>`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker');
    const extId = new URL(sw.url()).host;

    // Render each artwork to PNG once.
    const thumbs = {};
    const painter = await ctx.newPage();
    await painter.setViewportSize({ width: 1280, height: 720 });
    for (const v of VIDEOS) {
      await painter.setContent(`<html><body style="margin:0">${art(v.art)}</body></html>`);
      thumbs[v.id] = await painter.screenshot({ type: 'png' });
    }
    await painter.close();

    const wav = silentWav(10);
    await ctx.route('https://www.youtube.com/**', (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/silence.wav') return route.fulfill({ body: wav, contentType: 'audio/wav' });
      const v = VIDEOS.find((x) => x.id === u.searchParams.get('v')) || VIDEOS[0];
      return route.fulfill({ body: watchPage(v), contentType: 'text/html' });
    });
    await ctx.route('https://i.ytimg.com/**', (route) => {
      const m = /\/vi\/([^/]+)\/maxresdefault/.exec(route.request().url());
      if (m && thumbs[m[1]]) return route.fulfill({ body: thumbs[m[1]], contentType: 'image/png' });
      return route.fulfill({ status: 404, body: '' });
    });

    // Suspend each video through the real extension, then patch in a nicer position/duration.
    const tiles = [];
    for (const v of VIDEOS) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`https://www.youtube.com/watch?v=${v.id}`);
      const tabId = await sw.evaluate(async (id) => (await chrome.tabs.query({})).find((t) => (t.url || '').includes(id)).id, v.id);
      await sw.evaluate((id) => chrome.tabs.get(id).then((t) => globalThis.__sleepingTabs.suspendManual(t)), tabId);
      await page.waitForURL(/suspended\.html/);
      const u = new URL(page.url());
      u.searchParams.set('p', String(v.pos));
      u.searchParams.set('d', String(v.dur));
      await page.goto(u.toString());
      await page.waitForFunction(() => document.getElementById('thumb-img').naturalWidth > 0);
      await page.waitForTimeout(150);
      tiles.push({ page, v });
    }

    // Hero: one suspended tab at 2x.
    const hero = await ctx.newPage();
    await hero.setViewportSize({ width: 1280, height: 720 });
    await hero.goto(tiles[0].page.url());
    await hero.waitForFunction(() => document.getElementById('thumb-img').naturalWidth > 0);
    const heroCdp = await ctx.newCDPSession(hero);
    await heroCdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 2, mobile: false });
    await hero.waitForTimeout(200);
    await hero.screenshot({ path: path.join(OUT, 'suspended-youtube.jpg'), type: 'jpeg', quality: 86 });

    // Grid of all suspended tabs.
    const tileImgs = [];
    for (const { page } of tiles) tileImgs.push((await page.screenshot({ type: 'jpeg', quality: 85 })).toString('base64'));
    const grid = await ctx.newPage();
    await grid.setViewportSize({ width: 1280, height: 600 });
    await grid.setContent(`<!doctype html><html><head><style>
      body { margin: 0; background: #ececf1; font-family: -apple-system, system-ui, sans-serif; }
      .g { display: grid; grid-template-columns: repeat(3, 1fr); gap: 22px; padding: 28px; }
      img { width: 100%; border-radius: 12px; box-shadow: 0 6px 20px rgba(0,0,0,.18); display: block; }
    </style></head><body><div class="g">${tileImgs.map((b) => `<img src="data:image/jpeg;base64,${b}">`).join('')}</div></body></html>`);
    const gridCdp = await ctx.newCDPSession(grid);
    const h = await grid.evaluate(() => document.querySelector('.g').getBoundingClientRect().height);
    await gridCdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: Math.ceil(h), deviceScaleFactor: 2, mobile: false });
    await grid.waitForTimeout(200);
    await grid.screenshot({ path: path.join(OUT, 'suspended-grid.jpg'), type: 'jpeg', quality: 84 });

    // Plain (non-YouTube) placeholder.
    await ctx.route('https://example.org/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Long read: how sourdough starters work</title><h1>Article</h1>' }));
    const plain = await ctx.newPage();
    await plain.setViewportSize({ width: 960, height: 540 });
    await plain.goto('https://example.org/sourdough');
    const plainId = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => (t.url || '').includes('sourdough')).id);
    await sw.evaluate((id) => chrome.tabs.get(id).then((t) => globalThis.__sleepingTabs.suspendManual(t)), plainId);
    await plain.waitForURL(/suspended\.html/);
    await plain.waitForTimeout(200);
    const plainCdp = await ctx.newCDPSession(plain);
    await plainCdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 2, mobile: false });
    await plain.screenshot({ path: path.join(OUT, 'suspended-plain.png') });

    // Popup, pretending the active tab is a normal YouTube tab.
    const live = await ctx.newPage();
    await live.goto(`https://www.youtube.com/watch?v=${VIDEOS[1].id}&x=popup`);
    const liveTab = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => (t.url || '').includes('x=popup')));
    const popup = await ctx.newPage();
    await popup.addInitScript((t) => {
      const orig = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (q) => (q && q.active ? Promise.resolve([t]) : orig(q));
    }, liveTab);
    const popupCdp = await ctx.newCDPSession(popup);
    await popupCdp.send('Emulation.setDeviceMetricsOverride', { width: 300, height: 340, deviceScaleFactor: 2, mobile: false });
    await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
    await popup.waitForFunction(() => document.getElementById('counts').textContent.includes('asleep'));
    const box = await popup.evaluate(() => document.body.getBoundingClientRect().height);
    await popup.screenshot({ path: path.join(OUT, 'popup.png'), clip: { x: 0, y: 0, width: 300, height: Math.ceil(box) } });

    // Settings page (top part).
    const options = await ctx.newPage();
    await options.setViewportSize({ width: 760, height: 900 });
    const optCdp = await ctx.newCDPSession(options);
    await optCdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 2, mobile: false });
    await options.goto(`chrome-extension://${extId}/options/options.html`);
    await options.waitForFunction(() => document.querySelectorAll('#diag dt').length > 5);
    await options.screenshot({ path: path.join(OUT, 'settings.png'), clip: { x: 0, y: 0, width: 760, height: 900 } });

    // Social preview (upload in GitHub: Settings > General > Social preview).
    const logo = fs.readFileSync(path.join(OUT, 'logo.svg'), 'utf8');
    const social = await ctx.newPage();
    await social.setViewportSize({ width: 1280, height: 640 });
    await social.setContent(`<!doctype html><html><head><style>
      body { margin: 0; width: 1280px; height: 640px; overflow: hidden; font-family: -apple-system, "Segoe UI", system-ui, sans-serif;
             background: linear-gradient(135deg, #1d1a4a, #3b357f); color: #fff; display: flex; align-items: center; }
      .l { padding: 0 0 0 80px; width: 560px; }
      .l svg { width: 128px; height: 128px; }
      h1 { font-size: 72px; margin: 24px 0 12px; letter-spacing: -1px; }
      h1 span { display: block; font-size: 40px; font-weight: 500; color: #d9d6ff; letter-spacing: 0; margin-top: 4px; }
      p { font-size: 28px; line-height: 1.35; color: #d9d6ff; margin: 0; }
      .r { flex: 1; display: flex; justify-content: center; }
      .r img { width: 560px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,.45); transform: rotate(2deg); }
    </style></head><body>
      <div class="l">${logo}<h1>Sleeping Tabs<span>for Safari</span></h1><p>Free, open-source tab suspender for macOS. Frees memory, keeps YouTube thumbnails and your place in the video.</p></div>
      <div class="r"><img src="data:image/jpeg;base64,${tileImgs[0]}"></div>
    </body></html>`);
    await social.screenshot({ path: path.join(OUT, 'social-preview.png') });

    console.log('wrote', fs.readdirSync(OUT).join(', '));
  } finally {
    await ctx.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

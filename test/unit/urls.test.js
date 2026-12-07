'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../extension/lib/core.js');

const SAFARI_A = 'safari-web-extension://11111111-AAAA-4BBB-8CCC-000000000001/';
const SAFARI_B = 'safari-web-extension://22222222-AAAA-4BBB-8CCC-000000000002/';

test('buildSuspendedUrl / parseSuspendedUrl round-trip', () => {
  const info = {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&index=3&t=5s',
    title: 'Rick Astley - Never Gonna Give You Up (Official Video) - YouTube & "friends" 100%',
    favicon: 'https://www.youtube.com/s/desktop/abc/img/favicon_32x32.png',
    position: 754.9,
    duration: 213,
    channel: 'Rick Astley',
    key: 'abc123',
  };
  const url = C.buildSuspendedUrl(SAFARI_A, info);
  assert.ok(url.startsWith(SAFARI_A + 'suspended/suspended.html?'));
  const parsed = C.parseSuspendedUrl(url);
  assert.equal(parsed.url, info.url);
  assert.equal(parsed.title, info.title);
  assert.equal(parsed.favicon, info.favicon);
  assert.equal(parsed.position, 754);
  assert.equal(parsed.duration, 213);
  assert.equal(parsed.channel, 'Rick Astley');
  assert.equal(parsed.key, 'abc123');
  assert.equal(parsed.hasPayload, true);
  assert.equal(parsed.base, SAFARI_A.toLowerCase());
});

test('unicode, hash and plus signs survive encoding', () => {
  const info = { url: 'https://example.com/a+b/ü?q=1+2&x=%20#frag', title: 'Ünïcödé 💤 + plus' };
  const parsed = C.parseSuspendedUrl(C.buildSuspendedUrl('chrome-extension://abcdefghijklmnop/', info));
  assert.equal(parsed.url, info.url);
  assert.equal(parsed.title, info.title);
});

test('parseSuspendedUrl rejects other pages and non-http targets', () => {
  assert.equal(C.parseSuspendedUrl('https://example.com/suspended/suspended.html?u=https://a.b'), null);
  assert.equal(C.parseSuspendedUrl(SAFARI_A + 'popup/popup.html'), null);
  assert.equal(C.parseSuspendedUrl('not a url'), null);
  assert.equal(C.parseSuspendedUrl(undefined), null);
  const js = C.parseSuspendedUrl(SAFARI_A + 'suspended/suspended.html?u=javascript:alert(1)');
  assert.equal(js.hasPayload, false);
  assert.equal(js.url, null);
  const bare = C.parseSuspendedUrl(SAFARI_A + 'suspended/suspended.html');
  assert.equal(bare.hasPayload, false);
});

test('data: favicons are kept out of the URL', () => {
  const url = C.buildSuspendedUrl(SAFARI_A, { url: 'https://a.example/', favicon: 'data:image/png;base64,AAAA' });
  assert.equal(C.parseSuspendedUrl(url).favicon, '');
});

test('rewriteToCurrentBase moves foreign UUID placeholders, keeps the query', () => {
  const old = C.buildSuspendedUrl(SAFARI_A, { url: 'https://example.com/x?y=1', title: 'X', key: 'k1' });
  const rewritten = C.rewriteToCurrentBase(old, SAFARI_B);
  assert.ok(rewritten.startsWith('safari-web-extension://22222222-AAAA-4BBB-8CCC-000000000002/suspended/suspended.html?'));
  assert.equal(new URL(rewritten).search, new URL(old).search);
  assert.equal(C.parseSuspendedUrl(rewritten).url, 'https://example.com/x?y=1');
});

test('rewriteToCurrentBase leaves current-base, case-different and unrelated URLs alone', () => {
  const cur = C.buildSuspendedUrl(SAFARI_B, { url: 'https://example.com/' });
  assert.equal(C.rewriteToCurrentBase(cur, SAFARI_B), null);
  assert.equal(C.rewriteToCurrentBase(cur, SAFARI_B.toLowerCase()), null);
  assert.equal(C.rewriteToCurrentBase('https://example.com/', SAFARI_B), null);
  assert.equal(C.rewriteToCurrentBase(SAFARI_A + 'options/options.html', SAFARI_B), null);
});

test('rewriteToCurrentBase also handles a payload-less foreign placeholder', () => {
  const rewritten = C.rewriteToCurrentBase(SAFARI_A + 'suspended/suspended.html', SAFARI_B);
  assert.equal(rewritten, 'safari-web-extension://22222222-AAAA-4BBB-8CCC-000000000002/suspended/suspended.html');
});

test('isHttpUrl and hostOf', () => {
  assert.equal(C.isHttpUrl('https://a.b/'), true);
  assert.equal(C.isHttpUrl('http://localhost:8080/'), true);
  assert.equal(C.isHttpUrl('file:///etc/hosts'), false);
  assert.equal(C.isHttpUrl('about:blank'), false);
  assert.equal(C.isHttpUrl(SAFARI_A), false);
  assert.equal(C.hostOf('https://WWW.Example.com:8443/x'), 'www.example.com');
  assert.equal(C.hostOf('about:blank'), '');
});

test('parseSuspendedUrl drops unsafe favicons', () => {
  const page = SAFARI_A + 'suspended/suspended.html?u=' + encodeURIComponent('https://example.com/') + '&f=';
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml,<svg onload=alert(1)>', 'file:///etc/passwd', '//evil.example/x.png', 'x'.repeat(10)]) {
    assert.equal(C.parseSuspendedUrl(page + encodeURIComponent(bad)).favicon, '', bad);
  }
  const ok = 'https://example.com/favicon.ico';
  assert.equal(C.parseSuspendedUrl(page + encodeURIComponent(ok)).favicon, ok);
  assert.equal(C.parseSuspendedUrl(page + encodeURIComponent('https://e.com/' + 'a'.repeat(3000))).favicon, '');
});

test('safeImageSrc accepts http(s) and raster data URLs only', () => {
  assert.equal(C.safeImageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(C.safeImageSrc('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(C.safeImageSrc('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(C.safeImageSrc('data:image/png;base64,abc"><script>'), '');
  assert.equal(C.safeImageSrc('javascript:alert(1)'), '');
  assert.equal(C.safeImageSrc(null), '');
});

test('wakeUrl only returns http(s) addresses', () => {
  assert.equal(C.wakeUrl({ url: 'javascript:alert(1)', position: 0 }), null);
  assert.equal(C.wakeUrl({ url: 'data:text/html,hi', position: 0 }), null);
  assert.equal(C.wakeUrl(null), null);
  assert.equal(C.wakeUrl({ url: 'https://example.com/', position: 0 }), 'https://example.com/');
});

test('preview image survives the round trip, unsafe ones are dropped', () => {
  const info = { url: 'https://example.com/a', title: 'A', image: 'https://cdn.example.com/og.jpg' };
  assert.equal(C.parseSuspendedUrl(C.buildSuspendedUrl(SAFARI_A, info)).image, info.image);
  const bad = C.buildSuspendedUrl(SAFARI_A, { ...info, image: 'javascript:alert(1)' });
  assert.equal(new URL(bad).searchParams.get('i'), null);
  const page = SAFARI_A + 'suspended/suspended.html?u=' + encodeURIComponent('https://example.com/') + '&i=';
  assert.equal(C.parseSuspendedUrl(page + encodeURIComponent('data:text/html,x')).image, '');
  assert.equal(C.parseSuspendedUrl(page + encodeURIComponent('data:image/png;base64,iVBORw0KGgo=')).image, '');
  assert.equal(C.parseSuspendedUrl(SAFARI_A + 'suspended/suspended.html?u=https%3A%2F%2Fa.b%2F').image, '');
});

test('pickPreviewImage', () => {
  const meta = (image, title) => ({ image, title });
  assert.equal(C.pickPreviewImage(meta('https://e.com/og.jpg', 'Big news'), 'https://e.com/a', 'Big news - Example Times'), 'https://e.com/og.jpg');
  assert.equal(C.pickPreviewImage(meta('https://e.com/og.jpg', ''), 'https://e.com/a', 'Anything'), 'https://e.com/og.jpg');
  // YouTube channel page; the title count prefix "(3) " is ignored.
  assert.equal(C.pickPreviewImage(meta('https://yt3.ggpht.com/avatar=s900', 'Spiel und Zeug'),
    'https://www.youtube.com/@spielundzeug', '(3) Spiel und Zeug - YouTube'), 'https://yt3.ggpht.com/avatar=s900');
  // Stale meta tags from the previous page of a single-page app.
  assert.equal(C.pickPreviewImage(meta('https://e.com/old.jpg', 'Old page'), 'https://e.com/new', 'New page'), '');
  // Videos use the real thumbnail; the generic YouTube logo is skipped.
  assert.equal(C.pickPreviewImage(meta('https://i.ytimg.com/vi/x/maxresdefault.jpg', 'V'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'V - YouTube'), '');
  assert.equal(C.pickPreviewImage(meta('https://www.youtube.com/img/desktop/yt_1200.png', 'YouTube'),
    'https://www.youtube.com/results?search_query=x', 'x - YouTube'), '');
  // Unsafe or missing.
  assert.equal(C.pickPreviewImage(meta('javascript:alert(1)', ''), 'https://e.com/', 'T'), '');
  assert.equal(C.pickPreviewImage(meta('data:image/png;base64,iVBORw0KGgo=', ''), 'https://e.com/', 'T'), '');
  assert.equal(C.pickPreviewImage(null, 'https://e.com/', 'T'), '');
  assert.equal(C.pickPreviewImage(meta('https://e.com/' + 'a'.repeat(3000), ''), 'https://e.com/', 'T'), '');
});

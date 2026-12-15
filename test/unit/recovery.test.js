'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../extension/lib/core.js');

const OLD = 'safari-web-extension://AAAAAAAA-0000-4000-8000-000000000001/';
const NEW = 'safari-web-extension://BBBBBBBB-0000-4000-8000-000000000002/';

function entry(key, over) {
  return { key, url: `https://www.youtube.com/watch?v=${key.padEnd(11, 'x')}`, title: `Video ${key}`, position: 120, duration: 600, tabId: 100, lost: false, ...over };
}
const placeholder = (base, e) => C.buildSuspendedUrl(base, e);

test('launch: foreign-UUID placeholders are rewritten and rebound by key', () => {
  const e1 = entry('k1', { tabId: 5 });
  const tabs = [{ id: 9, windowId: 1, index: 0, url: placeholder(OLD, e1), title: e1.title }];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: true });
  assert.equal(plan.rewrites.length, 1);
  assert.equal(plan.rewrites[0].tabId, 9);
  assert.ok(plan.rewrites[0].url.startsWith(NEW));
  assert.equal(C.parseSuspendedUrl(plan.rewrites[0].url).url, e1.url);
  assert.deepEqual(plan.rebinds, [{ key: 'k1', tabId: 9, windowId: 1, index: 0 }]);
  assert.deepEqual(plan.lost, []);
  assert.equal(plan.survey.foreignOrigin, 1);
});

test('launch: if Safari already rewrote the UUID, nothing is rewritten', () => {
  const e1 = entry('k1', { tabId: 9 });
  const tabs = [{ id: 9, url: placeholder(NEW, e1), title: e1.title }];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: true });
  assert.deepEqual(plan.rewrites, []);
  assert.deepEqual(plan.rebinds, []);
  assert.equal(plan.survey.currentOrigin, 1);
});

test('launch: query string dropped -> restored from the registry by title', () => {
  const e1 = entry('k1');
  const e2 = entry('k2');
  const tabs = [
    { id: 1, url: OLD + 'suspended/suspended.html', title: 'Video k2' },
    { id: 2, url: undefined, title: 'Video k1' }, // Safari hid the URL entirely
  ];
  const plan = C.planRecovery(tabs, [e1, e2], NEW, { launch: true });
  const byTab = Object.fromEntries(plan.restores.map((r) => [r.tabId, r]));
  assert.equal(byTab[1].key, 'k2');
  assert.equal(byTab[2].key, 'k1');
  assert.ok(byTab[1].url.startsWith(NEW));
  assert.equal(C.parseSuspendedUrl(byTab[1].url).position, 120);
  assert.deepEqual(plan.lost, []);
  assert.equal(plan.survey.payloadless, 1);
  assert.equal(plan.survey.unknownUrl, 1);
});

test('launch: payload-less placeholder that still has its key is restored by key', () => {
  const e1 = entry('k1');
  const tabs = [{ id: 3, url: OLD + 'suspended/suspended.html?k=k1', title: 'whatever' }];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: true });
  assert.equal(plan.restores.length, 1);
  assert.equal(plan.restores[0].key, 'k1');
});

test('launch: unmatched entries become lost; placeholders without entry are adopted', () => {
  const e1 = entry('k1');
  const orphanInfo = { url: 'https://example.com/a', title: 'A' };
  const tabs = [
    { id: 4, url: placeholder(NEW, orphanInfo), title: 'A' },
    { id: 5, url: 'https://example.com/normal', title: 'Video k1' }, // same title, but a normal page
  ];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: true });
  assert.deepEqual(plan.lost, ['k1']);
  assert.equal(plan.adopt.length, 1);
  assert.equal(plan.adopt[0].tab.id, 4);
  assert.deepEqual(plan.restores, []);
});

test('session: closed tabs become lost, woken tabs are stale, live ones untouched', () => {
  const live = entry('k1', { tabId: 1 });
  const closed = entry('k2', { tabId: 2 });
  const woken = entry('k3', { tabId: 3 });
  const alreadyLost = entry('k4', { tabId: null, lost: true });
  const tabs = [
    { id: 1, url: placeholder(NEW, live), title: live.title },
    { id: 3, url: woken.url, title: woken.title },
  ];
  const plan = C.planRecovery(tabs, [live, closed, woken, alreadyLost], NEW, { launch: false });
  assert.deepEqual(plan.lost, ['k2']);
  assert.deepEqual(plan.stale, ['k3']);
  assert.deepEqual(plan.rebinds, []);
  assert.deepEqual(plan.rewrites, []);
});

test('session: hidden-URL tabs are not title-matched outside a launch', () => {
  const e1 = entry('k1', { tabId: 50, lost: true });
  const tabs = [{ id: 7, url: undefined, title: e1.title }];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: false });
  assert.deepEqual(plan.restores, []);
});

test('a lost entry is revived when its placeholder shows up later', () => {
  const e1 = entry('k1', { tabId: null, lost: true });
  const tabs = [{ id: 8, windowId: 2, index: 3, url: placeholder(OLD, e1), title: e1.title }];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: false });
  assert.deepEqual(plan.rebinds, [{ key: 'k1', tabId: 8, windowId: 2, index: 3 }]);
  assert.equal(plan.rewrites.length, 1);
});

test('each entry is used at most once', () => {
  const e1 = entry('k1');
  const tabs = [
    { id: 1, url: OLD + 'suspended/suspended.html', title: 'Video k1' },
    { id: 2, url: OLD + 'suspended/suspended.html', title: 'Video k1' },
  ];
  const plan = C.planRecovery(tabs, [e1], NEW, { launch: true });
  assert.equal(plan.restores.length, 1);
});

test('randomKey is 16 hex chars', () => {
  assert.match(C.randomKey(), /^[0-9a-f]{16}$/);
  assert.notEqual(C.randomKey(), C.randomKey());
});

test('findReopened: recognises a closed sleeping tab that Safari reopened', () => {
  const now = 1_000_000_000;
  const base = 'safari-web-extension://abc/';
  const a = { key: 'a', url: 'https://example.com/a', title: 'Article A', closed: true, closedAt: now - 60000 };
  const b = { key: 'b', url: 'https://example.com/b', title: 'Article B', closed: true, closedAt: now - 30000 };
  const old = { key: 'c', url: 'https://example.com/c', title: 'Old one', closed: true, closedAt: now - 3600000 };
  const open = { key: 'd', url: 'https://example.com/d', title: 'Open one', closed: false };
  const entries = [a, b, old, open];

  // Placeholder URL with its key, or with payload but no key.
  assert.equal(C.findReopened({ url: C.buildSuspendedUrl(base, a) }, entries, now), a);
  assert.equal(C.findReopened({ url: C.buildSuspendedUrl(base, { url: b.url, title: 'x' }) }, entries, now), b);
  // Blank tab that kept only the title (with or without a title prefix).
  assert.equal(C.findReopened({ url: '', title: 'Article A' }, entries, now), a);
  assert.equal(C.findReopened({ url: 'about:blank', title: 'z Article B' }, entries, now), b);
  // Placeholder without its query string: matched by title.
  assert.equal(C.findReopened({ url: base + 'suspended/suspended.html', title: 'Article B' }, entries, now), b);
  // Not matched: too old, still open, a real page, unknown title, nothing closed.
  assert.equal(C.findReopened({ url: '', title: 'Old one' }, entries, now), null);
  assert.equal(C.findReopened({ url: '', title: 'Open one' }, entries, now), null);
  assert.equal(C.findReopened({ url: 'https://example.com/a', title: 'Article A' }, entries, now), null);
  assert.equal(C.findReopened({ url: '', title: 'Something else' }, entries, now), null);
  assert.equal(C.findReopened({ url: '', title: 'Article A' }, [open], now), null);
});

test('findReopened: a completely blank tab is matched by position only', () => {
  const now = 2_000_000_000;
  const e = { key: 'a', url: 'https://example.com/a', title: 'A', closed: true, closedAt: now - 5000, windowId: 1, index: 3 };
  const blank = { url: '', title: '', windowId: 1, index: 3 };
  assert.equal(C.findReopened(blank, [e], now, 8), e);
  assert.equal(C.findReopened({ ...blank, url: 'about:blank', title: 'about:blank' }, [e], now, 8), e);
  // Wrong place, other window, too late, or at the end of the window (where Cmd+T opens).
  assert.equal(C.findReopened({ ...blank, index: 4 }, [e], now, 8), null);
  assert.equal(C.findReopened({ ...blank, windowId: 2 }, [e], now, 8), null);
  assert.equal(C.findReopened(blank, [e], now + 61000, 8), null);
  assert.equal(C.findReopened(blank, [e], now, 4), null);
  assert.equal(C.findReopened(blank, [e], now), null);
  assert.equal(C.isBlankTab({ url: 'https://example.com/', title: '' }), false);
});

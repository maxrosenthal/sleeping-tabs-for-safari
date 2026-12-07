'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../extension/lib/core.js');

const NOW = 1_700_000_000_000;
const MIN = 60_000;
const settings = C.normalizeSettings({});
const tab = (over) => ({ id: 1, url: 'https://example.com/page', active: false, pinned: false, audible: false, incognito: false, ...over });
const auto = (t, over) => C.eligibility(t, { settings, now: NOW, lastActive: NOW - 31 * MIN, paused: false, mode: 'auto', ...over });

test('normalizeSettings fills defaults and repairs bad values', () => {
  assert.deepEqual(C.normalizeSettings(null), { ...C.DEFAULT_SETTINGS, allowlist: [] });
  const s = C.normalizeSettings({ idleMinutes: '45', skipPinned: 'yes', allowlist: ['https://www.Example.com/x', 'bad domain', 'example.com'], titlePrefix: 'abcdefg' });
  assert.equal(s.idleMinutes, 30); // string rejected, default used
  assert.equal(s.skipPinned, true);
  assert.deepEqual(s.allowlist, ['example.com']);
  assert.equal(s.titlePrefix, 'abcd');
  assert.equal(C.normalizeSettings({ idleMinutes: -5 }).idleMinutes, 0);
  assert.equal(C.normalizeSettings({ idleMinutes: 99999 }).idleMinutes, 10080);
});

test('idle background http tab is eligible', () => {
  assert.deepEqual(auto(tab()), { ok: true, reason: null });
});

test('auto mode never suspends protected tabs', () => {
  assert.equal(auto(tab({ active: true })).reason, 'active');
  assert.equal(auto(tab({ pinned: true })).reason, 'pinned');
  assert.equal(auto(tab({ audible: true })).reason, 'audible');
  assert.equal(auto(tab({ incognito: true })).reason, 'incognito');
  assert.equal(auto(tab({ url: 'file:///x' })).reason, 'not-http');
  assert.equal(auto(tab({ url: 'about:blank' })).reason, 'not-http');
  assert.equal(auto(tab({ url: 'safari-web-extension://X/suspended/suspended.html?u=https://a.b/' })).reason, 'suspended');
  assert.equal(auto(tab(), { paused: true }).reason, 'paused');
  assert.equal(auto(tab(), { lastActive: NOW - 29 * MIN }).reason, 'recent');
  assert.equal(auto(tab(), { lastActive: undefined }).reason, 'unknown-idle');
  assert.equal(auto(tab({ url: 'https://mail.example.com/' }), { settings: { ...settings, allowlist: ['example.com'] } }).reason, 'allowlisted');
  assert.equal(auto(tab(), { settings: { ...settings, idleMinutes: 0 } }).reason, 'disabled');
  assert.equal(auto(tab({ url: undefined })).reason, 'no-url');
});

test('pinned and audible protection follow settings', () => {
  const loose = { ...settings, skipPinned: false, skipAudible: false };
  assert.equal(auto(tab({ pinned: true }), { settings: loose }).ok, true);
  assert.equal(auto(tab({ audible: true }), { settings: loose }).ok, true);
});

test('"others" mode ignores idle time and pause but keeps protections', () => {
  const o = (t) => C.eligibility(t, { settings, mode: 'others', paused: true });
  assert.equal(o(tab()).ok, true);
  assert.equal(o(tab({ active: true })).reason, 'active');
  assert.equal(o(tab({ pinned: true })).reason, 'pinned');
});

test('manual mode only refuses what cannot be suspended', () => {
  const m = (t) => C.eligibility(t, { settings, mode: 'manual' });
  assert.equal(m(tab({ active: true, pinned: true, audible: true })).ok, true);
  assert.equal(m(tab({ url: 'about:blank' })).reason, 'not-http');
});

test('probeVerdict', () => {
  assert.equal(C.probeVerdict({ playing: false, dirty: false }, settings).ok, true);
  assert.equal(C.probeVerdict({ playing: true, dirty: false }, settings).reason, 'playing');
  assert.equal(C.probeVerdict({ playing: false, dirty: true }, settings).reason, 'dirty-form');
  assert.equal(C.probeVerdict(null, settings).reason, 'uninspectable');
  assert.equal(C.probeVerdict(null, { ...settings, suspendUninspectable: true }).ok, true);
  assert.equal(C.probeVerdict({ playing: true }, { ...settings, skipAudible: false }).ok, true);
  assert.equal(C.probeVerdict({ dirty: true }, { ...settings, skipDirtyForms: false }).ok, true);
});

test('isPaused', () => {
  assert.equal(C.isPaused({}, NOW), false);
  assert.equal(C.isPaused({ pausedUntil: NOW + 1 }, NOW), true);
  assert.equal(C.isPaused({ pausedUntil: NOW - 1 }, NOW), false);
  assert.equal(C.isPaused({ pausedUntilRelaunch: true }, NOW), true);
});

test('allow-list normalisation, matching and toggling', () => {
  assert.equal(C.normalizeDomain('https://www.Example.com:8080/path?q'), 'example.com');
  assert.equal(C.normalizeDomain('*.example.com'), 'example.com');
  assert.equal(C.normalizeDomain('not a domain'), '');
  assert.equal(C.isAllowlisted('https://a.b.example.com/', ['example.com']), true);
  assert.equal(C.isAllowlisted('https://notexample.com/', ['example.com']), false);
  assert.equal(C.isAllowlisted('about:blank', ['example.com']), false);

  let r = C.toggleDomain([], 'https://www.youtube.com/watch?v=x');
  assert.deepEqual(r, { list: ['youtube.com'], allowlisted: true });
  r = C.toggleDomain(r.list, 'https://www.youtube.com/');
  assert.deepEqual(r, { list: [], allowlisted: false });
  // Removing a subdomain that is covered by a parent entry removes the parent entry.
  r = C.toggleDomain(['example.com', 'other.org'], 'https://mail.example.com/');
  assert.deepEqual(r, { list: ['other.org'], allowlisted: false });
});

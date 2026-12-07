'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../extension/lib/core.js');

const ID = 'dQw4w9WgXcQ';

test('parseYouTube recognises watch, youtu.be, shorts, live, mobile and music URLs', () => {
  assert.deepEqual(C.parseYouTube(`https://www.youtube.com/watch?v=${ID}`), { id: ID, kind: 'watch', list: null, start: null });
  assert.equal(C.parseYouTube(`https://youtube.com/watch?v=${ID}&list=PLx&index=2`).list, 'PLx');
  assert.equal(C.parseYouTube(`https://m.youtube.com/watch?v=${ID}`).id, ID);
  assert.equal(C.parseYouTube(`https://music.youtube.com/watch?v=${ID}`).id, ID);
  assert.deepEqual(C.parseYouTube(`https://youtu.be/${ID}?t=42`), { id: ID, kind: 'watch', list: null, start: 42 });
  assert.equal(C.parseYouTube(`https://www.youtube.com/shorts/${ID}`).kind, 'shorts');
  assert.equal(C.parseYouTube(`https://www.youtube.com/live/${ID}?si=x`).kind, 'watch');
});

test('parseYouTube rejects non-video pages', () => {
  assert.equal(C.parseYouTube('https://www.youtube.com/'), null);
  assert.equal(C.parseYouTube('https://www.youtube.com/@channel'), null);
  assert.equal(C.parseYouTube('https://www.youtube.com/watch?v=short'), null);
  assert.equal(C.parseYouTube(`https://notyoutube.com/watch?v=${ID}`), null);
  assert.equal(C.parseYouTube(`https://youtube.com.evil.example/watch?v=${ID}`), null);
  assert.equal(C.parseYouTube('garbage'), null);
});

test('parseTimestamp handles all YouTube t= formats', () => {
  assert.equal(C.parseTimestamp('90'), 90);
  assert.equal(C.parseTimestamp('90s'), 90);
  assert.equal(C.parseTimestamp('90.7'), 90);
  assert.equal(C.parseTimestamp('1m30s'), 90);
  assert.equal(C.parseTimestamp('1h2m3s'), 3723);
  assert.equal(C.parseTimestamp('2m'), 120);
  assert.equal(C.parseTimestamp('1h'), 3600);
  assert.equal(C.parseTimestamp('1:30'), 90);
  assert.equal(C.parseTimestamp('1:02:03'), 3723);
  assert.equal(C.parseTimestamp(''), null);
  assert.equal(C.parseTimestamp(null), null);
  assert.equal(C.parseTimestamp('abc'), null);
  assert.equal(C.parseTimestamp('h'), null);
});

test('withTimestamp adds t=, replaces an existing t= and keeps playlists', () => {
  assert.equal(C.withTimestamp(`https://www.youtube.com/watch?v=${ID}`, 754.8), `https://www.youtube.com/watch?v=${ID}&t=754s`);
  assert.equal(
    C.withTimestamp(`https://www.youtube.com/watch?v=${ID}&t=1m&list=PL1&index=4`, 300),
    `https://www.youtube.com/watch?v=${ID}&t=300s&list=PL1&index=4`,
  );
  assert.equal(C.withTimestamp(`https://youtu.be/${ID}?t=12`, 99), `https://youtu.be/${ID}?t=99s`);
});

test('withTimestamp ignores positions under 10 s, Shorts and non-YouTube URLs', () => {
  const u = `https://www.youtube.com/watch?v=${ID}&t=120s`;
  assert.equal(C.withTimestamp(u, 9.9), u);
  assert.equal(C.withTimestamp(u, NaN), u);
  assert.equal(C.withTimestamp(`https://www.youtube.com/shorts/${ID}`, 30), `https://www.youtube.com/shorts/${ID}`);
  assert.equal(C.withTimestamp('https://vimeo.com/123', 300), 'https://vimeo.com/123');
});

test('wakeUrl respects the youtubeSavePosition setting', () => {
  const info = { url: `https://www.youtube.com/watch?v=${ID}`, position: 300 };
  const on = C.normalizeSettings({});
  const off = C.normalizeSettings({ youtubeSavePosition: false });
  assert.equal(C.wakeUrl(info, on), `https://www.youtube.com/watch?v=${ID}&t=300s`);
  assert.equal(C.wakeUrl(info, off), info.url);
  assert.equal(C.wakeUrl({ url: 'javascript:alert(1)' }, on), null);
  assert.equal(C.wakeUrl(null, on), null);
});

test('thumbnails, titles and durations', () => {
  assert.deepEqual(C.thumbnailUrls(ID), [
    `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
  ]);
  assert.equal(C.cleanTitle('(3) Song - YouTube'), 'Song - YouTube');
  assert.equal(C.cleanTitle('(99+) Song - YouTube'), 'Song - YouTube');
  assert.equal(C.displayTitle('(3) Song - YouTube', `https://youtu.be/${ID}`), 'Song');
  assert.equal(C.displayTitle('Docs - YouTube', 'https://example.com/'), 'Docs - YouTube');
  assert.equal(C.formatDuration(5), '0:05');
  assert.equal(C.formatDuration(754), '12:34');
  assert.equal(C.formatDuration(3723), '1:02:03');
});

test('resolveYouTube trusts the watch page when URL and title disagree', () => {
  const A = 'AAAAAAAAAAA';
  const B = 'BBBBBBBBBBB';
  // Autoplay moved the player to B; document.title still names A.
  let r = C.resolveYouTube(`https://www.youtube.com/watch?v=${B}&list=PL1&index=4`, '(1) Video A - YouTube', { videoId: B, title: 'Video B' });
  assert.equal(r.url, `https://www.youtube.com/watch?v=${B}&list=PL1&index=4`);
  assert.equal(r.title, 'Video B - YouTube');
  // URL lags behind the player: rebuild it for the player's video, keep the playlist, drop t=/index=.
  r = C.resolveYouTube(`https://www.youtube.com/watch?v=${A}&list=PL1&index=3&t=50s`, 'Video A - YouTube', { videoId: B, title: 'Video B' });
  assert.equal(r.url, `https://www.youtube.com/watch?v=${B}&list=PL1`);
  assert.equal(r.title, 'Video B - YouTube');
  // youtu.be links become watch URLs when the video changed.
  r = C.resolveYouTube(`https://youtu.be/${A}`, 'Video A - YouTube', { videoId: B, title: '' });
  assert.equal(r.url, `https://www.youtube.com/watch?v=${B}`);
});

test('resolveYouTube leaves consistent or non-YouTube tabs alone', () => {
  const A = 'AAAAAAAAAAA';
  const u = `https://www.youtube.com/watch?v=${A}&t=5s`;
  assert.deepEqual(C.resolveYouTube(u, '(3) Video A - YouTube', { videoId: A, title: 'Video A' }), { url: u, title: 'Video A - YouTube' });
  assert.deepEqual(C.resolveYouTube(u, 'Video A - YouTube', { videoId: '', title: '' }), { url: u, title: 'Video A - YouTube' });
  assert.deepEqual(C.resolveYouTube(u, 'Video A - YouTube', null), { url: u, title: 'Video A - YouTube' });
  assert.deepEqual(C.resolveYouTube('https://example.com/', 'Page', { videoId: A, title: 'X' }), { url: 'https://example.com/', title: 'Page' });
  // Shorts are left as they are.
  const s = `https://www.youtube.com/shorts/${A}`;
  assert.equal(C.resolveYouTube(s, 'Short', { videoId: 'BBBBBBBBBBB', title: '' }).url, s);
});

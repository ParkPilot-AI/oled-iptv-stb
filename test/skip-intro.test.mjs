import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTheIntroDb, parseIntroDb, fitSegments, mergeSegments, introFromSkip, activeSegment } from '../electron/segmentsmatch.js';
import { activeSegment as uiActive, upNextShown, SLEEP_CHOICES } from '../src/lib/upnext.js';

test('TheIntroDB: ms arrays, null start = beginning', () => {
  const j = {
    tmdb_id: 1,
    type: 'tv',
    intro: [{ start_ms: 62000, end_ms: 120500 }],
    recap: [{ start_ms: null, end_ms: 45000 }],
    credits: [{ start_ms: 2700000, end_ms: null }],
  };
  assert.deepEqual(parseTheIntroDb(j), { intro: { start: 62, end: 120.5 }, recap: { start: 0, end: 45 }, credits: { start: 2700, end: null } });
  assert.equal(parseTheIntroDb({ tmdb_id: 1 }), null);
  assert.equal(parseTheIntroDb(null), null);
});

test('IntroDB: seconds, null segments and no_* flags', () => {
  const j = { intro: { start_sec: 2.5, end_sec: 58 }, recap: null, outro: { start_sec: 3100, end_sec: 3180 }, no_recap: true };
  assert.deepEqual(parseIntroDb(j), { intro: { start: 2.5, end: 58 }, recap: null, credits: { start: 3100, end: 3180 } });
  assert.equal(parseIntroDb({ intro: { start_sec: 1, end_sec: 50 }, no_intro: true }), null);
  assert.deepEqual(parseIntroDb({ intro: { start_ms: 1000, end_ms: 51000 } }).intro, { start: 1, end: 51 });
});

test("fitSegments: drops timings that don't fit the episode", () => {
  const dur = 3300;
  const ok = fitSegments({ intro: { start: 60, end: 120 }, credits: { start: 3200, end: null } }, dur);
  assert.deepEqual(ok, { intro: { start: 60, end: 120 }, recap: null, credits: { start: 3200, end: 3300 } });
  // Intro too long, or too late in the episode.
  assert.equal(fitSegments({ intro: { start: 0, end: 400 } }, dur), null);
  assert.equal(fitSegments({ intro: { start: 1500, end: 1560 } }, dur), null);
  assert.equal(fitSegments({ intro: { start: 10, end: 12 } }, dur), null);
  // Credits not near the end, or past it.
  assert.equal(fitSegments({ credits: { start: 1000 } }, dur), null);
  assert.equal(fitSegments({ credits: { start: 3295 } }, dur), null);
  // Unknown length: intro judged on its own, credits dropped.
  assert.deepEqual(fitSegments({ intro: { start: 5, end: 65 }, credits: { start: 3000 } }, 0), { intro: { start: 5, end: 65 }, recap: null, credits: null });
});

test('mergeSegments: first source wins per type, others fill gaps', () => {
  const m = mergeSegments(
    { intro: { start: 1, end: 60 }, source: 'TheIntroDB' },
    { intro: { start: 2, end: 61 }, credits: { start: 3000, end: 3100 }, source: 'IntroDB' },
    null
  );
  assert.deepEqual(m, { intro: { start: 1, end: 60 }, recap: null, credits: { start: 3000, end: 3100 }, source: 'TheIntroDB' });
  assert.equal(mergeSegments(null, undefined), null);
});

test('introFromSkip: only early forward jumps of intro length', () => {
  assert.deepEqual(introFromSkip(42.4, 60, 3000), { start: 42, end: 102 });
  assert.equal(introFromSkip(42, 10, 3000), null); // a nudge
  assert.equal(introFromSkip(42, 600, 3000), null); // skipping ahead
  assert.equal(introFromSkip(900, 60, 3000), null); // too late for an intro
  assert.equal(introFromSkip(100, 60, 300), null); // past 40 % of a short episode
});

test('activeSegment: offered from the start until 3 s before the end (UI and player agree)', () => {
  const seg = { recap: { start: 0, end: 40 }, intro: { start: 41, end: 100 } };
  for (const f of [activeSegment, uiActive]) {
    assert.equal(f(seg, 5), 'recap');
    assert.equal(f(seg, 38), null);
    assert.equal(f(seg, 50), 'intro');
    assert.equal(f(seg, 97.5), null);
    assert.equal(f(null, 50), null);
  }
});

test('upNextShown: from the credits when known, else the last 30 s', () => {
  const base = { kind: 'episode', next: { id: 2 }, item: { kind: 'episode', id: 1 }, dur: 3000 };
  assert.equal(upNextShown({ ...base, pos: 2900, segments: { credits: { start: 2880 } } }), true);
  assert.equal(upNextShown({ ...base, pos: 2870, segments: { credits: { start: 2880 } } }), false);
  assert.equal(upNextShown({ ...base, pos: 2975 }), true);
  assert.equal(upNextShown({ ...base, pos: 2900 }), false);
  // Credits "starting" 20 minutes before the end: not trusted.
  assert.equal(upNextShown({ ...base, pos: 1900, segments: { credits: { start: 1800 } } }), false);
});

test('sleep timer choices', () => {
  assert.equal(SLEEP_CHOICES[0].minutes, 0);
  assert.ok(SLEEP_CHOICES.some((c) => c.minutes === 'end'));
});

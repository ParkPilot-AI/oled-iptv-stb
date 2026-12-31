import test from 'node:test';
import assert from 'node:assert/strict';
import { catchupStart, serverOffset, streamUrl, normLive } from '../electron/xtream.js';
import { createEpgCollector } from '../electron/xmltv.js';

test('catch-up start is written in the server’s own time', () => {
  const ms = Date.UTC(2026, 6, 1, 19, 30); // 19:30 UTC in summer
  assert.equal(catchupStart(ms, { tz: 'Europe/London' }), '2026-07-01:20-30');
  assert.equal(catchupStart(ms, { tz: 'UTC' }), '2026-07-01:19-30');
  assert.equal(catchupStart(ms, { tz: 'America/New_York' }), '2026-07-01:15-30');
  // No zone: the server clock offset, else UTC.
  assert.equal(catchupStart(ms, { offsetMs: 2 * 3600e3 }), '2026-07-01:21-30');
  assert.equal(catchupStart(ms, { tz: 'Not/AZone' }), '2026-07-01:19-30');
  assert.equal(catchupStart(Date.UTC(2026, 0, 5, 3, 5)), '2026-01-05:03-05');
});

test('server clock offset from time_now, to the quarter hour', () => {
  const now = Date.UTC(2026, 11, 31, 9, 50, 12);
  assert.equal(serverOffset('2026-12-31 10:50:40', now), 3600e3);
  assert.equal(serverOffset('2026-12-31 09:51:02', now), 0);
  assert.equal(serverOffset('', now), 0);
});

test('catch-up stream address and archive fields', () => {
  const creds = { server: 'http://p.tv:8080/', username: 'u s', password: 'p' };
  assert.equal(
    streamUrl(creds, { kind: 'catchup', id: 42, minutes: 65, startStr: '2026-12-31:20-00' }),
    'http://p.tv:8080/timeshift/u%20s/p/65/2026-12-31:20-00/42.ts'
  );
  const [a, b] = normLive([
    { stream_id: 1, name: 'A', tv_archive: 1, tv_archive_duration: '5' },
    { stream_id: 2, name: 'B', tv_archive: 0 },
  ]);
  assert.equal(a.archive, true);
  assert.equal(a.archiveDays, 5);
  assert.equal(b.archive, false);
  assert.equal(b.archiveDays, undefined);
});

test('the guide keeps the last day only for catch-up channels', () => {
  const now = Date.UTC(2026, 11, 31, 12);
  const H = 3600e3;
  const c = createEpgCollector({ from: now - 3 * H, to: now + 36 * H, wanted: null, archiveFrom: now - 24 * H, archive: new Set(['rec.uk']) });
  const prog = (channel, start, title) => c.onProgramme({ channel, start, stop: start + H, title, desc: '' });
  prog('rec.uk', now - 10 * H, 'Old on rec');
  prog('rec.uk', now - 30 * H, 'Too old');
  prog('plain.uk', now - 10 * H, 'Old on plain');
  prog('plain.uk', now - H, 'Recent on plain');
  const { index } = c.finish();
  assert.deepEqual(
    index['rec.uk'].map((p) => p[2]),
    ['Old on rec']
  );
  assert.deepEqual(
    index['plain.uk'].map((p) => p[2]),
    ['Recent on plain']
  );
});

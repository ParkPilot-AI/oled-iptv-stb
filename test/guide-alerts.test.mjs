import test from 'node:test';
import assert from 'node:assert/strict';
import { reminderKey, isSportListing, parseTeams, teamMatches, dueReminders, pruneReminders, channelForReminder } from '../src/lib/remindmatch.js';
import { watchedSeries, updatedSince, episodesAfter } from '../src/lib/newepisodes.js';

test('reminder keys, sport listings and teams', () => {
  assert.equal(reminderKey({ epgId: 'BBCOne.uk', start: 5 }), reminderKey({ epgId: 'bbcone.uk', start: 5 }));
  assert.equal(isSportListing('Arsenal v Chelsea'), true);
  assert.equal(isSportListing('Live Premier League'), true);
  assert.equal(isSportListing('Made in Chelsea'), false);
  assert.deepEqual(parseTeams('Arsenal, England rugby; x\nLiverpool'), ['arsenal', 'england rugby', 'liverpool']);
  const progs = [
    { title: 'Arsenal v Chelsea', start: 1 },
    { title: 'Made in Chelsea', start: 2 },
    { title: 'Six Nations', desc: 'England rugby take on France. Live.', start: 3 },
    { title: 'News', start: 4 },
  ];
  assert.deepEqual(
    teamMatches(progs, ['chelsea', 'england rugby']).map((p) => p.start),
    [1, 3]
  );
  assert.deepEqual(teamMatches(progs, []), []);
});

test('due and finished reminders', () => {
  const now = 1_000_000;
  const list = [
    { title: 'soon', start: now + 60e3, stop: now + 3600e3 },
    { title: 'later', start: now + 3600e3, stop: now + 7200e3 },
    { title: 'started', start: now - 60e3, stop: now + 60e3 },
    { title: 'shown', start: now + 30e3, stop: now + 3600e3, shown: true },
    { title: 'over', start: now - 7200e3, stop: now - 60e3 },
  ];
  assert.deepEqual(
    dueReminders(list, now).map((r) => r.title),
    ['soon', 'started']
  );
  assert.equal(pruneReminders(list, now).length, 4);
});

test('channelForReminder: by guide id, preferring the remembered channel', () => {
  const ch = [
    { id: 1, epg: 'bbcone.uk' },
    { id: 2, epg: 'BBCOne.uk' },
    { id: 3, epg: 'itv.uk' },
  ];
  assert.equal(channelForReminder({ epgId: 'bbcone.uk', channelId: 2 }, ch).id, 2);
  assert.equal(channelForReminder({ epgId: 'BBCONE.UK' }, ch).id, 1);
  assert.equal(channelForReminder({ epgId: 'gone', channelId: 3 }, ch).id, 3);
  assert.equal(channelForReminder({ epgId: 'gone' }, ch), null);
});

test('new episodes: watched series, provider updates, episodes after the last one', () => {
  const progress = {
    a: { watched: true, updatedAt: 1000e3, item: { kind: 'episode', seriesId: 7, season: 1, episode: 3 } },
    b: { watched: false, pos: 500, updatedAt: 1200e3, item: { kind: 'episode', seriesId: 7, season: 1, episode: 4 } },
    c: { watched: false, pos: 10, updatedAt: 1300e3, item: { kind: 'episode', seriesId: 8, season: 1, episode: 1 } }, // barely started
  };
  const w = watchedSeries(progress);
  assert.equal(w.length, 1);
  assert.equal(w[0].last.episode, 4);
  assert.equal(w[0].at, 1200e3);
  const series = [
    { id: 7, added: 1300 }, // updated after
    { id: 9, added: 9999 },
  ];
  assert.equal(updatedSince(w, series).length, 1);
  assert.equal(updatedSince(w, [{ id: 7, added: 1100 }]).length, 0); // before you watched
  const info = {
    seasons: [
      {
        episodes: [
          { season: 1, episode: 4 },
          { season: 1, episode: 5 },
        ],
      },
      { episodes: [{ season: 2, episode: 1 }] },
    ],
  };
  assert.deepEqual(
    episodesAfter(info, { season: 1, episode: 4 }).map((e) => `${e.season}x${e.episode}`),
    ['1x5', '2x1']
  );
  assert.deepEqual(episodesAfter(info, { season: 2, episode: 1 }), []);
});

test('every document the menus read or write is allowed by the store', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const store = fs.readFileSync(path.join(root, 'electron/store.js'), 'utf8');
  const allowed = new Set([...store.match(/const DOCS = new Set\(\[([^\]]*)\]\)/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const walk = (d) =>
    fs
      .readdirSync(path.join(root, d), { withFileTypes: true })
      .flatMap((f) =>
        f.isDirectory()
          ? f.name === 'android'
            ? []
            : walk(path.join(d, f.name))
          : /\.jsx?$/.test(f.name) && !/mockApi/.test(f.name)
            ? [fs.readFileSync(path.join(root, d, f.name), 'utf8')]
            : []
      );
  const used = new Set(walk('src').flatMap((src) => [...src.matchAll(/'doc:(?:get|set)',\s*\{[^}]*?name:\s*'([a-z-]+)'/g)].map((m) => m[1])));
  assert.ok(used.has('reminders') && used.has('progress'));
  assert.deepEqual(
    [...used].filter((d) => !allowed.has(d)),
    []
  );
});

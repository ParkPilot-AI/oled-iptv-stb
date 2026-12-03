import test from 'node:test';
import assert from 'node:assert/strict';
import { homeLayout, moviesLayout, tvLayout, newEpisodeShows, newAndNoteworthy, pickMood, topTen, episodeLabel, MOODS } from '../src/lib/layout.js';

const NOW = Date.parse('2026-11-29T10:00:00Z');
const S = 1000;
const mv = (id, extra = {}) => ({ kind: 'movie', id, name: `Film ${id}`, ...extra });
const tv = (id, extra = {}) => ({ kind: 'series', id, name: `Show ${id}`, ...extra });
const ep = (seriesId, id, extra = {}) => ({
  kind: 'episode',
  id,
  seriesId,
  seriesName: `Show ${seriesId}`,
  season: 2,
  episode: 4,
  name: 'The Aftermath',
  ...extra,
});

test('new episodes of a show you watch lead the Home spotlight, then new blockbusters', () => {
  const catalog = {
    series: { items: [tv(1, { added: (NOW - 1 * 864e5) / S }), tv(2, { added: (NOW - 30 * 864e5) / S })] },
    vod: { recent: [mv(50, { added: (NOW - 2 * 864e5) / S })] },
  };
  const progress = {
    'episode:11': { item: ep(1, 11), pos: 900, watched: true, updatedAt: NOW - 5 * 864e5 },
    'episode:21': { item: ep(2, 21), pos: 900, watched: true, updatedAt: NOW - 5 * 864e5 }, // show 2 not updated since
  };
  assert.deepEqual(
    newEpisodeShows(progress, catalog.series.items).map((s) => [s.id, s.badge]),
    [[1, 'New episodes']]
  );
  const m = { trending: [mv(60), mv(50, { added: (NOW - 2 * 864e5) / S })], trending_day: [mv(70), mv(71)], popular: [mv(80)], top_rated: [mv(90)] };
  const t = { trending: [tv(3)], trending_day: [tv(4)], popular: [tv(5)], top_rated: [tv(6)] };
  const cw = [{ item: ep(9, 99), pos: 600, dur: 2400, updatedAt: NOW }];
  const { slides, rows } = homeLayout({
    catalog,
    progress: { ...progress, 'episode:99': cw[0] },
    cw,
    m,
    t,
    byw: [{ source: { name: 'Dune' }, items: [mv(100)] }],
    now: NOW,
  });
  assert.deepEqual(
    slides.map((x) => `${x.kind}:${x.id}`),
    ['series:1', 'movie:50', 'series:3', 'movie:60']
  ); // new film first among trending
  assert.deepEqual(
    rows.map((r) => r.title),
    ['Continue Watching', 'Top 10 Today', 'Because You Watched Dune', 'New & Noteworthy']
  );
  assert.equal(rows[1].type, 'top10');
  assert.equal(rows[0].type, 'cw');
});

test('cold start: Most Popular and Staff Picks replace Continue Watching and Because You Watched', () => {
  const m = { trending: [mv(1)], popular: [mv(2)], top_rated: [mv(3)] };
  const { rows } = homeLayout({ catalog: { vod: {}, series: { items: [] } }, progress: {}, cw: [], m, t: {}, liveNow: [{ kind: 'live', id: 7 }], now: NOW });
  assert.deepEqual(
    rows.map((r) => r.title),
    ['Most Popular', 'Top 10 Today', 'Staff Picks', 'On Live Now']
  );
});

test('spotlight titles never repeat in rows 1–2; Top 10 is numbered films and shows, max 10', () => {
  const m = { trending: [mv(1)], trending_day: [mv(1), mv(2)], popular: [mv(1), mv(3)] };
  const t = { trending: [tv(5)], trending_day: [tv(5), tv(6)] };
  const { slides, rows } = homeLayout({ catalog: { vod: {}, series: { items: [] } }, progress: {}, m, t, now: NOW });
  const spot = new Set(slides.map((x) => `${x.kind}:${x.id}`));
  for (const r of rows.slice(0, 2)) for (const it of r.items) assert.ok(!spot.has(`${it.kind}:${it.id}`), `${r.title} repeats ${it.kind}:${it.id}`);
  assert.deepEqual(
    rows[1].items.map((x) => x.id),
    [2, 6]
  );
  const many = Array.from({ length: 20 }, (_, i) => mv(i + 100));
  assert.equal(topTen(many, []).length, 10);
});

test('New & Noteworthy: only the last 14 days, newest first', () => {
  const catalog = {
    vod: { recent: [mv(1, { added: (NOW - 3 * 864e5) / S }), mv(2, { added: (NOW - 20 * 864e5) / S })] },
    series: { recent: [tv(3, { added: (NOW - 1 * 864e5) / S })] },
  };
  assert.deepEqual(
    newAndNoteworthy(catalog, NOW).map((x) => x.id),
    [3, 1]
  );
});

test('Movies: Continue Watching Movies swaps in for Trending; mood shelf follows taste', () => {
  const lists = { trending: [mv(1), mv(2)], acclaimed: [mv(3)], gems: [mv(4)], 'genre:53': [mv(5)] };
  const mood = pickMood([{ tmdb: { genres: [53, 18] } }, { tmdb: { genres: [53] } }], NOW);
  assert.ok([53, 18].includes(mood.genre));
  const a = moviesLayout({ lists, cw: [], mood: MOODS[0], now: NOW });
  assert.deepEqual(
    a.rows.map((r) => r.title),
    ['Trending Movies', 'Critically Acclaimed', 'Edge-of-Your-Seat Thrillers', 'Hidden Gems']
  );
  const b = moviesLayout({ lists, cw: [{ item: mv(9), pos: 600, dur: 6000 }], mood: MOODS[0], now: NOW });
  assert.equal(b.rows[0].title, 'Continue Watching Movies');
  assert.ok(pickMood([], NOW)); // no taste yet: a rotating shelf
});

test('TV Shows: rows per the layout; Continue Watching shows the episode label', () => {
  const lists = { trending: [tv(1)], binge: [tv(2)], popular: [tv(3)], miniseries: [tv(4)], top_rated: [tv(5)] };
  const cw = [{ item: ep(8, 80), pos: 600, dur: 2400, updatedAt: NOW }];
  const { rows } = tvLayout({ lists, cw, progress: { 'episode:80': cw[0] } });
  assert.deepEqual(
    rows.map((r) => r.title),
    ['Continue Watching', 'Binge-Worthy Seasons', 'Popular TV Shows Right Now', 'Limited Series & Mini-Series']
  );
  assert.equal(rows[0].episodeLabels, true);
  assert.equal(episodeLabel(ep(8, 80)), 'S2:E4 “The Aftermath”');
  assert.equal(episodeLabel(ep(8, 80, { name: 'Episode 4' })), 'S2:E4');
  assert.equal(tvLayout({ lists, cw: [], progress: {} }).rows[0].title, 'Staff Picks');
});

test('4K rows: titles or categories marked 4K/UHD, newest first; Home mixes films and shows', async () => {
  const { fourK, homeLayout, moviesLayout } = await import('../src/lib/layout.js');
  const vod = {
    categories: [{ id: 'u', name: 'MOVIES | 4K UHD' }, { id: 'm', name: 'Movies' }],
    items: [
      { kind: 'movie', id: 1, name: 'Dune 4K', cat: 'm', added: 10 },
      { kind: 'movie', id: 2, name: 'Heat', cat: 'u', added: 30 },
      { kind: 'movie', id: 3, name: 'Alien FHD', cat: 'm', added: 50 },
      { kind: 'movie', id: 4, name: 'Arrival (2016) [2160p HDR]', cat: 'm', added: 20 },
    ],
  };
  const series = { categories: [], items: [{ kind: 'series', id: 9, name: 'Shogun UHD', cat: 'x', added: 5 }] };
  assert.deepEqual(fourK(vod).map((x) => x.id), [2, 4, 1]);
  assert.deepEqual(fourK(null), []);
  const home = homeLayout({ catalog: { vod, series }, progress: {} });
  const uhd = home.rows.find((r) => r.key === 'uhd');
  assert.equal(uhd.title, '4K Ultra HD');
  assert.deepEqual(uhd.items.map((x) => `${x.kind}:${x.id}`), ['movie:2', 'series:9', 'movie:4', 'movie:1']);
  assert.ok(moviesLayout({ uhd: fourK(vod) }).rows.some((r) => r.key === 'uhd' && r.items.length === 3));
  assert.ok(!moviesLayout({}).rows.some((r) => r.key === 'uhd'));
});

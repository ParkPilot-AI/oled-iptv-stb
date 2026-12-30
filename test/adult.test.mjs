import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAdult, filterFavs, filterProgress, isAdultItem, adultTitleCount } from '../src/lib/adult.js';
import { hashPin, publicSettings, showAdultPatch, pinPatch, checkPin } from '../electron/adult.js';
import { normVod, normCategories } from '../electron/xtream.js';
import { fillAdultCategories } from '../electron/adultfetch.js';

const raw = {
  live: {
    categories: [{ id: '1', name: 'UK | Entertainment' }, { id: '2', name: 'Adult 18+' }],
    items: [
      { kind: 'live', id: 1, name: 'UK: BBC One', cat: '1', genre: 'entertainment' },
      { kind: 'live', id: 2, name: 'Night Channel', cat: '1', genre: 'adult' },
      { kind: 'live', id: 3, name: 'Something', cat: '2', genre: 'entertainment' },
    ],
  },
  vod: { categories: [{ id: '10', name: 'Action' }, { id: '11', name: 'XXX Movies' }], items: [{ kind: 'movie', id: 5, cat: '10' }, { kind: 'movie', id: 6, cat: '11' }] },
  series: { categories: [], items: [] },
};

test('hidden: adult channels, adult categories and adult VOD are removed everywhere', () => {
  const { raw: r, hidden } = filterAdult(raw, false);
  assert.deepEqual(r.live.items.map((i) => i.id), [1]);
  assert.deepEqual(r.live.categories.map((c) => c.id), ['1']);
  assert.deepEqual(r.vod.items.map((i) => i.id), [5]);
  assert.deepEqual([...hidden].sort(), [2, 3]);
  const favs = filterFavs({ live: [{ id: 1 }, { id: 2 }, { id: 9, genre: 'adult' }], movie: [], series: [] }, hidden, false);
  assert.deepEqual(favs.live.map((c) => c.id), [1]);
});

test('shown: adult channels stay in Live TV; adult films get their own section', () => {
  const { raw: r, hidden, adult, ids } = filterAdult(raw, true);
  assert.equal(r.live, raw.live);
  assert.equal(hidden.size, 0);
  // Never in Movies (or Home / Search, which use the same catalogue).
  assert.deepEqual(r.vod.items.map((i) => i.id), [5]);
  assert.deepEqual(r.vod.categories.map((c) => c.id), ['10']);
  assert.deepEqual(adult.vod.items.map((i) => i.id), [6]);
  assert.deepEqual(adult.vod.categories.map((c) => c.id), ['11']);
  assert.ok(adult.vod.items[0].adult);
  assert.deepEqual([...ids.movie], [6]);
  assert.equal(filterAdult(raw, false).adult, null);
});

test('adult titles: provider flag, wider category names, not film titles', () => {
  const r = {
    live: { categories: [], items: [] },
    vod: {
      categories: [
        { id: '1', name: 'Drama' },
        { id: '2', name: 'EROTICA' },
        { id: '3', name: 'VOD | ADULTOS' },
        { id: '4', name: 'Hidden', adult: true },
      ],
      items: [
        { kind: 'movie', id: 1, cat: '1', name: 'Sex Education' },
        { kind: 'movie', id: 2, cat: '2' },
        { kind: 'movie', id: 3, cat: '3' },
        { kind: 'movie', id: 4, cat: '4' },
        { kind: 'movie', id: 5, cat: '1', adult: true },
      ],
    },
    series: { categories: [], items: [] },
  };
  assert.deepEqual(filterAdult(r, false).raw.vod.items.map((i) => i.id), [1]);
  assert.deepEqual(adultTitleCount(r), { channels: 0, movies: 4, series: 0 });
  // is_adult from the panel is kept.
  assert.deepEqual(normCategories([{ category_id: 7, category_name: 'X', is_adult: '1' }]), [{ id: '7', name: 'X', adult: true }]);
  assert.equal(normVod([{ stream_id: 1, name: 'a', is_adult: 1 }])[0].adult, true);
  assert.equal(normVod([{ stream_id: 1, name: 'a', is_adult: '0' }])[0].adult, undefined);
});

test('adult films and episodes are kept out of Continue Watching and Favourites', () => {
  const { ids, hidden } = filterAdult({ ...raw, series: { categories: [{ id: '20', name: 'XXX Series' }], items: [{ kind: 'series', id: 30, cat: '20' }] } }, true);
  const progress = {
    'movie:5': { item: { kind: 'movie', id: 5 } },
    'movie:6': { item: { kind: 'movie', id: 6 } },
    'episode:99': { item: { kind: 'episode', id: 99, seriesId: 30 } },
  };
  assert.deepEqual(Object.keys(filterProgress(progress, ids)), ['movie:5']);
  assert.ok(isAdultItem({ kind: 'episode', seriesId: 30 }, ids));
  const favs = filterFavs({ live: [], movie: [{ id: 5 }, { id: 6 }], series: [{ id: 30 }] }, hidden, true, ids);
  assert.deepEqual(favs.movie.map((m) => m.id), [5]);
  assert.deepEqual(favs.series, []);
});

test('adult categories missing from the full list are fetched one by one', async () => {
  const sec = {
    categories: [
      { id: '1', name: 'Action' },
      { id: '2', name: 'XXX' },
      { id: '3', name: 'Private', adult: true },
    ],
    items: [{ kind: 'movie', id: 1, cat: '1' }],
  };
  const asked = [];
  const fetcher = async (url) => {
    const c = new URL(url).searchParams.get('category_id');
    asked.push(c);
    return c === '2' ? [{ stream_id: 7, name: 'A' }, { stream_id: 1, name: 'dup' }] : [{ stream_id: 8, name: 'B', category_id: '3' }];
  };
  const n = await fillAdultCategories({ server: 'http://p.tv', username: 'u', password: 'p' }, sec, 'get_vod_streams', normVod, fetcher);
  assert.equal(n, 2);
  assert.deepEqual(asked.sort(), ['2', '3']);
  assert.deepEqual(sec.items.map((i) => [i.id, i.cat]), [[1, '1'], [7, '2'], [8, '3']]);
});

test('PIN: hashed, required to show, required to change', () => {
  const s = { showAdult: false, adultPinHash: hashPin('1234') };
  assert.deepEqual(publicSettings(s), { showAdult: false, adultPinSet: true });
  assert.throws(() => showAdultPatch(s, { show: true, pin: '0000' }), /Wrong PIN/);
  assert.deepEqual(showAdultPatch(s, { show: true, pin: '1234' }), { showAdult: true });
  assert.deepEqual(showAdultPatch(s, { show: false }), { showAdult: false });
  assert.throws(() => pinPatch(s, { pin: '5678', current: '1111' }), /Wrong PIN/);
  assert.equal(checkPin(s, '1234'), true);
  assert.equal(checkPin(s, '0000'), false);
  assert.equal(checkPin({}, ''), true);
  assert.deepEqual(pinPatch(s, { pin: '', current: '1234' }), { adultPinHash: '' });
  assert.throws(() => pinPatch({}, { pin: '12a4' }), /4 digits/);
  assert.equal(pinPatch({}, { pin: '4321' }).adultPinHash, hashPin('4321'));
  assert.notEqual(hashPin('4321'), '4321');
});

test('adult names: real adult categories match, Adult Swim / Young Adult do not', async () => {
  const { ADULT_RE } = await import('../electron/artmatch.js');
  for (const n of ['XXX Movies', 'Adult 18+', 'FOR ADULTS', '18+ Channels', 'VOD | +18', 'UK: Playboy TV', '🔞 Night']) assert.ok(ADULT_RE.test(n), n);
  for (const n of ['NETFLIX ADULT-SWIM', 'DISNEY+ ADULT SWIM', 'HBO MAX (ADULT SWIM)', 'Young Adult Books', 'U18 Football', 'Movies 2018+']) assert.ok(!ADULT_RE.test(n), n);
});

test('adultCount: what Shown reveals (0 when the provider lists none)', async () => {
  const { adultCount } = await import('../src/lib/adult.js');
  assert.equal(adultCount(raw), 3);
  assert.equal(adultCount({ ...raw, live: { categories: [], items: [] }, vod: { categories: [], items: [] } }), 0);
  assert.equal(adultCount(null), 0);
});

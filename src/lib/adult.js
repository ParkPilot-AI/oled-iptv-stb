// Adult content, applied once when the catalogue is indexed (store.js).
// Live: channels classified 'adult' (electron/artmatch.js) or in an adult category;
//   shown in Live TV when adult content is on, hidden otherwise.
// Films / series: titles the provider marks adult (is_adult) or in a category whose
//   name looks adult ("XXX", "Adult 18+", "Erotic"…). They never appear in Movies,
//   TV Shows, Home or Search: when adult content is on they get their own Adult
//   section, otherwise they're hidden.
import { ADULT_RE, ADULT_CAT_RE } from '../../electron/artmatch.js';

const adultCat = (c) => !!c?.adult || ADULT_CAT_RE.test(c?.name || '');

/** Split one section: { clean, adult } (each { categories, items }). */
function split(sec, isLive) {
  const badCats = new Set((sec.categories || []).filter(adultCat).map((c) => c.id));
  const clean = [];
  const adult = [];
  for (const it of sec.items || []) (badCats.has(it.cat) || it.adult || (isLive && it.genre === 'adult') ? adult : clean).push(it);
  const cats = sec.categories || [];
  return {
    clean: { ...sec, categories: cats.filter((c) => !badCats.has(c.id)), items: clean },
    adult: { categories: cats.filter((c) => badCats.has(c.id)), items: adult.map((it) => (it.adult ? it : { ...it, adult: true })) },
  };
}

/**
 * {
 *   raw: catalogue for Movies / TV Shows / Home / Search (never adult films or series;
 *        adult channels only when shown),
 *   hidden: Set of hidden live ids,
 *   adult: { vod, series } for the Adult section when shown, else null,
 *   ids: { movie: Set, series: Set } — adult film and series ids (for keeping them out
 *        of Continue Watching and Favourites)
 * }
 */
export function filterAdult(raw, show) {
  const hidden = new Set();
  const ids = { movie: new Set(), series: new Set() };
  if (!raw) return { raw, hidden, adult: null, ids };
  const live = split(raw.live, true);
  const vod = split(raw.vod);
  const series = split(raw.series);
  for (const it of vod.adult.items) ids.movie.add(it.id);
  for (const it of series.adult.items) ids.series.add(it.id);
  if (!show) for (const it of live.adult.items) hidden.add(it.id);
  return {
    raw: { ...raw, live: show ? raw.live : live.clean, vod: vod.clean, series: series.clean },
    hidden,
    adult: show ? { vod: vod.adult, series: series.adult } : null,
    ids,
  };
}

/** Is this saved item (progress / favourite) adult? Episodes go by their series. */
export function isAdultItem(item, ids) {
  if (!item || !ids) return false;
  if (item.adult) return true;
  if (item.kind === 'movie') return ids.movie.has(item.id);
  if (item.kind === 'series') return ids.series.has(item.id);
  if (item.kind === 'episode') return ids.series.has(item.seriesId);
  return false;
}

/** Favourites as shown: hidden adult channels left out; adult films and series always (they're in Adult). */
export function filterFavs(favs, hidden, show, ids) {
  if (!favs) return favs;
  const out = { ...favs };
  if (!show) out.live = (favs.live || []).filter((c) => !hidden.has(c.id) && c.genre !== 'adult');
  out.movie = (favs.movie || []).filter((it) => !isAdultItem({ ...it, kind: 'movie' }, ids));
  out.series = (favs.series || []).filter((it) => !isAdultItem({ ...it, kind: 'series' }, ids));
  return out;
}

/** Watch progress as Home / Continue Watching see it: no adult films or episodes. */
export function filterProgress(progress, ids) {
  if (!progress || !ids || (!ids.movie.size && !ids.series.size)) return progress || {};
  const out = {};
  for (const [k, p] of Object.entries(progress)) if (!isAdultItem(p?.item, ids)) out[k] = p;
  return out;
}

/** How many channels and titles count as adult (0: the provider lists no adult content). */
export function adultCount(raw) {
  if (!raw) return 0;
  const f = filterAdult(raw, false);
  return f.hidden.size + f.ids.movie.size + f.ids.series.size;
}

/** The adult film / series counts, for Settings and the toast. */
export function adultTitleCount(raw) {
  const f = filterAdult(raw, false);
  return { channels: f.hidden.size, movies: f.ids.movie.size, series: f.ids.series.size };
}

export { ADULT_RE };

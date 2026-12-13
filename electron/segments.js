// Skip Intro / Skip Recap / credits timings for TV episodes.
//
// Sources, in order:
//   1. TheIntroDB (api.theintrodb.org/v4/media) — by the series' TMDB id + season/episode;
//      times in ms, each segment type an array of { start_ms, end_ms } (null start = 0,
//      null end = end of the episode). Public, no key.
//   2. IntroDB (api.introdb.app/segments) — by IMDb id + season/episode; segments
//      { start_sec, end_sec } or null, plus no_intro/no_recap/no_outro flags. Public.
//   3. What this household skipped before: a forward jump early in an episode of the
//      same series/season (learned per series, kept on this device).
// Database timings are checked against the episode's length before they're used: IPTV
// copies are sometimes cut differently, and a wrong button is worse than none. The
// overlay only offers a button (auto-skip is opt-in per series), so an off timing
// never skips on its own.

import path from 'node:path';
import { dataDir, readJson, writeJson, getSettings } from './store.js';
import { tmdb, getArtwork } from './artwork.js';
import { USER_AGENT } from './xtream.js';
import { parseTheIntroDb, parseIntroDb, fitSegments, mergeSegments, introFromSkip } from './segmentsmatch.js';

export { activeSegment } from './segmentsmatch.js';

const THEINTRODB = process.env.THEINTRODB_API || 'https://api.theintrodb.org/v4';
const INTRODB = process.env.INTRODB_API || 'https://api.introdb.app';
const TTL_HIT = 14 * 864e5;
const TTL_MISS = 2 * 864e5;
const TIMEOUT_MS = 8000;

// ---------- stored state: lookups cache, learned skips, auto-skip choices ----------

const file = () => path.join(dataDir(), 'segments.json');
let state = null;
let saveT = null;
async function load() {
  state ??= await readJson(file(), {}).catch(() => ({}));
  state.cache ??= {};
  state.learned ??= {};
  state.auto ??= {};
  return state;
}
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => writeJson(file(), state).catch(() => {}), 1500);
}

const learnKey = (it) => `${it.seriesId}:${it.season}`;

/** Remember an intro the viewer skipped by hand (for this series and season). */
export async function learnSkip(item, fromPos, seconds, dur) {
  if (item?.kind !== 'episode' || item.seriesId == null) return null;
  const intro = introFromSkip(fromPos, seconds, dur);
  if (!intro) return null;
  const s = await load();
  s.learned[learnKey(item)] = { ...intro, at: Date.now() };
  save();
  return intro;
}

export async function autoSkipFor(seriesId) {
  return !!(await load()).auto[seriesId];
}
export async function setAutoSkip(seriesId, on) {
  const s = await load();
  if (on) s.auto[seriesId] = true;
  else delete s.auto[seriesId];
  save();
  return !!on;
}

// ---------- lookups ----------

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: ctrl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** The series' TMDB id: the provider's, else the artwork lookup's (needs a TMDB key). */
async function seriesTmdbId(item) {
  if (item.seriesTmdb) return Number(item.seriesTmdb);
  const art = await getArtwork({ kind: 'series', id: item.seriesId, name: item.seriesName }).catch(() => null);
  return art?.tmdbId ? Number(art.tmdbId) : null;
}

async function imdbIdFor(tmdbId) {
  const key = ((await getSettings()).tmdbKey || '').trim();
  if (!key || !tmdbId) return null;
  const s = await load();
  const ck = `imdb:${tmdbId}`;
  if (s.cache[ck] && Date.now() - s.cache[ck].at < 90 * 864e5) return s.cache[ck].v;
  const d = await tmdb(`/tv/${tmdbId}/external_ids`, {}, key).catch(() => null);
  const v = d?.imdb_id || null;
  s.cache[ck] = { at: Date.now(), v };
  save();
  return v;
}

/**
 * Timings for an episode: { intro, recap, credits, source } in seconds, or null.
 * `dur` is the episode's length as the player sees it (for the sanity check).
 */
export async function getSegments(item, dur) {
  if (item?.kind !== 'episode' || !(item.season >= 0) || !(item.episode >= 0)) return null;
  const s = await load();
  const tmdbId = await seriesTmdbId(item).catch(() => null);
  let found = null;
  if (tmdbId) {
    const ck = `seg:${tmdbId}:${item.season}:${item.episode}`;
    const hit = s.cache[ck];
    if (hit && Date.now() - hit.at < (hit.v ? TTL_HIT : TTL_MISS)) found = hit.v;
    else {
      const a = await getJson(`${THEINTRODB}/media?tmdb_id=${tmdbId}&season=${item.season}&episode=${item.episode}`)
        .then((j) => parseTheIntroDb(j))
        .catch(() => undefined);
      let b = null;
      if (!a?.intro || !a?.credits) {
        const imdb = await imdbIdFor(tmdbId).catch(() => null);
        if (imdb)
          b = await getJson(`${INTRODB}/segments?imdb_id=${imdb}&season=${item.season}&episode=${item.episode}`)
            .then(parseIntroDb)
            .catch(() => undefined);
      }
      found = mergeSegments(a && { ...a, source: 'TheIntroDB' }, b && { ...b, source: 'IntroDB' });
      // Network trouble (undefined) isn't cached as "nothing there".
      if (a !== undefined || b !== undefined) {
        s.cache[ck] = { at: Date.now(), v: found };
        save();
      }
    }
  }
  const fitted = fitSegments(found, dur);
  const learned = s.learned[learnKey(item)];
  const mine = learned ? fitSegments({ intro: learned }, dur) : null;
  return mergeSegments(fitted && { ...fitted, source: found?.source }, mine && { ...mine, source: 'learned' });
}

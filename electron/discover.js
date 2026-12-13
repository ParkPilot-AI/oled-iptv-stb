// TMDB discovery lists (trending, popular, top rated, most liked) and
// "because you watched" recommendations. The renderer matches these against the
// provider's catalogue, so only titles the user can actually play are shown.
import path from 'node:path';
import { dataDir, readJson, writeJson, getSettings } from './store.js';
import { tmdb, getArtwork } from './artwork.js';
import { tvBadge, certification } from './tmdbmeta.js';

const IMG = 'https://image.tmdb.org/t/p';
const LIST_TTL = 12 * 3600e3;
const RECS_TTL = 3 * 864e5;
const PAGES = 5; // 100 titles per list: enough to find plenty the provider carries

const LISTS = {
  trending: (k) => [`/trending/${k}/week`, {}],
  // Today's chart (Home → Top 10 Today). TMDB has no per-country charts.
  trending_day: (k) => [`/trending/${k}/day`, {}],
  popular: (k) => [`/${k}/popular`, {}],
  top_rated: (k) => [`/${k}/top_rated`, {}],
  // TMDB has no "likes": the most-voted titles are the most loved ones.
  most_liked: (k) => [`/discover/${k}`, { sort_by: 'vote_count.desc', 'vote_count.gte': 1000 }],
  // Critically acclaimed: the best-rated titles with a large number of votes.
  acclaimed: (k) => [`/discover/${k}`, { sort_by: 'vote_average.desc', 'vote_count.gte': k === 'tv' ? 800 : 3000 }],
  // Hidden gems: very well rated but not widely seen.
  gems: (k) => [`/discover/${k}`, { sort_by: 'vote_average.desc', 'vote_average.gte': 7.2, 'vote_count.gte': 150, 'vote_count.lte': 2500 }],
  // Binge-worthy: finished (status "Ended"), well-loved series.
  binge: () => ['/discover/tv', { with_status: '3', sort_by: 'vote_count.desc', 'vote_average.gte': 7.5, 'vote_count.gte': 300 }],
  // Limited series & mini-series (TMDB type 2 = Miniseries).
  miniseries: () => ['/discover/tv', { with_type: '2', sort_by: 'popularity.desc', 'vote_count.gte': 50 }],
  // Short and well liked: films of 70–100 minutes (for "it's already 10 pm").
  short: () => [
    '/discover/movie',
    { sort_by: 'popularity.desc', 'with_runtime.gte': 70, 'with_runtime.lte': 100, 'vote_average.gte': 6.5, 'vote_count.gte': 400 },
  ],
};

/** 'genre:<id>[:popular|top|liked]' → TMDB discover query for one genre. */
function genreList(name, kind) {
  const m = /^genre:(\d+)(?::(popular|top|liked))?$/.exec(name);
  if (!m) return null;
  const sort = { popular: 'popularity.desc', top: 'vote_average.desc', liked: 'vote_count.desc' }[m[2] || 'popular'];
  const extra = m[2] === 'top' ? { 'vote_count.gte': 300 } : m[2] === 'liked' ? { 'vote_count.gte': 500 } : { 'vote_count.gte': 50 };
  return { path: `/discover/${kind}`, params: { with_genres: m[1], sort_by: sort, ...extra }, pages: m[2] ? 4 : 3 };
}

const cacheFile = () => path.join(dataDir(), 'discover-cache.json');
let cache = null;
let saveTimer = null;
const inflight = new Map();

async function loadCache() {
  cache ??= await readJson(cacheFile(), {});
  return cache;
}
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJson(cacheFile(), cache).catch(() => {}), 1500);
}

/** Slim a TMDB result to what the UI and the matcher need. */
export function slim(r) {
  const date = r.release_date || r.first_air_date || '';
  return {
    id: r.id,
    title: r.title || r.name || '',
    original: r.original_title || r.original_name || '',
    year: date.slice(0, 4),
    overview: r.overview || '',
    backdrop: r.backdrop_path ? `${IMG}/w1280${r.backdrop_path}` : null,
    poster: r.poster_path ? `${IMG}/w500${r.poster_path}` : null,
    rating: r.vote_average || 0,
    genres: r.genre_ids || [],
  };
}

async function key() {
  const s = await getSettings();
  const k = (s.tmdbKey || '').trim();
  return k && s.artSource !== 'off' ? k : null;
}

async function cached(cacheKey, ttl, fetcher) {
  await loadCache();
  const hit = cache[cacheKey];
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (inflight.has(cacheKey)) return inflight.get(cacheKey);
  const p = fetcher()
    .then((data) => {
      cache[cacheKey] = { at: Date.now(), data };
      persist();
      return data;
    })
    .catch((e) => {
      if (hit) return hit.data; // stale beats nothing when offline
      throw e;
    })
    .finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, p);
  return p;
}

async function pages(pathname, params, k, n) {
  const out = [];
  for (let page = 1; page <= n; page++) {
    const r = await tmdb(pathname, { ...params, page, language: 'en-GB' }, k);
    out.push(...(r?.results || []).map(slim));
    if (page >= (r?.total_pages || 1)) break;
  }
  return out;
}

/** { trending: [...], popular: [...], ... } for 'movie' or 'tv'. Empty without a TMDB key. */
export async function getLists(kind, names = Object.keys(LISTS)) {
  const k = await key();
  if (!k || (kind !== 'movie' && kind !== 'tv')) return {};
  const out = {};
  await Promise.all(
    names.map(async (n) => {
      const g = genreList(n, kind);
      if (!g && !LISTS[n]) return;
      const [p, params, count] = g ? [g.path, g.params, g.pages] : [...LISTS[n](kind), PAGES];
      out[n] = await cached(`${kind}:${n}`, LIST_TTL, () => pages(p, params, k, count)).catch(() => []);
    })
  );
  return out;
}

/** Extra spotlight details: { badge, certification, runtime } (cached a day). */
export async function getDetails(kind, tmdbId) {
  const k = await key();
  if (!k || !tmdbId || (kind !== 'movie' && kind !== 'tv')) return {};
  return cached(`${kind}:details:${tmdbId}`, 864e5, async () => {
    if (kind === 'tv') {
      const d = await tmdb(`/tv/${tmdbId}`, { language: 'en-GB', append_to_response: 'content_ratings' }, k);
      const cert = d?.content_ratings?.results?.find((r) => r.iso_3166_1 === 'GB')?.rating || null;
      return { badge: tvBadge(d), certification: cert, seasons: d?.number_of_seasons || null };
    }
    const d = await tmdb(`/movie/${tmdbId}`, { language: 'en-GB', append_to_response: 'release_dates' }, k);
    const c = d?.belongs_to_collection;
    return { certification: certification(d?.release_dates), runtime: d?.runtime || null, collection: c ? { id: c.id, name: c.name } : null };
  }).catch(() => ({}));
}

/** Recommendations for a provider item (movie or series) the user watched. */
export async function getRecommendations(item) {
  const k = await key();
  if (!k || !item) return { source: null, results: [] };
  const art = await getArtwork({ kind: item.kind, id: item.id, name: item.name, year: item.year, tmdbId: item.tmdbId }).catch(() => null);
  const tid = art?.tmdbId;
  if (!tid) return { source: null, results: [] };
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const results = await cached(`${kind}:recs:${tid}`, RECS_TTL, () => pages(`/${kind}/${tid}/recommendations`, {}, k, 2)).catch(() => []);
  return { source: tid, results };
}

// ---------- people and collections (detail pages, person pages) ----------

const person = (p, role) => ({ id: p.id, name: p.name, role: role || '', photo: p.profile_path ? `${IMG}/w185${p.profile_path}` : null });

/**
 * Cast and key crew for a film ('movie') or series ('tv'): { cast: [{ id, name, role, photo }], crew: [...] }.
 * Series use aggregate credits (every season), so regulars come first.
 */
export async function getCredits(kind, tmdbId) {
  const k = await key();
  if (!k || !tmdbId || (kind !== 'movie' && kind !== 'tv')) return { cast: [], crew: [] };
  return cached(`${kind}:credits:${tmdbId}`, 7 * 864e5, async () => {
    if (kind === 'tv') {
      const [d, info] = await Promise.all([
        tmdb(`/tv/${tmdbId}/aggregate_credits`, { language: 'en-GB' }, k),
        tmdb(`/tv/${tmdbId}`, { language: 'en-GB' }, k).catch(() => null),
      ]);
      const cast = (d?.cast || []).slice(0, 15).map((p) => person(p, p.roles?.[0]?.character));
      const crew = (info?.created_by || []).slice(0, 3).map((p) => person(p, 'Creator'));
      return { cast, crew };
    }
    const d = await tmdb(`/movie/${tmdbId}/credits`, { language: 'en-GB' }, k);
    const cast = (d?.cast || []).slice(0, 15).map((p) => person(p, p.character));
    const jobs = ['Director', 'Screenplay', 'Writer', 'Original Music Composer'];
    const crew = [];
    for (const job of jobs)
      for (const p of (d?.crew || []).filter((x) => x.job === job)) if (!crew.some((c) => c.id === p.id) && crew.length < 4) crew.push(person(p, job));
    return { cast, crew };
  }).catch(() => ({ cast: [], crew: [] }));
}

/**
 * A person and their work: { name, photo, known, bio, credits: [TMDB result + kind + role] }.
 * Credits are films and series (no talk shows or self appearances), newest first.
 */
export async function getPerson(personId) {
  const k = await key();
  if (!k || !personId) return null;
  return cached(`person:${personId}`, 7 * 864e5, async () => {
    const d = await tmdb(`/person/${personId}`, { language: 'en-GB', append_to_response: 'combined_credits' }, k);
    const seen = new Set();
    const credits = [];
    const add = (c, role) => {
      const kind = c.media_type === 'tv' ? 'tv' : c.media_type === 'movie' ? 'movie' : null;
      if (!kind || seen.has(`${kind}:${c.id}`)) return;
      // Chat shows, awards and "Self" appearances aren't someone's work.
      if (/^(self|himself|herself|themselves|host|narrator \(voice\))$/i.test(role || '') || (c.genre_ids || []).some((g) => g === 10767 || g === 10763))
        return;
      seen.add(`${kind}:${c.id}`);
      credits.push({ ...slim(c), kind, role: role || '' });
    };
    for (const c of d?.combined_credits?.cast || []) add(c, c.character);
    for (const c of d?.combined_credits?.crew || []) if (['Director', 'Creator', 'Screenplay', 'Writer'].includes(c.job)) add(c, c.job);
    credits.sort((a, b) => String(b.year || '').localeCompare(String(a.year || '')));
    return {
      id: d.id,
      name: d.name,
      photo: d.profile_path ? `${IMG}/h632${d.profile_path}` : null,
      known: d.known_for_department || '',
      bio: (d.biography || '').split(/\n+/)[0].slice(0, 600),
      credits,
    };
  }).catch(() => null);
}

/** A film collection's parts in release order: { id, name, parts: [TMDB results] }. */
export async function getCollection(collectionId) {
  const k = await key();
  if (!k || !collectionId) return null;
  return cached(`collection:${collectionId}`, 7 * 864e5, async () => {
    const d = await tmdb(`/collection/${collectionId}`, { language: 'en-GB' }, k);
    const parts = (d?.parts || [])
      .filter((p) => p.release_date && Date.parse(p.release_date) <= Date.now())
      .sort((a, b) => a.release_date.localeCompare(b.release_date))
      .map(slim);
    return { id: d.id, name: d.name, parts };
  }).catch(() => null);
}

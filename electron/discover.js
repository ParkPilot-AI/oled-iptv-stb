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
    return { certification: certification(d?.release_dates), runtime: d?.runtime || null };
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

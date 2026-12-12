// Home, Movies and TV Shows layouts: which spotlight slides and rows to show, in
// what order, for a returning viewer or a brand-new one. Pure functions over the
// catalogue, the viewer's progress and TMDB lists already matched to the provider
// (see discover.js), so they are unit-tested.
//
//   Home       spotlight: new episodes of shows you watch → biggest new releases
//              1 Continue Watching (new viewer: Most Popular)
//              2 Top 10 Today (films and shows, numbered)
//              3 Because You Watched … (new viewer: Staff Picks)
//              4 Picked For You (Claude's picks, when the AI setting is on)
//              5 New & Noteworthy (added in the last 14 days; else Live Now)
//   Movies     spotlight: biggest new film additions (muted trailer preview)
//              1 Trending Movies (Continue Watching Movies when there are some)
//              2 Critically Acclaimed · 3 a mood shelf · 4 Hidden Gems
//   TV Shows   spotlight: flagship series (release-cadence badge)
//              1 Continue Watching (Series) (new viewer: Staff Picks)
//              2 Binge-Worthy Seasons · 3 Popular Right Now · 4 Limited Series
// Titles in the spotlight never reappear in rows 1–2 of the same screen.
import { quality } from './dedupe.js';

export const ROW_MAX = 24;
const DAY = 864e5;
const keyOf = (it) => `${it.kind}:${it.id}`;

/** Alternate two lists: a, b, a, b… */
export function interleave(a = [], b = []) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

/** Drop duplicates (by kind:id) and anything in `exclude` (a Set of kind:id). */
export function unique(list = [], exclude = new Set()) {
  const seen = new Set(exclude);
  return list.filter((it) => {
    const k = keyOf(it);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Has this viewer watched anything yet? (cold start when not) */
export const hasHistory = (progress = {}) => Object.values(progress).some((p) => p.item && (p.watched || p.pos > 120 || p.upNext));

/** "S2:E4 “The Aftermath”" */
export function episodeLabel(e) {
  if (!e || e.kind !== 'episode') return '';
  const n = `S${Number(e.season) || 0}:E${Number(e.episode) || 0}`;
  return e.name && !/^episode\s*\d+$/i.test(e.name.trim()) ? `${n} “${e.name}”` : n;
}

/**
 * Shows the viewer is watching that the provider has updated since they last
 * watched (a new episode or season): newest first.
 */
export function newEpisodeShows(progress = {}, seriesItems = []) {
  const lastWatched = new Map(); // seriesId → ms
  for (const p of Object.values(progress)) {
    const e = p.item;
    if (e?.kind !== 'episode' || !e.seriesId || !(p.watched || p.pos > 120)) continue;
    lastWatched.set(e.seriesId, Math.max(lastWatched.get(e.seriesId) || 0, p.updatedAt || 0));
  }
  const byId = new Map(seriesItems.map((s) => [s.id, s]));
  const out = [];
  for (const [id, at] of lastWatched) {
    const s = byId.get(id);
    if (s?.added && s.added * 1000 > at) out.push({ ...s, badge: 'New episodes' });
  }
  return out.sort((a, b) => b.added - a.added);
}

/** Newest additions first among `list` (by the provider's added date), others after. */
export function newestFirst(list = [], now = Date.now(), days = 60) {
  const fresh = (it) => it.added && now - it.added * 1000 < days * DAY;
  return [...list.filter(fresh), ...list.filter((it) => !fresh(it))];
}

/** Films and series added to the provider in the last `days` days, newest first. */
export function newAndNoteworthy(catalog, now = Date.now(), days = 14, limit = ROW_MAX) {
  const since = (now - days * DAY) / 1000;
  const recent = (sec) => (sec?.recent || sec?.items || []).filter((it) => it.added && it.added >= since);
  return [...recent(catalog?.vod), ...recent(catalog?.series)].sort((a, b) => b.added - a.added).slice(0, limit);
}

/** The provider's 4K titles in a section (from the title or its category), newest first. */
export function fourK(sec, limit = ROW_MAX) {
  if (!sec?.items?.length) return [];
  const catName = new Map((sec.categories || []).map((c) => [c.id, c.name]));
  return sec.items
    .filter((it) => quality(it.name, catName.get(it.cat)).rank >= 4)
    .sort((a, b) => (b.added || 0) - (a.added || 0))
    .slice(0, limit);
}

// Mood shelves for the Movies page (TMDB movie genre ids).
export const MOODS = [
  { genre: 53, title: 'Edge-of-Your-Seat Thrillers' },
  { genre: 35, title: '90-Minute Laughs' },
  { genre: 878, title: 'Mind-Bending Sci-Fi' },
  { genre: 28, title: 'Big-Screen Action' },
  { genre: 27, title: 'Late-Night Scares' },
  { genre: 10749, title: 'Date-Night Romance' },
  { genre: 16, title: 'Animated Adventures' },
  { genre: 99, title: 'True Stories' },
  { genre: 80, title: 'Crime Capers' },
  { genre: 18, title: 'Powerful Dramas' },
];

/**
 * Today's mood shelf: the mood matching the genres this viewer watches most (from
 * TMDB genres on titles in their progress/favourites), else one that rotates daily.
 */
export function pickMood(items = [], now = Date.now()) {
  const counts = new Map();
  for (const it of items) for (const g of it?.tmdb?.genres || it?.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
  const liked = MOODS.filter((m) => counts.get(m.genre)).sort((a, b) => counts.get(b.genre) - counts.get(a.genre));
  if (liked.length) {
    // Rotate among the viewer's top three moods so the shelf changes day to day.
    const top = liked.slice(0, 3);
    return top[Math.floor(now / DAY) % top.length];
  }
  return MOODS[Math.floor(now / DAY) % MOODS.length];
}

/** Numbered Top 10: today's films and shows, alternating, matched to the provider. */
export function topTen(movies = [], shows = [], exclude) {
  return unique(interleave(movies, shows), exclude).slice(0, 10);
}

const row = (key, title, type, items, extra = {}) => ({ key, title, type, items: (items || []).slice(0, ROW_MAX), ...extra });
const spotKeys = (slides) => new Set(slides.map(keyOf));
const notIn = (keys) => (p) => !keys.has(keyOf(p.item?.kind === 'episode' ? { kind: 'series', id: p.item.seriesId } : p.item));

/**
 * Home. m / t: matched TMDB lists for films / shows ({ trending, trending_day,
 * popular, top_rated }). cw: Continue Watching entries. byw: [{ source, items }].
 */
export function homeLayout({ catalog, progress, cw = [], m = {}, t = {}, byw = [], picks = [], liveNow = [], now = Date.now() }) {
  const newEps = newEpisodeShows(progress, catalog?.series?.items);
  const blockbusters = newestFirst(m.trending || [], now);
  const slides = unique([...newEps.slice(0, 2), ...interleave(blockbusters, t.trending)]).slice(0, 5);
  const spot = spotKeys(slides);
  const returning = hasHistory(progress);
  const rows = [];
  if (returning && cw.length) rows.push(row('cw', 'Continue Watching', 'cw', cw.filter(notIn(spot))));
  else rows.push(row('popular', 'Most Popular', 'poster', unique(interleave(m.popular, t.popular), spot)));
  rows.push(row('top10', 'Top 10 Today', 'top10', topTen(m.trending_day, t.trending_day, spot)));
  const rec = byw[0];
  if (returning && rec?.items?.length) rows.push(row('byw', `Because You Watched ${rec.source.name}`, 'poster', unique(rec.items)));
  else rows.push(row('staff', 'Staff Picks', 'poster', unique(interleave(m.top_rated, t.top_rated))));
  if (picks.length) rows.push(row('picks', 'Picked For You', 'poster', unique(picks)));
  const uhd = interleave(fourK(catalog?.vod), fourK(catalog?.series));
  if (uhd.length) rows.push(row('uhd', '4K Ultra HD', 'poster', unique(uhd)));
  const noteworthy = newAndNoteworthy(catalog, now);
  if (noteworthy.length) rows.push(row('new', 'New & Noteworthy', 'poster', noteworthy));
  else if (liveNow.length) rows.push(row('live', 'On Live Now', 'live', liveNow));
  return { slides, rows };
}

/** Movies (Discover tab). lists: matched TMDB movie lists; cw: unfinished films (progress entries). */
export function moviesLayout({ lists = {}, cw = [], mood, uhd = [], now = Date.now() }) {
  const slides = unique(newestFirst(lists.trending || [], now)).slice(0, 5);
  const spot = spotKeys(slides);
  const rows = [];
  if (cw.length) rows.push(row('cw', 'Continue Watching Movies', 'cw', cw.filter(notIn(spot))));
  else rows.push(row('trending', 'Trending Movies', 'poster', unique(lists.trending, spot)));
  rows.push(row('acclaimed', 'Critically Acclaimed', 'poster', unique(lists.acclaimed, spot)));
  if (uhd.length) rows.push(row('uhd', '4K Ultra HD Movies', 'poster', unique(uhd)));
  if (mood) rows.push(row('mood', mood.title, 'poster', unique(lists[`genre:${mood.genre}`])));
  rows.push(row('gems', 'Hidden Gems', 'poster', unique(lists.gems)));
  // Short on time: well-liked films of 70–100 minutes (discover.js "short").
  if (lists.short?.length) rows.push(row('short', 'Under 100 Minutes', 'poster', unique(lists.short)));
  return { slides, rows };
}

/** TV Shows (Discover tab). lists: matched TMDB TV lists; cw: series episodes in progress. */
export function tvLayout({ lists = {}, cw = [], progress = {}, uhd = [] }) {
  const slides = unique(interleave(lists.trending, lists.binge)).slice(0, 5);
  const spot = spotKeys(slides);
  const rows = [];
  if (cw.length && hasHistory(progress)) rows.push(row('cw', 'Continue Watching', 'cw', cw.filter(notIn(spot)), { episodeLabels: true }));
  else rows.push(row('staff', 'Staff Picks', 'poster', unique(lists.top_rated, spot)));
  rows.push(row('binge', 'Binge-Worthy Seasons', 'poster', unique(lists.binge, spot)));
  if (uhd.length) rows.push(row('uhd', '4K Ultra HD TV Shows', 'poster', unique(uhd)));
  rows.push(row('popular', 'Popular TV Shows Right Now', 'poster', unique(lists.popular)));
  rows.push(row('mini', 'Limited Series & Mini-Series', 'poster', unique(lists.miniseries)));
  return { slides, rows };
}

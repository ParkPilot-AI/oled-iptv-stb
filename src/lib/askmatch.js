// Pure parts of Ask ONYX (src/lib/ask.js): matching what Claude names to the
// catalogue and the TV guide. No store imports, so the player overlay can use them.
import { cleanTitle } from '../../electron/artmatch.js';

/** "UK: BBC One FHD" → "bbcone"; "Sky Sports+ HD" → "skysportsplus". */
export function chanKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^\s*[[(|]?\s*[a-z]{2,3}\s*[\])|:\-–]\s*/i, '')
    .replace(/\+/g, 'plus')
    .replace(/&/g, 'and')
    .replace(/\b(uhd|fhd|hd|sd|4k|hevc|h265|backup|vip|raw|50fps|60fps)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

const QUALITY = (n) => (/\b(4k|uhd)\b/i.test(n) ? 3 : /\bfhd\b/i.test(n) ? 2 : /\bhd\b/i.test(n) ? 1 : 0);

/** The live channel meant by `name`: exact key first (best quality), then the closest prefix. */
export function findChannel(name, channels) {
  const want = chanKey(name);
  if (!want || !channels?.length) return null;
  const exact = channels.filter((c) => chanKey(c.name) === want);
  if (exact.length) return exact.reduce((a, b) => (QUALITY(b.name) > QUALITY(a.name) ? b : a));
  // "BBC 1" ~ "BBC One", "Sky Atlantic" ~ "Sky Atlantic HD": digits as words, then prefixes.
  const words = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };
  const alt = want.replace(/[1-5]$/, (d) => words[d]);
  const near = channels.filter((c) => {
    const k = chanKey(c.name);
    return k === alt || k.startsWith(want) || k.startsWith(alt);
  });
  if (!near.length) return null;
  return near.reduce((a, b) => {
    const la = chanKey(a.name).length;
    const lb = chanKey(b.name).length;
    return lb < la || (lb === la && QUALITY(b.name) > QUALITY(a.name)) ? b : a;
  });
}

const tkey = (s) =>
  cleanTitle(s)
    .title.toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]/g, '');

/** A film or series in the catalogue by title (and year / type when given). */
export function findTitle(title, catalog, { type = null, year = null } = {}) {
  if (!catalog || !title) return null;
  const want = tkey(title);
  if (!want) return null;
  const pools = type === 'tv' ? [catalog.series] : type === 'movie' ? [catalog.vod] : [catalog.series, catalog.vod];
  let best = null;
  for (const pool of pools) {
    for (const it of pool?.items || []) {
      if (tkey(it.name) !== want) continue;
      const y = cleanTitle(it.name).year || it.year;
      const score = (year && String(y) === String(year) ? 2 : 0) + (it.icon ? 1 : 0);
      if (!best || score > best.score) best = { it, score };
    }
  }
  return best?.it || null;
}

/** Guide search results → rows with their channel (only channels in the playlist). */
export function guideRows(progs, channels, limit = 20) {
  const byEpg = new Map();
  for (const c of channels || []) if (c.epg) byEpg.set(String(c.epg).toLowerCase(), c);
  const out = [];
  const seen = new Set();
  for (const p of progs || []) {
    const ch = byEpg.get(String(p.epgId).toLowerCase());
    if (!ch) continue;
    const k = `${p.title}|${p.start}`;
    if (seen.has(k)) continue; // the same match on the HD and SD channel
    seen.add(k);
    out.push({ ...p, channel: ch });
    if (out.length >= limit) break;
  }
  return out;
}

/** Keep titles that fit a time limit (unknown lengths stay: better a maybe than nothing). */
export function withinMinutes(items, max) {
  if (!max) return items;
  return items.filter((it) => !(it.duration > 0) || it.duration <= max * 60 + 300);
}

/** A short description of what's on screen, for Claude ("playing"). */
export function playingContext(st) {
  if (!st?.item) return null;
  const it = st.item;
  if (it.kind === 'live') return `Live TV: ${it.name}`;
  if (it.kind === 'episode') return `TV episode: ${it.seriesName || ''} S${it.season}E${it.episode} ${it.name || ''}`.trim();
  return `Film: ${it.name}`;
}

/** Local time as ISO without the zone ("2026-12-12T21:05:00"), as Claude is asked to use. */
export function localIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

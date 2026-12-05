// Duplicate listings: providers often list the same film, show or channel several
// times — "Dune (2021) 4K", "Dune (2021) FHD", "Dune (2021)"; "UK: BBC One FHD",
// "UK: BBC One HD", "UK: BBC One SD". The menus show each title once: its best
// version, which also appears in every category any version was in. The other
// versions ride along as `alts` (best first) so playback can fall back to them when
// the best one won't play. Language/region prefixes ("EN -", "FR |"), years, +1 and
// regional variants stay distinct. Settings → General → Duplicate titles.
// Pure; tested in test/dedupe.test.mjs.

const B = '(?:^|[^a-z0-9])';
const E = '(?=$|[^a-z0-9])';
const RANKS = [
  [4, new RegExp(`${B}(?:4k|uhd|2160p?|ultra ?hd)${E}`, 'i'), '4K'],
  [3, new RegExp(`${B}(?:fhd|1080[pi]?|full ?hd)${E}`, 'i'), '1080p'],
  [2, new RegExp(`${B}(?:hd|720p?|hq)${E}`, 'i'), 'HD'],
  [1, new RegExp(`${B}(?:sd|480p?|576p?|lq|low)${E}`, 'i'), 'SD'],
];
const HDR = new RegExp(`${B}(?:hdr10\\+?|hdr|dv|dolby ?vision)${E}`, 'i');
const HEVC = new RegExp(`${B}(?:hevc|h\\.?265|x265)${E}`, 'i');

/** { rank, label } from a title (and its category name). Unknown = between SD and HD. */
export function quality(name, catName = '') {
  for (const text of [name, catName]) {
    for (const [rank, re, label] of RANKS) {
      if (re.test(text || '')) {
        const hdr = HDR.test(name || '') || HDR.test(catName || '');
        return { rank: rank + (hdr ? 0.3 : 0) + (HEVC.test(name || '') ? 0.1 : 0), label: hdr && rank >= 3 ? `${label} HDR` : label };
      }
    }
  }
  return { rank: 1.5 + (HDR.test(name || '') ? 0.3 : 0), label: '' };
}

// Tokens that describe the copy, not the title.
const NOISE =
  /(?:^|[^a-z0-9+])(?:4k|uhd|2160p?|ultra ?hd|fhd|1080[pi]?|full ?hd|hd|720p?|hq|sd|480p?|576p?|lq|low|hevc|h\.?26[45]|x26[45]|avc|hdr10\+?|hdr|dv|dolby ?vision|10 ?bit|[0-9]{2} ?fps|backup|alt|raw|vip|hq)(?=$|[^a-z0-9])/gi;

/** Title with quality/codec words removed: the same film or channel in any quality. */
export function baseKey(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[[\](){}]/g, ' ')
    .replace(NOISE, ' ')
    .replace(/[^a-z0-9+&]+/g, ' ')
    .trim();
}

/**
 * Collapse duplicates in one catalogue section ({ categories, items }).
 * Returns a new section: one item per title (the best version, with q, alts and
 * _cats — every category any version is in), in the original order of the best ones.
 */
export function dedupeSection(sec) {
  if (!sec?.items?.length) return sec;
  const catName = new Map((sec.categories || []).map((c) => [c.id, c.name]));
  const groups = new Map();
  sec.items.forEach((it, i) => {
    const key = `${baseKey(it.name)}|${it.year || ''}`;
    if (!key.replace(/\|$/, '')) return groups.set(`__${i}`, [{ it, q: quality(it.name, catName.get(it.cat)), i }]);
    const g = groups.get(key);
    const entry = { it, q: quality(it.name, catName.get(it.cat)), i };
    if (g) g.push(entry);
    else groups.set(key, [entry]);
  });
  const items = [];
  for (const g of groups.values()) {
    if (g.length === 1) {
      items.push({ i: g[0].i, item: g[0].it });
      continue;
    }
    // Best first; equal quality keeps the provider's order.
    g.sort((a, b) => b.q.rank - a.q.rank || a.i - b.i);
    const best = g[0];
    const cats = [...new Set(g.map((e) => e.it.cat))];
    items.push({
      i: Math.min(...g.map((e) => e.i)),
      item: {
        ...best.it,
        q: best.q.label,
        alts: g.slice(1).map((e) => ({ id: e.it.id, ext: e.it.ext, name: e.it.name, q: e.q.label })),
        _cats: cats,
      },
    });
  }
  items.sort((a, b) => a.i - b.i);
  return { ...sec, items: items.map((x) => x.item) };
}

// ---------- playback quality cap (Settings → Picture → Playback quality) ----------
const LABEL_RANK = { '4K': 4, '1080p': 3, HD: 2, SD: 1 };
const CAPS = { best: Infinity, '1080p': 3, HD: 2 };

/** Rank of a version label from quality() ('4K HDR' → 4; unknown → between SD and HD). */
export function labelRank(q) {
  return LABEL_RANK[String(q || '').replace(/ HDR$/, '')] ?? 1.5;
}

/** Which version to play (versions best first): the best within the cap, else the lowest. */
export function pickVersion(versions, cap = 'best') {
  const max = CAPS[cap] ?? Infinity;
  const i = (versions || []).findIndex((v) => labelRank(v.q) <= max);
  return i < 0 ? Math.max(0, (versions?.length || 1) - 1) : i;
}

/** A de-duplicated item, switched to the version the cap allows (the others stay as fallbacks). */
export function capItem(item, cap = 'best') {
  if (!item?.alts?.length || !cap || cap === 'best') return item;
  const versions = [{ id: item.id, ext: item.ext, name: item.name, q: item.q || '' }, ...item.alts];
  const i = pickVersion(versions, cap);
  if (i === 0) return item;
  const v = versions[i];
  return { ...item, id: v.id, ext: v.ext || item.ext, q: v.q, alts: versions.filter((_, j) => j !== i) };
}

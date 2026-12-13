// TV guide accuracy (pure; tested in test/epgmatch.test.mjs):
//   • matching playlist channels to guide channels — the playlist's own guide id
//     when the guide has it, else by normalised name (+ country), with "1"/"one"
//     treated alike, else what Claude matched earlier, else a manual choice;
//   • picking the guide with the best coverage per channel (provider vs extra
//     sources such as Freeview);
//   • spotting a guide that runs early or late (e.g. an hour out around the clock
//     change) by comparing programmes that appear in two guides;
//   • tidying titles and tagging programmes (film, sport, news, kids, series)
//     from the guide's own categories and a few safe rules. Times are never invented.
import { normChannelName } from './artmatch.js';

// ---------- names ----------

const WORDS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
const TLD_COUNTRY = {
  uk: 'GB',
  gb: 'GB',
  us: 'US',
  ie: 'IE',
  ca: 'CA',
  au: 'AU',
  de: 'DE',
  fr: 'FR',
  es: 'ES',
  it: 'IT',
  nl: 'NL',
  pt: 'PT',
  tr: 'TR',
  in: 'IN',
  pk: 'PK',
};

/** "UK: BBC One HD" / "BBC 1" / "bbc1.uk" → { key: 'bbc1', country: 'GB' }. */
export function chanKey(raw) {
  let s = String(raw || '').trim();
  let country = null;
  // Guide ids like "BBCOne.uk" or "bbc1.uk@HD": the suffix is the country.
  const id = /^([^\s@]+?)\.([a-z]{2})(?:@.*)?$/i.exec(s);
  if (id && !/\s/.test(s)) {
    country = TLD_COUNTRY[id[2].toLowerCase()] || null;
    s = id[1].replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  const n = normChannelName(s);
  const key = n.name.replace(/(one|two|three|four|five|six|seven|eight|nine)(?=$|[a-z])/g, (w) => WORDS[w]);
  return { key: ALIASES[key] || key, country: n.country || country };
}

// UK/Irish regional variants as they appear in guide names (normalised).
export const REGIONS = [
  'london',
  'east',
  'eastmidlands',
  'westmidlands',
  'midlands',
  'northwest',
  'northeast',
  'north',
  'south',
  'southeast',
  'southwest',
  'west',
  'westcountry',
  'yorkshire',
  'yorks',
  'yorkslincs',
  'scotland',
  'scot',
  'wales',
  'ni',
  'northernireland',
  'ulster',
  'ci',
  'channelislands',
  'anglia',
  'central',
  'centrale',
  'centralw',
  'granada',
  'meridian',
  'meridians',
  'tynetees',
  'border',
  'roi',
];
const regionOrder = (pref) => {
  const p = String(pref || 'london')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return [p, ...REGIONS.filter((r) => r !== p)];
};

// Channels whose everyday name differs from the guide's.
const ALIASES = { channel5: '5', channel5plus1: '5plus1', channel5hd: '5', itv: 'itv1', itvhd: 'itv1', bbc1hd: 'bbc1', sky1: 'skyshowcase' };

/**
 * Index a guide's channels: [{ id, names: [] }] → { byId: Set, byKey: Map(key → [{ id, country }]) }.
 */
export function guideIndex(channels) {
  const byId = new Set();
  const byKey = new Map();
  for (const c of channels || []) {
    const id = String(c.id || '').toLowerCase();
    if (!id) continue;
    byId.add(id);
    const seen = new Set();
    for (const raw of [c.id, ...(c.names || [])]) {
      const { key, country } = chanKey(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ id, country });
    }
  }
  return { byId, byKey };
}

/**
 * The guide channel for a playlist channel (lower-case id) or null.
 * extra: { overrides: { streamId: guideId }, ai: { streamId: guideId|null } }
 */
export function matchChannel(item, gi, extra = {}) {
  const sid = String(item.id);
  const o = extra.overrides?.[sid];
  if (o && gi.byId.has(String(o).toLowerCase())) return String(o).toLowerCase();
  const own = String(item.epg || '').toLowerCase();
  if (own && gi.byId.has(own)) return own;
  const { key, country } = chanKey(item.name);
  const hits = key ? gi.byKey.get(key) : null;
  if (hits?.length) {
    const same = hits.filter((h) => !country || !h.country || h.country === country);
    if (same.length) return same[0].id;
    if (!country) return hits[0].id;
  }
  // Regional channels: "BBC One" → "BBC One London" (or the region chosen in Settings).
  if (key && (!country || country === 'GB' || country === 'IE')) {
    for (const r of regionOrder(extra.region)) {
      const h = gi.byKey.get(key + r);
      if (h?.length) return h[0].id;
    }
  }
  const ai = extra.ai?.[sid];
  if (ai && gi.byId.has(String(ai).toLowerCase())) return String(ai).toLowerCase();
  return null;
}

const STOP = /^(hd|fhd|uhd|sd|4k|tv|uk|us|the|and|channel|plus|raw|hevc|backup|vip)$/;
const tokens = (s) =>
  String(s || '')
    .replace(/^\s*[[(|]?[A-Z]{2,3}[\])|:-]\s*/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\.[a-z]{2}$/i, '')
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.test(t));

/**
 * A finder of likely guide channels for a name, over a guide channel list
 * [{ id, names }] — token overlap plus normalised-name prefix. For Claude and the
 * manual picker. finder(name, n) → [{ id, name, score }]
 */
export function candidateFinder(channels) {
  const list = (channels || []).map((c) => ({
    id: String(c.id).toLowerCase(),
    name: c.names?.[0] || c.id,
    keys: [c.id, ...(c.names || [])].map((x) => chanKey(x).key).filter(Boolean),
    toks: new Set([c.id, ...(c.names || [])].flatMap(tokens)),
  }));
  const byTok = new Map();
  list.forEach((c, i) => c.toks.forEach((t) => (byTok.get(t) || byTok.set(t, []).get(t)).push(i)));
  return (name, n = 8) => {
    const want = chanKey(name).key;
    const wt = new Set(tokens(name));
    const hits = new Map();
    for (const t of wt) for (const i of byTok.get(t) || []) if (byTok.get(t).length < 2000) hits.set(i, (hits.get(i) || 0) + 1);
    const out = [];
    for (const [i, inter] of hits) {
      const c = list[i];
      let score = inter / Math.max(wt.size, c.toks.size);
      if (want && c.keys.some((k) => k === want)) score = 1;
      else if (want && want.length >= 3 && c.keys.some((k) => k.startsWith(want) || want.startsWith(k))) score = Math.max(score, 0.75);
      if (score > 0.25) out.push({ id: c.id, name: c.name, score: Math.round(score * 100) / 100 });
    }
    return out.sort((a, b) => b.score - a.score || a.name.length - b.name.length).slice(0, n);
  };
}

/** Up to `n` likely guide channels for a name. */
export const candidates = (name, channels, n = 8) => candidateFinder(channels)(name, n);

// ---------- coverage and offsets ----------

/** Minutes of `list` ([[start, stop, …]]) inside [from, to]. */
export function coverage(list, from, to) {
  let m = 0;
  for (const p of list || []) {
    const a = Math.max(p[0], from);
    const b = Math.min(p[1], to);
    if (b > a) m += (b - a) / 60000;
  }
  return Math.round(m);
}

/**
 * Pick the guide for a channel among candidates [{ key, list, preferred }] by
 * coverage over the next 12 h; a preferred (accurate) source wins when it covers
 * at least 80 % of the best.
 */
export function bestGuide(cands, now = Date.now()) {
  const scored = cands.filter((c) => c.key && c.list?.length).map((c) => ({ ...c, cov: coverage(c.list, now, now + 12 * 3600e3) }));
  if (!scored.length) return null;
  const top = Math.max(...scored.map((c) => c.cov));
  const pref = scored.filter((c) => c.preferred && c.cov >= top * 0.8 && c.cov > 0).sort((a, b) => b.cov - a.cov)[0];
  return (pref || scored.sort((a, b) => b.cov - a.cov)[0]).key;
}

const normTitle = (t) =>
  tidyTitle(t)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * How far `list` runs from `ref` (ms; positive = late), from programmes with the
 * same title starting within 3 h of each other. null unless at least 3 agree
 * (within 5 minutes of the median) and the shift is 25 minutes or more.
 */
export function guideOffset(list, ref) {
  const byTitle = new Map();
  for (const p of ref || []) {
    const k = normTitle(p[2]);
    if (k.length >= 3) (byTitle.get(k) || byTitle.set(k, []).get(k)).push(p[0]);
  }
  const diffs = [];
  for (const p of list || []) {
    const starts = byTitle.get(normTitle(p[2]));
    if (!starts) continue;
    let best = null;
    for (const s of starts) if (Math.abs(p[0] - s) <= 3 * 3600e3 && (best == null || Math.abs(p[0] - s) < Math.abs(best))) best = p[0] - s;
    if (best != null) diffs.push(best);
  }
  if (diffs.length < 3) return null;
  diffs.sort((a, b) => a - b);
  const med = diffs[Math.floor(diffs.length / 2)];
  const agree = diffs.filter((d) => Math.abs(d - med) <= 5 * 60e3).length;
  if (agree < 3 || agree < diffs.length * 0.6 || Math.abs(med) < 25 * 60e3) return null;
  // Snap to the quarter hour (guides are out by whole hours or half hours).
  return Math.round(med / (15 * 60e3)) * 15 * 60e3;
}

export const shiftList = (list, ms) => (ms ? list.map((p) => [p[0] - ms, p[1] - ms, ...p.slice(2)]) : list);

// ---------- titles and tags ----------

/** "LIVE: EPL: Arsenal v Chelsea (HD) [S]" → "EPL: Arsenal v Chelsea". Conservative. */
export function tidyTitle(t) {
  return String(t || '')
    .replace(/\s*[[(](?:s|hd|sd|uhd|4k|ad|sl|r|w|cc|subs?|new|live|repeat)[\])]\s*/gi, ' ')
    .replace(/^\s*(?:live|new|premiere)\s*[:\-–|]\s*/i, '')
    .replace(/\s*[-–|]\s*(?:live|new)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Was the listing marked live in its title? */
export const isLiveTitle = (t) => /^\s*live\s*[:\-–|]|[[(]live[\])]|[-–|]\s*live\s*$/i.test(String(t || ''));

const TAGS = [
  ['film', /\b(movie|film|cinema|feature film)\b/i],
  [
    'sport',
    /\b(sports?|football|soccer|rugby|cricket|tennis|golf|motor ?sport|formula|boxing|darts|snooker|athletics|cycling|basketball|baseball|ice hockey|nfl|nba|wrestling|ufc|racing)\b/i,
  ],
  ['news', /\b(news|current affairs|weather|politics)\b/i],
  ['kids', /\b(children|kids|child|animation|cartoon|pre-?school|family)\b/i],
  ['series', /\b(series|drama|soap|sitcom|comedy|documentary|reality|entertainment|game show|quiz|talk show)\b/i],
];
const TITLE_HINTS = [
  [
    'sport',
    /\b(v|vs)\b.*\b(live|league|cup|premier|championship|final)\b|\b(premier league|champions league|grand prix|world cup|six nations|ashes|wimbledon|test match)\b/i,
  ],
  ['news', /\b(news|newsnight|bulletin|breakfast)\b/i],
  ['film', /\(\d{4}\)\s*$/],
];

/** Tag from the guide's categories, else from the title: film | sport | news | kids | series | ''. */
export function programmeTag(categories = [], title = '') {
  const cats = (categories || []).join(' | ');
  if (cats) for (const [tag, re] of TAGS) if (re.test(cats)) return tag;
  for (const [tag, re] of TITLE_HINTS) if (re.test(title || '')) return tag;
  return '';
}

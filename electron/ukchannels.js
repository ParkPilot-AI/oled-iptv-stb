// UK channel order, like Sky and Freeview (pure; tested in test/ukchannels.test.mjs).
// Recognised UK channels get their Sky number (BBC One 101 … Sky Sports Main Event
// 401 … CBeebies 608) and Sky's section; +1 channels get the number + 100 (Sky's
// 2xx); other versions of the same channel (SD/HD/4K copies, other BBC/ITV regions)
// go from 800 like Sky's second listings; everything else follows from 1000 in the
// provider's order. Numbers are what the guide shows and what number keys tune to.
// Sky UK numbering as of mid-2026 (rxtvinfo.com Sky channel list).
import { chanKey, REGIONS } from './epgmatch.js';

const E = 'entertainment';
const D = 'documentaries';
const M = 'movies';
const S = 'sports';
const N = 'news';
const K = 'kids';
const MU = 'music';

// [Sky number, section, name, …other names it goes by]
export const UK_CHANNELS = [
  [101, E, 'BBC One', 'BBC 1'],
  [102, E, 'BBC Two', 'BBC 2'],
  [103, E, 'ITV1', 'ITV', 'ITV 1', 'STV', 'UTV'],
  [104, E, 'Channel 4', 'C4'],
  [105, E, '5', 'Channel 5'],
  [106, E, 'Sky One', 'Sky 1', 'Sky Showcase', 'Sky Max'],
  [107, E, 'Sky Witness'],
  [108, E, 'Sky Atlantic'],
  [109, E, 'U&alibi', 'Alibi'],
  [110, E, 'U&GOLD', 'Gold'],
  [111, E, 'U&Dave', 'Dave'],
  [112, E, 'Comedy Central'],
  [113, E, 'Sky Comedy'],
  [114, D, 'Sky Documentaries'],
  [115, E, 'BBC Three', 'BBC 3'],
  [116, E, 'BBC Four', 'BBC 4'],
  [118, E, 'ITV2'],
  [119, E, 'ITV3'],
  [120, E, 'ITV4'],
  [121, E, 'Sky Crime'],
  [122, E, 'Sky Arts'],
  [123, D, 'Sky History', 'History'],
  [124, D, 'Sky Nature'],
  [125, D, 'Discovery', 'Discovery Channel'],
  [126, E, 'MTV'],
  [127, E, 'Comedy Central Extra', 'Comedy Central Xtra'],
  [128, E, '5STAR', '5 Star'],
  [129, D, 'National Geographic', 'Nat Geo'],
  [130, E, 'Challenge'],
  [131, E, 'ITV Quiz'],
  [132, E, 'U&W', 'W'],
  [133, E, 'TLC'],
  [134, E, 'S4C'],
  [135, E, 'E4'],
  [136, E, 'More4', 'More 4'],
  [137, E, '4seven'],
  [138, E, 'E4 Extra'],
  [139, D, 'Crime+Investigation', 'Crime and Investigation', 'Crime & Investigation'],
  [140, D, 'Quest'],
  [141, E, '5USA', '5 USA'],
  [142, E, 'Really'],
  [143, E, 'U&Drama', 'Drama'],
  [144, E, 'Food Network'],
  [145, E, 'Sky Sci-Fi', 'Sky SciFi'],
  [146, E, 'True Crime'],
  [147, E, 'True Crime Xtra'],
  [148, E, 'Legend'],
  [149, D, 'Quest Red'],
  [150, E, '5ACTION', '5 Action'],
  [151, E, 'Sky Mix'],
  [153, E, '5SELECT', '5 Select'],
  [154, D, 'Investigation Discovery', 'ID'],
  [155, D, 'U&Yesterday', 'Yesterday'],
  [156, E, 'Blaze'],
  [157, E, 'Great! TV', 'Great TV'],
  [158, D, 'Discovery Turbo'],
  [159, D, 'DMAX'],
  [301, M, 'Sky Cinema Premiere'],
  [302, M, 'Sky Cinema Select'],
  [303, M, 'Sky Cinema Hits'],
  [304, M, 'Sky Cinema Family'],
  [305, M, 'Disney+ Cinema'],
  [306, M, 'Sky Cinema Action'],
  [307, M, 'Sky Cinema Greats'],
  [308, M, 'Sky Cinema Comedy'],
  [309, M, 'Sky Cinema Thriller'],
  [310, M, 'Sky Cinema Drama'],
  [311, M, 'Sky Cinema Sci-Fi Horror', 'Sky Cinema SciFi Horror', 'Sky Cinema Sci-Fi/Horror'],
  [312, M, 'Sky Cinema Animation'],
  [313, M, 'Film4', 'Film 4'],
  [314, M, 'Movies 24'],
  [315, M, 'Movies 24+'],
  [316, M, 'Legend Xtra'],
  [318, M, 'Great! Action'],
  [320, M, 'Great! Mystery'],
  [354, MU, 'Clubland TV'],
  [355, MU, 'NOW 70s'],
  [356, MU, 'NOW 80s'],
  [357, MU, 'NOW 90s and 00s', 'NOW 90s'],
  [358, MU, 'NOW Rock'],
  [401, S, 'Sky Sports Main Event'],
  [402, S, 'Sky Sports Premier League'],
  [403, S, 'Sky Sports Football'],
  [404, S, 'Sky Sports+', 'Sky Sports Plus'],
  [405, S, 'Sky Sports Cricket'],
  [406, S, 'Sky Sports Golf'],
  [407, S, 'Sky Sports F1'],
  [408, S, 'Sky Sports Tennis'],
  [409, S, 'Sky Sports News'],
  [410, S, 'TNT Sports 1'],
  [411, S, 'TNT Sports 2'],
  [412, S, 'Sky Sports Action'],
  [413, S, 'TNT Sports 3'],
  [414, S, 'TNT Sports 4'],
  [415, S, 'Sky Sports Racing'],
  [416, S, 'Sky Sports Mix'],
  [418, S, 'MUTV'],
  [419, S, 'Premier Sports 1'],
  [420, S, 'Premier Sports 2'],
  [423, S, 'LFCTV', 'LFC TV'],
  [424, S, 'Racing TV'],
  [501, N, 'Sky News'],
  [502, N, 'Bloomberg'],
  [503, N, 'BBC News'],
  [504, N, 'BBC Parliament'],
  [505, N, 'CNBC'],
  [506, N, 'CNN', 'CNN International'],
  [507, N, 'NHK World'],
  [508, N, 'Euronews'],
  [510, N, 'France 24'],
  [511, N, 'Al Jazeera English', 'Al Jazeera'],
  [512, N, 'GB News'],
  [513, N, 'TRT World'],
  [601, K, 'Cartoon Network'],
  [603, K, 'Boomerang'],
  [604, K, 'Nickelodeon', 'Nick'],
  [605, K, 'Nicktoons'],
  [606, K, 'Nick Jr', 'Nick Jr.'],
  [607, K, 'CBBC'],
  [608, K, 'CBeebies'],
  [609, K, 'Sky Kids'],
  [610, K, 'Cartoonito'],
  [612, K, 'Nick Jr Too', 'Nick Jr. Too'],
  [613, K, 'Disney Junior', 'Disney Jr'],
  [623, K, 'Baby TV', 'BabyTV'],
];

const BY_KEY = new Map();
for (const [n, sec, ...names] of UK_CHANNELS) for (const name of names) BY_KEY.set(chanKey(name).key, [n, sec]);
const UKISH = new Set([null, 'GB', 'UK', 'IE']);

/** The Sky number and section for a channel name, or null. { n, section, variant, plus1, region } */
export function ukChannel(name) {
  const { key, country } = chanKey(name);
  if (!key || !UKISH.has(country || null)) return null;
  const hit = BY_KEY.get(key);
  if (hit) return { n: hit[0], section: hit[1], key, plus1: false, region: null };
  // "+1": Sky puts entertainment +1 channels 100 higher (ITV1+1 → 203).
  const p = /^(.*)plus1$/.exec(key);
  if (p && BY_KEY.has(p[1])) {
    const [n, section] = BY_KEY.get(p[1]);
    return n < 200 ? { n: n + 100, section, key, plus1: true, region: null } : null;
  }
  // Regional versions: "BBC One Scotland", "ITV1 Granada"…
  for (const r of REGIONS) {
    if (key.length > r.length && key.endsWith(r) && BY_KEY.has(key.slice(0, -r.length))) {
      const [n, section] = BY_KEY.get(key.slice(0, -r.length));
      return { n, section, key, plus1: false, region: r };
    }
  }
  return null;
}

// Best version of a channel first: your region, then HD/FHD, then 4K/UHD, then SD; backups last.
function versionScore(name, region, pref) {
  const s = String(name);
  let v = 0;
  if (region && region === pref) v += 4;
  else if (region) v -= 4;
  if (/\b(f?hd|1080|720)\b/i.test(s)) v += 2;
  else if (/\b(4k|uhd|2160)\b/i.test(s)) v += 1;
  else if (/\bsd\b/i.test(s)) v -= 1;
  if (/\b(backup|alt|test|vip|raw|hevc|h265)\b/i.test(s)) v -= 3;
  return v;
}

/**
 * Renumber and re-section live channels the Sky / Freeview way. items keep their
 * provider number as providerNum. Returns new items (same order as given).
 * opts: { region: guide region ('london'…), catCountry(item) → country of its category }
 */
export function ukOrder(items, { region = 'london', catCountry } = {}) {
  const pref = String(region || 'london')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  const groups = new Map(); // Sky number → [{ i, score }]
  const info = items.map((it, i) => {
    const cc = catCountry?.(it);
    if (cc && !UKISH.has(cc)) return null; // "US: Discovery" in a US category isn't UK Discovery
    const u = ukChannel(it.name);
    if (!u) return null;
    if (!groups.has(u.n)) groups.set(u.n, []);
    groups.get(u.n).push({ i, score: versionScore(it.name, u.region, pref) });
    return u;
  });
  const num = new Array(items.length).fill(0);
  let variant = 800;
  for (const n of [...groups.keys()].sort((a, b) => a - b)) {
    const list = groups.get(n).sort((a, b) => b.score - a.score || items[a.i].name.length - items[b.i].name.length || a.i - b.i);
    num[list[0].i] = n;
    for (const v of list.slice(1)) num[v.i] = variant < 1000 ? variant++ : 0;
  }
  let next = 1000;
  // Everything else (and overflowing versions) from 1000, in the provider's order.
  const rest = items.map((it, i) => i).filter((i) => !num[i]);
  rest.sort((a, b) => (items[a].num || 1e9) - (items[b].num || 1e9) || a - b);
  for (const i of rest) num[i] = next++;
  return items.map((it, i) => ({
    ...it,
    providerNum: it.num,
    num: num[i],
    ...(info[i] ? { genre: info[i].section, uk: true } : {}),
  }));
}

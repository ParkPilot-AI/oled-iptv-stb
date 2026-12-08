// Pure parts of the AI features (no Electron): reply parsing, the English check,
// name batches, and the Messages API call itself. See electron/ai.js.
const API = process.env.ANTHROPIC_API_BASE || 'https://api.anthropic.com/v1/messages';
export const FAST_MODEL = 'claude-haiku-5-5';
export const SMART_MODEL = 'claude-sonnet-5-5';

// ---------- pure helpers ----------

/** The first JSON array or object in a model reply (it may wrap it in prose or ```). */
export function parseJson(text) {
  const s = String(text || '');
  const start = s.search(/[[{]/);
  if (start < 0) return null;
  const open = s[start];
  const close = open === '[' ? ']' : '}';
  for (let end = s.lastIndexOf(close); end > start; end = s.lastIndexOf(close, end - 1)) {
    try {
      return JSON.parse(s.slice(start, end + 1));
    } catch {
      /* try a shorter span */
    }
  }
  return null;
}

const STOP = new Set(
  'the a an and of to in is was for on with as by his her he she they their it its this that from at be are has have who when after but not one into will about must while out up all'.split(
    ' '
  )
);
/** Cheap check: does this read as English? (Common English words make up a good share of it.) */
export function looksEnglish(text) {
  const words = String(text || '')
    .toLowerCase()
    .match(/[\p{L}']+/gu);
  if (!words || words.length < 4) return !/[^\x20-\x7e]/.test(String(text || '')); // short: ASCII ≈ English
  const hits = words.filter((w) => STOP.has(w)).length;
  return hits / words.length >= 0.12;
}

export const NAMES_SYSTEM = `You convert film and TV series names from an IPTV catalogue into British English.
For each input name:
- Translate only the title. Keep everything else exactly as it is: language or country tags (e.g. "FR -", "|DE|", "[ES]"), years, quality tags (4K, FHD, HDR, HEVC, MULTI) and their positions.
- Use the official UK English release title when the work has one (e.g. "Le Fabuleux Destin d'Amélie Poulain" → "Amélie", "Das Boot" stays "Das Boot" because that is its UK title). Otherwise translate the title faithfully into natural British English.
- Names that are already English need no change.
Reply with only a JSON object mapping the input index (as a string) to the new name, listing ONLY names you changed. Reply {} if none changed.`;

/** Model reply for one batch → { name: english } for the names it changed. */
export function applyNameReply(batch, reply) {
  const obj = parseJson(reply);
  if (!obj || Array.isArray(obj) || typeof obj !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= batch.length) continue;
    const s = typeof v === 'string' ? v.trim() : '';
    if (s && s !== batch[i] && s.length <= 200) out[batch[i]] = s;
  }
  return out;
}

/** A catalogue with English names applied (original kept in `origName`). */
export function applyEnglishNames(cat, names) {
  if (!cat || !names) return cat;
  const sec = (s) =>
    s && {
      ...s,
      items: s.items.map((it) => {
        const en = names[it.name];
        return en ? { ...it, name: en, origName: it.name } : it;
      }),
    };
  return { ...cat, vod: sec(cat.vod), series: sec(cat.series) };
}

/** Model suggestions ([{ title, year, type }]) cleaned up. */
export function cleanSuggestions(list, max = 30) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const x of list) {
    const title = typeof x?.title === 'string' ? x.title.trim() : '';
    if (!title) continue;
    const type = x.type === 'tv' || x.type === 'series' ? 'tv' : 'movie';
    const year = /^\d{4}$/.test(String(x.year || '')) ? String(x.year) : '';
    const k = `${type}|${title.toLowerCase()}|${year}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ title, year, type, reason: typeof x.reason === 'string' ? x.reason.slice(0, 140) : '' });
    if (out.length >= max) break;
  }
  return out;
}

/** One Messages API call → the reply text. */
export async function claude({ api = API, key, system, prompt, model = FAST_MODEL, maxTokens = 2048, timeoutMs = 45000 }) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
      signal: ctrl.signal,
    });
    if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Anthropic rejected the API key'), { fatal: true });
    if (res.status === 429 || res.status === 529) throw Object.assign(new Error('Claude is busy — try again shortly'), { retry: true });
    if (!res.ok) throw new Error(`Claude HTTP ${res.status}`);
    const j = await res.json();
    return (j.content || []).map((c) => c.text || '').join('');
  } finally {
    clearTimeout(t);
  }
}

// ---------- picture: what kind of content (for AI upscaling, electron/upscale.js) ----------

export const CONTENT_SYSTEM = `You help a TV box pick a video upscaler. Given a film or TV series name from an IPTV catalogue (it may carry language or quality tags), say what the picture mostly is:
- "animation": animated (cartoons, anime, CGI animated films such as Pixar or DreamWorks, stop-motion);
- "sport": live or recorded sport, races, matches;
- "live": anything filmed with cameras (live-action films and series, documentaries, reality, news), including live action with some animation.
Reply with only JSON: {"content":"animation"|"sport"|"live"}. If you don't know the title, judge from the name; prefer "live" when unsure.`;

/** Model reply → 'animation' | 'sport' | 'live', or null if it can't be read. */
export function parseContentReply(reply) {
  const c = parseJson(reply)?.content;
  return ['animation', 'sport', 'live'].includes(c) ? c : null;
}

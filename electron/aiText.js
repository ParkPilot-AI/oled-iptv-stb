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

// ---------- TV guide: playlist channels → guide channels ----------

export const GUIDE_MATCH_SYSTEM = `You match IPTV playlist channel names to TV guide (XMLTV) channels for a UK TV box.
Each numbered channel has a few candidate guide channels (id — name). Pick the candidate that is the SAME channel: same broadcaster and brand, same +1 / HD / regional variant when the name says so (an HD or FHD tag alone doesn't matter; +1 does). Country prefixes like "UK:" mean the UK version.
If none is clearly the same channel, use null. Never guess between different channels.
Reply with only a JSON object mapping each number to the chosen id or null, e.g. {"1":"bbcone.uk","2":null}.`;

/** Prompt for a batch of [{ id, name, cands: [{id, name}] }]. */
export function guideMatchPrompt(batch) {
  return batch.map((u, i) => `${i + 1}. ${u.name}\n${u.cands.map((c) => `   - ${c.id} — ${c.name}`).join('\n')}`).join('\n');
}

/** Reply → { streamId: guideId | null }, keeping only ids that were offered. */
export function parseGuideMatch(reply, batch) {
  const j = parseJson(reply);
  const out = {};
  if (!j || typeof j !== 'object') return out;
  batch.forEach((u, i) => {
    if (!(String(i + 1) in j)) return;
    const v = j[String(i + 1)];
    const ok = v && u.cands.some((c) => c.id === String(v).toLowerCase());
    out[String(u.id)] = ok ? String(v).toLowerCase() : null;
  });
  return out;
}

// ---------- Ask ONYX: what the viewer said → one action ----------

export const ASK_SYSTEM = `You are "Ask ONYX", the voice assistant of a UK TV box that plays the viewer's IPTV subscription (live channels, films, TV series). The viewer spoke or typed one request. Work out the single action they want and reply with only a JSON object, no prose:

{"intent":"channel","channel":"BBC One"}  — tune to a live channel ("put on BBC One", "Sky Sports Main Event").
{"intent":"continue","title":"Severance","type":"tv"}  — resume something they were watching ("carry on with Severance").
{"intent":"open","title":"Heat","year":1995,"type":"movie"}  — one specific film or series by name.
{"intent":"titles","say":"Tense heist films","titles":[{"title":"Heat","year":1995,"type":"movie","reason":"under 10 words"}],"maxMinutes":90}  — recommendations: similar titles, a mood, a genre, an actor's or director's work, "something funny under 90 minutes". Up to 15 titles, best first, official UK titles; maxMinutes only when they gave a time limit.
{"intent":"guide","say":"Football on TV tonight","keywords":["football","premier league"],"from":"YYYY-MM-DDT19:00:00","to":"YYYY-MM-DDT23:59:00"}  — questions about what's on live TV ("what football's on tonight", "films on after 9"). keywords: words likely in programme titles or descriptions (include "film" or "movie" for films); from/to: local ISO times from "now".
{"intent":"player","command":"subs_on" | "subs_off" | "audio_next" | "pause" | "play" | "back" | "forward" | "next_episode" | "restart" | "stop" | "sleep","seconds":30,"minutes":30}  — controlling what's playing ("subtitles on", "back 30 seconds", "sleep in 30 minutes"). Only when something is playing.
{"intent":"search","query":"…"}  — anything else that names something to find.
{"intent":"unknown","say":"short reply"}  — not something a TV can do.

Context fields: "now" is the local date and time; "playing" describes what's on screen (null if nothing). Prefer "player" when something is playing and the request is about it.`;

const ASK_INTENTS = new Set(['channel', 'continue', 'open', 'titles', 'guide', 'player', 'search', 'unknown']);
const PLAYER_COMMANDS = new Set(['subs_on', 'subs_off', 'audio_next', 'pause', 'play', 'back', 'forward', 'next_episode', 'restart', 'stop', 'sleep']);
const str = (v, n) =>
  String(v ?? '')
    .trim()
    .slice(0, n);

/** Claude's reply → a checked action (unknown shapes become a search for the words said). */
export function parseAskReply(reply, query) {
  const j = parseJson(reply);
  const fallback = { intent: 'search', query: str(query, 120) };
  if (!j || typeof j !== 'object' || Array.isArray(j) || !ASK_INTENTS.has(j.intent)) return fallback;
  switch (j.intent) {
    case 'channel':
      return j.channel ? { intent: 'channel', channel: str(j.channel, 80) } : fallback;
    case 'continue':
    case 'open':
      return j.title
        ? { intent: j.intent, title: str(j.title, 120), year: Number(j.year) || null, type: j.type === 'tv' ? 'tv' : j.type === 'movie' ? 'movie' : null }
        : fallback;
    case 'titles': {
      const titles = cleanSuggestions(j.titles, 15);
      if (!titles.length) return fallback;
      const max = Number(j.maxMinutes);
      return { intent: 'titles', say: str(j.say, 80), titles, maxMinutes: max > 0 && max < 600 ? Math.round(max) : null };
    }
    case 'guide': {
      const keywords = (Array.isArray(j.keywords) ? j.keywords : [])
        .map((k) => str(k, 40).toLowerCase())
        .filter(Boolean)
        .slice(0, 8);
      const t = (v) => (v && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);
      return { intent: 'guide', say: str(j.say, 80), keywords, from: t(j.from), to: t(j.to) };
    }
    case 'player':
      return PLAYER_COMMANDS.has(j.command)
        ? {
            intent: 'player',
            command: j.command,
            seconds: Number(j.seconds) > 0 ? Math.min(3600, Number(j.seconds)) : null,
            minutes: Number(j.minutes) > 0 ? Math.min(600, Number(j.minutes)) : null,
          }
        : fallback;
    case 'search':
      return { intent: 'search', query: str(j.query || query, 120) };
    default:
      return { intent: 'unknown', say: str(j.say, 140) || 'Sorry, I can’t do that on the TV.' };
  }
}

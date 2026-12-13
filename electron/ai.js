// AI features, using the user's own Anthropic API key (Settings → Library → Claude):
//   • English titles: film and series names from the provider in British English
//     (official UK titles where there is one), done once per name and cached;
//   • English descriptions: a plot that isn't English is translated on demand
//     (TMDB's en-GB overview is used first when there is one — no AI needed);
//   • search suggestions: what the viewer probably means by what they typed
//     (typos, half a title, "the one with the sinking ship", an actor);
//   • recommendations: picked from what the viewer watched and favourited;
//   • picture: whether a film or series is animation, sport or live action, so
//     "AI (adaptive)" upscaling picks the right network (electron/upscale.js).
// Suggestions and picks are resolved to TMDB results when a TMDB key is set, so
// the renderer matches them to the catalogue like every other TMDB list.
// No SDK: one fetch to the Messages API. Pure parts live in aiText.js (test/ai.test.mjs).
import path from 'node:path';
import crypto from 'node:crypto';
import { dataDir, readJson, writeJson, getSettings } from './store.js';
import { tmdb } from './artwork.js';
import { slim } from './discover.js';
import {
  parseJson,
  looksEnglish,
  NAMES_SYSTEM,
  applyNameReply,
  applyEnglishNames,
  cleanSuggestions,
  claude,
  SMART_MODEL,
  CONTENT_SYSTEM,
  parseContentReply,
  ASK_SYSTEM,
  parseAskReply,
  GUIDE_MATCH_SYSTEM,
  guideMatchPrompt,
  parseGuideMatch,
} from './aiText.js';

export { applyEnglishNames };

const BATCH = 120;
const CONCURRENT = 3;
const SUGGEST_TTL = 864e5;
const PICKS_TTL = 12 * 3600e3;

// ---------- API ----------

async function settings() {
  const s = await getSettings();
  const key = (s.aiKey || '').trim();
  return { key: key && s.ai !== false ? key : null, s };
}

/** Validate a key from Settings. */
export async function testAiKey(key) {
  await claude({ key: key.trim(), system: 'Reply with OK.', prompt: 'OK?', maxTokens: 5 });
  return true;
}

// ---------- cache ----------
const cacheFile = () => path.join(dataDir(), 'ai-cache.json');
let cache = null;
let saveTimer = null;
async function loadCache() {
  cache ??= await readJson(cacheFile(), {});
  cache.names ??= {}; // provider name → English name ('' = already English)
  cache.texts ??= {}; // sha1(text) → English text
  cache.lists ??= {}; // suggestions / picks: { at, data }
  cache.content ??= {}; // title → 'animation' | 'sport' | 'live'
  return cache;
}
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJson(cacheFile(), cache).catch(() => {}), 1500);
}
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---------- English names ----------

/** { name: English } for every name already worked out (only those that changed). */
export async function englishNameMap() {
  const { key } = await settings();
  if (!key) return null;
  await loadCache();
  const out = {};
  for (const [k, v] of Object.entries(cache.names)) if (v) out[k] = v;
  return out;
}

let namesJob = null;
/**
 * Work out English names for the catalogue's films and series not done yet.
 * onProgress(doneBatches) lets the caller refresh the menus as it goes.
 * Resolves to true when anything changed.
 */
export function translateNames(cat, onProgress) {
  if (namesJob) return namesJob;
  namesJob = (async () => {
    const { key } = await settings();
    if (!key || !cat) return false;
    await loadCache();
    const todo = [...new Set([...(cat.vod?.items || []), ...(cat.series?.items || [])].map((it) => it.name).filter(Boolean))].filter(
      (n) => !(n in cache.names)
    );
    if (!todo.length) return false;
    const batches = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    let changed = false;
    let done = 0;
    const one = async (batch) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const reply = await claude({
            key,
            system: NAMES_SYSTEM,
            prompt: JSON.stringify(Object.fromEntries(batch.map((n, i) => [i, n]))),
            maxTokens: 8000,
          });
          const map = applyNameReply(batch, reply);
          if (!map) continue;
          for (const n of batch) cache.names[n] = map[n] || '';
          if (Object.keys(map).length) changed = true;
          return;
        } catch (e) {
          if (e.fatal) throw e;
          await new Promise((r) => setTimeout(r, (attempt + 1) * (e.retry ? 8000 : 2000)));
        }
      }
    };
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENT }, async () => {
        while (next < batches.length) {
          await one(batches[next++]);
          done++;
          persist();
          if (done % 15 === 0) onProgress?.(done, batches.length);
        }
      })
    );
    persist();
    return changed;
  })().finally(() => (namesJob = null));
  return namesJob;
}

// ---------- picture ----------

const contentJobs = new Map();
/**
 * 'animation' | 'sport' | 'live' for a film or series title, or null without a key
 * (or when Claude can't be reached). Asked once per title and cached.
 */
export async function classifyContent(title) {
  const t = String(title || '')
    .trim()
    .slice(0, 200);
  if (!t) return null;
  const { key } = await settings();
  if (!key) return null;
  await loadCache();
  if (cache.content[t]) return cache.content[t];
  if (!contentJobs.has(t)) {
    const job = claude({ key, system: CONTENT_SYSTEM, prompt: t, maxTokens: 30, timeoutMs: 15000 })
      .then((reply) => {
        const c = parseContentReply(reply);
        if (c) {
          cache.content[t] = c;
          persist();
        }
        return c;
      })
      .catch(() => null)
      .finally(() => contentJobs.delete(t));
    contentJobs.set(t, job);
  }
  return contentJobs.get(t);
}

// ---------- English descriptions ----------

/** A description in British English: unchanged when it already is, else translated (cached). */
export async function englishText(text) {
  const t = String(text || '').trim();
  if (!t || looksEnglish(t)) return { text: t, translated: false };
  const { key } = await settings();
  if (!key) return { text: t, translated: false };
  await loadCache();
  const h = sha(t);
  if (cache.texts[h]) return { text: cache.texts[h], translated: true };
  const out = (
    await claude({
      key,
      system: 'Translate the film or TV description into natural British English. Reply with only the translation.',
      prompt: t.slice(0, 4000),
      maxTokens: 1500,
    })
  ).trim();
  if (!out) return { text: t, translated: false };
  cache.texts[h] = out;
  persist();
  return { text: out, translated: true };
}

// ---------- suggestions and picks → TMDB results ----------

async function tmdbKey() {
  const s = await getSettings();
  const k = (s.tmdbKey || '').trim();
  return k && s.artSource !== 'off' ? k : null;
}

/** Each { title, year, type } → a TMDB result (slim) when TMDB knows it, else a bare one. */
async function resolve(list) {
  const k = await tmdbKey();
  return Promise.all(
    list.map(async (x) => {
      const bare = { id: null, title: x.title, original: '', year: x.year, overview: '', kind: x.type, reason: x.reason };
      if (!k) return bare;
      try {
        const run = (withYear) =>
          tmdb(
            x.type === 'tv' ? '/search/tv' : '/search/movie',
            {
              query: x.title,
              language: 'en-GB',
              include_adult: 'false',
              ...(withYear && x.year ? (x.type === 'tv' ? { first_air_date_year: x.year } : { year: x.year }) : {}),
            },
            k
          );
        let r = await run(true);
        if (!r?.results?.length && x.year) r = await run(false);
        const hit = r?.results?.[0];
        return hit ? { ...slim(hit), kind: x.type, reason: x.reason } : bare;
      } catch {
        return bare;
      }
    })
  );
}

async function cachedList(cacheKey, ttl, fetcher) {
  await loadCache();
  const hit = cache.lists[cacheKey];
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const data = await fetcher();
  cache.lists[cacheKey] = { at: Date.now(), data };
  // Keep the cache small: the newest 200 lists.
  const keys = Object.keys(cache.lists);
  if (keys.length > 200) for (const k of keys.sort((a, b) => cache.lists[a].at - cache.lists[b].at).slice(0, keys.length - 200)) delete cache.lists[k];
  persist();
  return data;
}

/** What the viewer probably means by `query`: TMDB-shaped results ({ results }). */
export async function suggest(query) {
  const q = String(query || '')
    .trim()
    .slice(0, 100);
  const { key } = await settings();
  if (!key || q.length < 3) return { results: [] };
  const results = await cachedList(`s:${q.toLowerCase()}`, SUGGEST_TTL, async () => {
    const reply = await claude({
      key,
      system: `You help a viewer search a UK TV box for films and TV series. The text they typed may be partial, misspelt, a description of the plot, a character, an actor or a director, or in another language.
Suggest up to 12 films or series they most likely mean, best first. Use official UK English titles.
Reply with only a JSON array: [{"title": "...", "year": 1999, "type": "movie" | "tv"}].`,
      prompt: q,
      maxTokens: 800,
    });
    return resolve(cleanSuggestions(parseJson(reply), 12));
  });
  return { results };
}

/**
 * Picks for the viewer from what they watched and favourited:
 * history / favourites: [{ title, year, kind: 'movie' | 'series' }] (newest first).
 */
export async function recommend({ history = [], favourites = [] } = {}) {
  const { key } = await settings();
  if (!key || (!history.length && !favourites.length)) return { results: [] };
  const line = (x) => `${x.title}${x.year ? ` (${x.year})` : ''} — ${x.kind === 'series' ? 'TV series' : 'film'}`;
  const prompt = [
    history.length ? `Recently watched (newest first):\n${history.slice(0, 25).map(line).join('\n')}` : '',
    favourites.length ? `Favourites:\n${favourites.slice(0, 25).map(line).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const results = await cachedList(`r:${sha(prompt)}`, PICKS_TTL, async () => {
    const reply = await claude({
      key,
      model: SMART_MODEL,
      system: `You are the recommendations engine of a UK TV box. From what the viewer watched and favourited, recommend 40 films and TV series they are likely to enjoy and have not already watched — a mix of well-known and less obvious picks, matching their taste in genre, tone and era. Use official UK English titles.
Reply with only a JSON array: [{"title": "...", "year": 2010, "type": "movie" | "tv", "reason": "under 12 words, e.g. 'Because you liked Line of Duty'"}].`,
      prompt,
      maxTokens: 4000,
      timeoutMs: 90000,
    });
    return resolve(cleanSuggestions(parseJson(reply), 40));
  });
  return { results };
}

/**
 * Ask ONYX: one spoken or typed request → one action (aiText.js parseAskReply).
 * context: { now: local ISO time, playing: short description or null }.
 * "titles" / "open" / "continue" come back with TMDB results to match against the
 * catalogue. No AI key: the words become a search.
 */
export async function ask({ query, context = {} } = {}) {
  const q = String(query || '')
    .trim()
    .slice(0, 200);
  if (!q) return { intent: 'unknown', say: 'I didn’t catch that.' };
  const { key } = await settings();
  if (!key) return { intent: 'search', query: q, noAi: true };
  let reply;
  try {
    reply = await claude({
      key,
      system: ASK_SYSTEM,
      prompt: JSON.stringify({ request: q, now: context.now || new Date().toISOString(), playing: context.playing || null }),
      maxTokens: 1200,
      timeoutMs: 30000,
    });
  } catch (e) {
    return { intent: 'search', query: q, error: String(e.message || e) };
  }
  const a = parseAskReply(reply, q);
  if (a.intent === 'titles') a.results = await resolve(a.titles);
  if (a.intent === 'open' || a.intent === 'continue') {
    a.results = await resolve([{ title: a.title, year: a.year ? String(a.year) : '', type: a.type || 'movie', reason: '' }]);
  }
  return a;
}

/**
 * "Catch me up": a spoiler-free recap of a series up to (not including) season S
 * episode E, or what a film / programme is about. → { text } ('' when unknown or no key).
 * Cached per title and point.
 */
export async function recap({ title, year = '', season = null, episode = null, kind = 'tv' } = {}) {
  const { key } = await settings();
  const t = String(title || '')
    .trim()
    .slice(0, 120);
  if (!key || !t) return { text: '' };
  const point = kind === 'tv' && season ? `S${season}E${episode || 1}` : '';
  return cachedList(`recap:${kind}:${t.toLowerCase()}:${year}:${point}`, 30 * 864e5, async () => {
    const reply = await claude({
      key,
      system: `You help a viewer on a UK TV box. Write in British English, warmly and briefly (60–110 words, one paragraph, no headings).
For a TV series with a point "SxEy": recap the story so far, up to the START of that episode — what happened before it, who matters now, what's at stake. Never reveal anything from that episode or later. For S1E1, say what the series is about without spoilers.
For a film or live programme: what it is about and why people like it, without spoilers.
If you don't know the title well enough to be accurate, reply with exactly: UNKNOWN`,
      prompt: `${kind === 'tv' ? 'TV series' : kind === 'live' ? 'Live programme' : 'Film'}: ${t}${year ? ` (${year})` : ''}${point ? `\nPoint: ${point}` : ''}`,
      maxTokens: 400,
    });
    const text = String(reply || '').trim();
    return { text: /^UNKNOWN\b/.test(text) ? '' : text.slice(0, 900) };
  }).catch(() => ({ text: '' }));
}

// ---------- TV guide ----------

/**
 * Match leftover playlist channels to guide channels: [{ id, name, cands }] →
 * { streamId: guideId | null } (null = Claude found no match). Only channels with
 * candidates are asked; never invents programme times.
 */
export async function matchGuideChannels(unmatched) {
  const { key } = await settings();
  if (!key) return null;
  const todo = (unmatched || []).filter((u) => u.cands?.length).slice(0, 240);
  const out = {};
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40);
    try {
      const reply = await claude({ key, system: GUIDE_MATCH_SYSTEM, prompt: guideMatchPrompt(batch), maxTokens: 1500, timeoutMs: 45000 });
      Object.assign(out, parseGuideMatch(reply, batch));
    } catch (e) {
      console.warn('[ai] guide match:', e.message);
      break;
    }
  }
  return out;
}

/** One sentence about a programme with no description in the guide (cached; shown marked AI). */
export async function guideBlurb({ title, channel = '' } = {}) {
  const { key } = await settings();
  const t = String(title || '')
    .trim()
    .slice(0, 120);
  if (!key || !t) return { text: '' };
  return cachedList(`blurb:${t.toLowerCase()}`, 30 * 864e5, async () => {
    const reply = await claude({
      key,
      system: `You write one-line TV guide descriptions for a UK TV box, in British English: one sentence, at most 25 words, no spoilers, no times or dates. Describe what the programme is (or the series, for an episode). If you don't know it well enough to be accurate, reply with exactly: UNKNOWN`,
      prompt: `Programme: ${t}${channel ? `\nChannel: ${channel}` : ''}`,
      maxTokens: 80,
      timeoutMs: 15000,
    });
    const text = String(reply || '').trim();
    return { text: /^UNKNOWN\b/.test(text) ? '' : text.slice(0, 220) };
  }).catch(() => ({ text: '' }));
}

export async function clearAiCache() {
  cache = { names: {}, texts: {}, lists: {} };
  await writeJson(cacheFile(), cache);
}

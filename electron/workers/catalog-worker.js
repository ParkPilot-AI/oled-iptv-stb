// Worker thread: all heavy network + JSON/XMLTV parsing happens here so neither
// the Electron main loop nor the renderer UI thread ever stalls.
import { parentPort } from 'node:worker_threads';
import {
  apiUrl,
  xmltvUrl,
  fetchJson,
  fetchWithTimeout,
  normCategories,
  normLive,
  normVod,
  normSeries,
} from '../xtream.js';
import { createXmltvParser, createEpgCollector } from '../xmltv.js';
import { guideIndex, matchChannel, bestGuide, guideOffset, shiftList, tidyTitle, isLiveTitle, programmeTag, candidateFinder } from '../epgmatch.js';
import fs from 'node:fs';
import { buildIptvMatcher, buildTvLogoMatcher, homeCountryOf, pickLogos } from '../artmatch.js';
import { fillAdultCategories } from '../adultfetch.js';

const IPTV_ORG = process.env.IPTV_ORG_API || 'https://iptv-org.github.io/api';

/**
 * Channel logos and genre hints. Logos: official 512 px PNGs from tv-logo/tv-logos
 * first, then iptv-org. Genre hints: the iptv-org channel categories.
 * items: [{id, name, epg}] → { map: {id: url}, cats: {id: [..]}, home, … }
 */
async function matchLogos(items, post) {
  post({ stage: 'logos' });
  let tvl = null;
  try {
    tvl = JSON.parse(fs.readFileSync(new URL('../data/tvlogos.json', import.meta.url), 'utf8'));
  } catch {}
  const [channels, logos] = await Promise.all([
    fetchJson(`${IPTV_ORG}/channels.json`, { timeoutMs: 120000 }).catch(() => []),
    fetchJson(`${IPTV_ORG}/logos.json`, { timeoutMs: 120000 }).catch(() => []),
  ]);
  const home = homeCountryOf(items);
  const official = tvl ? buildTvLogoMatcher(tvl, home) : () => null;
  const iptv = buildIptvMatcher(channels);
  const logoBy = pickLogos(logos);
  const map = {};
  const cats = {};
  let hits = 0;
  for (const it of items) {
    const ch = iptv(it);
    const url = official(it) || (ch && logoBy.get(ch.id)?.url) || null;
    if (url) {
      map[it.id] = url;
      hits++;
    }
    if (ch?.categories?.length) cats[it.id] = ch.categories;
  }
  return { v: 2, map, cats, home, hits, total: items.length, fetchedAt: Date.now() };
}

async function loadCatalog(creds, post) {
  const get = (action) => fetchJson(apiUrl(creds, action), { timeoutMs: 120000 });
  post({ stage: 'categories' });
  const [liveCats, vodCats, seriesCats] = await Promise.all([
    get('get_live_categories'),
    get('get_vod_categories'),
    get('get_series_categories'),
  ]);
  post({ stage: 'streams' });
  // Fetch big lists sequentially-ish to avoid hammering weak panels; live first.
  const live = normLive(await get('get_live_streams'));
  post({ stage: 'movies', live: live.length });
  const [vod, series] = await Promise.all([get('get_vod_streams'), get('get_series')]);
  const out = {
    live: { categories: normCategories(liveCats), items: live },
    vod: { categories: normCategories(vodCats), items: normVod(vod) },
    series: { categories: normCategories(seriesCats), items: normSeries(series) },
    fetchedAt: Date.now(),
  };
  // Many panels leave adult categories out of the full lists and only give their
  // titles when the category is asked for by itself: fetch those (best effort).
  post({ stage: 'adult' });
  await fillAdultCategories(creds, out.vod, 'get_vod_streams', normVod, fetchJson);
  await fillAdultCategories(creds, out.series, 'get_series', normSeries, fetchJson);
  return out;
}


/** Stream one XMLTV document (gzip sniffed) into a parser; returns bytes read. */
async function streamXmltv(url, parser, onBytes) {
  const res = await fetchWithTimeout(url, { timeoutMs: 300000 });
  if (!res.ok) throw new Error(`Guide ${res.status}`);
  // Some panels serve a raw .gz file without Content-Encoding; sniff magic bytes.
  const reader = res.body.getReader();
  const first = await reader.read();
  let stream = new ReadableStream({
    start(c) {
      if (!first.done) c.enqueue(first.value);
    },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (r) => reader.cancel(r),
  });
  if (!first.done && first.value[0] === 0x1f && first.value[1] === 0x8b) {
    stream = stream.pipeThrough(new DecompressionStream('gzip'));
  }
  const decoder = new TextDecoder('utf-8');
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    parser.push(decoder.decode(chunk, { stream: true }));
    onBytes?.(bytes);
  }
  parser.push(decoder.decode());
  return bytes;
}

/**
 * The TV guide from the provider plus any extra sources (e.g. Freeview), with
 * playlist channels matched to guide channels by id or name, the best guide
 * chosen per channel, and guides that run early or late put right.
 *
 * options: { wanted, items: [{id, name, epg}], overrides, ai, region,
 *            sources: [{ url, name, preferred }], pastHours, futureHours }
 * → { index, assign: {streamId: key}, unmatched: [{id, name, cands}], offsets,
 *     sources: [{name, channels, kept, error}], guideChannels, parsed, kept, fetchedAt }
 * Keys: provider guide ids as they are; extra sources as "s<n>:<id>".
 */
async function loadEpg(creds, opts, post) {
  const { wanted, items = [], overrides = {}, ai = {}, region, sources = [], pastHours = 3, futureHours = 36 } = opts;
  const now = Date.now();
  const all = [{ url: xmltvUrl(creds), name: 'Provider', prefix: '' }, ...sources.map((s, i) => ({ ...s, prefix: `s${i + 1}:` }))];
  const results = [];
  let parsed = 0;
  let kept = 0;
  let mb = 0;
  for (const src of all) {
    const chans = [];
    let collector = null;
    let gi = null;
    const start = () => {
      gi = guideIndex(chans);
      const want = new Set((wanted || []).map((w) => String(w).toLowerCase()));
      if (chans.length) for (const it of items) {
        const k = matchChannel(it, gi, { overrides: src.prefix ? {} : overrides, ai: src.prefix ? {} : ai, region });
        if (k) want.add(k);
      }
      collector = createEpgCollector({ from: now - pastHours * 3600e3, to: now + futureHours * 3600e3, wanted: want.size ? want : null });
    };
    const parser = createXmltvParser(
      (p) => {
        if (!collector) start();
        p.live = isLiveTitle(p.title);
        p.title = tidyTitle(p.title);
        p.tag = programmeTag(p.categories, p.title);
        collector.onProgramme(p);
      },
      (c) => chans.push(c)
    );
    try {
      let last = 0;
      await streamXmltv(src.url, parser, (b) => {
        if (b - last > 8 * 1024 * 1024) {
          last = b;
          post({ stage: 'epg', mb: mb + Math.round(b / 1048576), source: src.name });
        }
      });
      parsed += parser.end();
      if (!collector) start();
      const r = collector.finish();
      kept += r.kept;
      mb += Math.round(last / 1048576);
      results.push({ src, chans, gi, index: r.index, kept: r.kept });
    } catch (e) {
      if (!src.prefix) throw e; // the provider guide is required; extras are best-effort
      results.push({ src, chans: [], gi: guideIndex([]), index: {}, kept: 0, error: e.message });
    }
  }

  // One index, with extra-source keys prefixed.
  const index = Object.create(null);
  for (const r of results) for (const k in r.index) index[r.src.prefix + k] = r.index[k];

  const assign = {};
  const offsets = {};
  const unmatched = [];
  for (const it of items) {
    const sid = String(it.id);
    const cands = results.map((r) => {
      const k = r.chans.length || !r.src.prefix ? matchChannel(it, r.gi, r.src.prefix ? { region } : { overrides, ai, region }) : null;
      // A provider guide without a channel list can still match by the playlist's own id.
      const key = k ? r.src.prefix + k : !r.src.prefix && it.epg && index[String(it.epg).toLowerCase()] ? String(it.epg).toLowerCase() : null;
      return { key, list: key ? index[key] : null, preferred: !!r.src.preferred };
    });
    // A manual choice wins outright.
    const o = overrides[sid] && String(overrides[sid]).toLowerCase();
    let key = o && index[o] ? o : bestGuide(cands, now);
    // A provider guide that runs early/late against an accurate source: shift it.
    const provKey = cands[0].key;
    const ref = cands.find((c) => c.preferred && c.list?.length);
    if (provKey && ref && !(provKey in offsets)) {
      const off = guideOffset(index[provKey], ref.list);
      offsets[provKey] = off || 0;
      if (off) index[provKey] = shiftList(index[provKey], off);
    }
    if (key) {
      if (key !== String(it.epg || '').toLowerCase()) assign[sid] = key;
    } else if (unmatched.length < 600) unmatched.push({ id: it.id, name: it.name });
  }
  for (const k in offsets) if (!offsets[k]) delete offsets[k];

  // Likely guide channels for the leftovers (for Claude and the manual picker).
  const pool = results.flatMap((r) => r.chans.map((c) => ({ ...c, id: r.src.prefix + c.id })));
  const finder = candidateFinder(pool);
  for (const u of unmatched) u.cands = finder(u.name, 6);

  return {
    index,
    assign,
    offsets,
    unmatched,
    sources: results.map((r) => ({ name: r.src.name, channels: r.chans.length, kept: r.kept, error: r.error || null })),
    guideChannels: pool.map((c) => [c.id.toLowerCase(), c.names?.[0] || c.id]),
    parsed,
    kept,
    fetchedAt: Date.now(),
  };
}

parentPort.on('message', async (msg) => {
  const post = (progress) => parentPort.postMessage({ id: msg.id, progress });
  try {
    let result;
    if (msg.type === 'catalog') result = await loadCatalog(msg.creds, post);
    else if (msg.type === 'epg') result = await loadEpg(msg.creds, msg.options || {}, post);
    else if (msg.type === 'logos') result = await matchLogos(msg.items || [], post);
    else throw new Error(`Unknown job ${msg.type}`);
    parentPort.postMessage({ id: msg.id, ok: true, result });
  } catch (err) {
    parentPort.postMessage({ id: msg.id, ok: false, error: String(err?.message || err) });
  }
});

// Upscaling "AI (adaptive)" (Settings → Picture → Upscaling): per stream, the upscaler
// is picked from what the stream really is (mpv's video-params: size, HDR, frame rate)
// and what's in it (live action, animation or sport). Live action is upscaled by
// FSRCNNX and animation by Anime4K: small neural networks that run as mpv shaders on
// the graphics chip. When they drop frames, playback steps down a rung (lighter
// network, then the classic scalers) and that's remembered for streams like it.
// Pure (tested in test/upscale.test.mjs); the player and ai.js do the I/O.
import path from 'node:path';

// Shader sets in resources/shaders (see its README for sources and licences).
const SHADERS = {
  fsrcnnx16: ['FSRCNNX_x2_16-0-4-1.glsl'],
  fsrcnnx8: ['FSRCNNX_x2_8-0-4-1.glsl'],
  a4kM: ['Anime4K_Clamp_Highlights.glsl', 'Anime4K_Restore_CNN_M.glsl', 'Anime4K_Upscale_CNN_x2_M.glsl'],
  a4kS: ['Anime4K_Clamp_Highlights.glsl', 'Anime4K_Restore_CNN_S.glsl', 'Anime4K_Upscale_CNN_x2_S.glsl'],
};
export const SHADER_FILES = [...new Set(Object.values(SHADERS).flat())];

/**
 * Rungs, best first. scale is mpv's scaler for what the network leaves (SD → 4K is
 * more than its 2×) and for the chroma; cost is GPU time per 1080p → 4K frame on an
 * NVIDIA T1200 (ffmpeg libplacebo, 2026-12), only used to choose where to start.
 */
export const RUNGS = {
  fsrcnnx16: { shaders: 'fsrcnnx16', scale: 'ewa_lanczossharp', label: 'AI: FSRCNNX (large)', costMs: 34 },
  fsrcnnx8: { shaders: 'fsrcnnx8', scale: 'ewa_lanczossharp', label: 'AI: FSRCNNX', costMs: 12 },
  a4kM: { shaders: 'a4kM', scale: 'ewa_lanczossharp', label: 'AI: Anime4K', costMs: 14 },
  a4kS: { shaders: 'a4kS', scale: 'ewa_lanczossharp', label: 'AI: Anime4K (light)', costMs: 8 },
  lanczos: { shaders: null, scale: 'ewa_lanczossharp', label: 'High quality (Lanczos)', costMs: 4 },
  spline: { shaders: null, scale: 'spline36', label: 'Standard (spline36)', costMs: 0 },
};

const LADDERS = {
  live: ['fsrcnnx16', 'fsrcnnx8', 'lanczos', 'spline'],
  sport: ['fsrcnnx8', 'lanczos', 'spline'],
  animation: ['a4kM', 'a4kS', 'lanczos', 'spline'],
};
export const CONTENT_LABEL = { live: 'live action', sport: 'sport', animation: 'animation' };

/** 4K sources aren't upscaled at all on a 4K TV (the shaders' own WHEN checks agree). */
export const NATIVE_HEIGHT = 1800;
/** Share of a frame's time the upscaler may use, leaving room for decoding, HDR and the desktop. */
const BUDGET = 0.7;

/** mpv video-params → what the stream really is. */
export function sourceInfo({ width, height, gamma, fps } = {}) {
  const h = Number(height) || 0;
  const w = Number(width) || 0;
  const hdr = gamma === 'pq' ? 'HDR10' : gamma === 'hlg' ? 'HLG' : null;
  // By width as well: 1920×800 (cinemascope) is still 1080p.
  const tier = h >= NATIVE_HEIGHT || w >= 3200 ? '4K' : h >= 900 || w >= 1700 ? '1080p' : h >= 650 || w >= 1200 ? '720p' : h ? 'SD' : null;
  return { tier, hdr, height: h, fps: Number(fps) || 0, label: tier ? [tier, hdr || 'SDR'].join(' ') : null };
}

/**
 * Providers' "4K", "UHD" and "HDR" tags against what the stream really is.
 * Returns a note when they don't match ("Labelled 4K, actually 1080p"), else null.
 */
export function labelCheck(name, src) {
  if (!src?.tier) return null;
  const n = String(name || '');
  const says4k = /(?:^|[^a-z0-9])(?:4k|uhd|2160p?)(?:[^a-z0-9]|$)/i.test(n);
  const saysHdr = /(?:^|[^a-z0-9])(?:hdr10\+?|hdr|hlg|dolby ?vision|dv)(?:[^a-z0-9]|$)/i.test(n);
  const wrong = [];
  if (says4k && src.tier !== '4K') wrong.push(['4K', src.tier]);
  if (saysHdr && !src.hdr) wrong.push(['HDR', 'SDR']);
  if (!wrong.length) return null;
  return `Labelled ${wrong.map((x) => x[0]).join(' ')}, actually ${wrong.map((x) => x[1]).join(' ')}`;
}

const ANIMATION_HINT = /\b(anime|animated|animation|cartoons?|pixar|ghibli|dreamworks animation|toons?)\b/i;

/**
 * What's in it, from what's known without asking anyone: live channels by their
 * genre (Kids → animation, Sports → sport), anything with "anime"/"animated" in its
 * name. null = not sure (films and episodes: Claude is asked, see ai.js).
 */
export function contentHint(item = {}) {
  const text = [item.seriesName, item.name, item.genre && item.kind !== 'live' ? item.genre : ''].filter(Boolean).join(' | ');
  if (ANIMATION_HINT.test(text)) return 'animation';
  if (item.kind === 'live') return item.genre === 'kids' ? 'animation' : item.genre === 'sports' ? 'sport' : 'live';
  return null;
}

/** Bucket for remembering step-downs: same content, size and frame-rate class. */
export function perfKey(content, src) {
  const fps = src.fps > 40 ? 'hfr' : 'sfr';
  return `${content}|${src.tier}|${src.hdr ? 'hdr' : 'sdr'}|${fps}`;
}

/**
 * The rung to use. learned: { [perfKey]: rung name } from earlier step-downs.
 * Returns { rung, name, reason } — rung is null for native 4K (no upscaling needed).
 */
export function chooseRung({ src, content = 'live', hw = {}, learned = {} }) {
  if (!src?.tier) return null;
  if (src.tier === '4K') return { name: 'native', rung: null, reason: 'native 4K' };
  const ladder = LADDERS[content] || LADDERS.live;
  // Low-power boxes (hardware.js) can't run the networks at 4K.
  if (hw.lowPower) return { name: 'spline', rung: RUNGS.spline, reason: 'low-power box' };
  const known = learned[perfKey(content, src)];
  if (known && ladder.includes(known)) return { name: known, rung: RUNGS[known], reason: 'learned from dropped frames' };
  const frameMs = 1000 / (src.fps > 0 ? src.fps : 30);
  // Smaller sources cost less per frame (the network runs on the source picture).
  const sizeFactor = Math.min(1, Math.max(0.35, src.height / 1080));
  const name = ladder.find((n) => RUNGS[n].costMs * sizeFactor <= frameMs * BUDGET) || ladder.at(-1);
  return { name, rung: RUNGS[name], reason: `${CONTENT_LABEL[content] || content}, ${Math.round(src.fps || 0) || '?'} fps` };
}

/** The next lighter rung after name for this content, or null at the bottom. */
export function stepDown(content, name) {
  const ladder = LADDERS[content] || LADDERS.live;
  const i = ladder.indexOf(name);
  return i >= 0 && i < ladder.length - 1 ? ladder[i + 1] : null;
}

/**
 * mpv properties for a choice. shaderDir: folder with the .glsl files (glsl-shaders
 * is sent as a JSON array: no path-separator worries). Debanding goes on for
 * SD and 720p, whose low bitrates band most and which the networks would sharpen.
 */
export function rungProps(choice, { shaderDir, src = {}, deband = false } = {}) {
  const rung = choice?.rung;
  const files = rung?.shaders && shaderDir ? SHADERS[rung.shaders].map((f) => path.join(shaderDir, f)) : [];
  return {
    scale: rung?.scale || 'spline36',
    'glsl-shaders': files,
    deband: !!deband || src.tier === 'SD' || src.tier === '720p',
  };
}

/**
 * Dropped-frame watch: samples are { t (ms), drops (mpv frame-drop-count), playing }.
 * Steps down when more than `limit` frames dropped within the last `windowMs` of
 * steady playback (paused, buffering and the first seconds after a change don't count).
 */
export function tooManyDrops(samples, { windowMs = 10000, limit = 8 } = {}) {
  const live = samples.filter((s) => s.playing);
  if (live.length < 2) return false;
  const last = live.at(-1);
  const first = live.find((s) => last.t - s.t <= windowMs) || live[0];
  return last.drops - first.drops > limit;
}

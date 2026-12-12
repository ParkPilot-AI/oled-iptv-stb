// Pure parts of Skip Intro (electron/segments.js): parsing the two intro databases,
// sanity checks against the episode's length, merging, and learning from a skip.
// No Electron or network imports, so tests and every platform can use them.

const sec = (ms) => (ms == null ? null : Number(ms) / 1000);

/** TheIntroDB /media JSON → { intro, recap, credits } (seconds; null where unknown). */
export function parseTheIntroDb(j) {
  if (!j || typeof j !== 'object') return null;
  const first = (arr) => {
    const a = Array.isArray(arr) ? arr : arr ? [arr] : [];
    const s = a.find((x) => x && (x.start_ms != null || x.end_ms != null));
    return s ? { start: sec(s.start_ms) ?? 0, end: sec(s.end_ms) } : null;
  };
  const out = { intro: first(j.intro), recap: first(j.recap), credits: first(j.credits) };
  return out.intro || out.recap || out.credits ? out : null;
}

/** IntroDB /segments JSON → { intro, recap, credits } (seconds; null where unknown). */
export function parseIntroDb(j) {
  if (!j || typeof j !== 'object') return null;
  const seg = (s) => {
    if (!s) return null;
    const start = s.start_sec ?? sec(s.start_ms);
    const end = s.end_sec ?? sec(s.end_ms);
    return start == null && end == null ? null : { start: Number(start) || 0, end: end == null ? null : Number(end) };
  };
  const out = { intro: j.no_intro ? null : seg(j.intro), recap: j.no_recap ? null : seg(j.recap), credits: j.no_outro ? null : seg(j.outro) };
  return out.intro || out.recap || out.credits ? out : null;
}

/**
 * Keep only timings that make sense for an episode `dur` seconds long:
 *   intro / recap: within the first 40 % (max 10 min), 5 s – 4 min (recap 5 min) long;
 *   credits: start in the last 40 %, at least 20 s before the end.
 * Unknown length (live-ish or not loaded): intro/recap kept on their own merits,
 * credits dropped (they're relative to the end).
 */
export function fitSegments(seg, dur) {
  if (!seg) return null;
  const d = Number(dur) > 0 ? Number(dur) : null;
  const span = (s, maxLen) => {
    if (!s || s.end == null) return null;
    const start = Math.max(0, s.start || 0);
    const len = s.end - start;
    if (!(len >= 5 && len <= maxLen)) return null;
    if (d && s.end > Math.min(d * 0.4, 600)) return null;
    return { start, end: s.end };
  };
  const credits = (() => {
    const c = seg.credits;
    if (!c || !d || c.start == null) return null;
    if (c.start < d * 0.6 || c.start > d - 20) return null;
    return { start: c.start, end: c.end == null || c.end > d ? d : c.end };
  })();
  const out = { intro: span(seg.intro, 240), recap: span(seg.recap, 300), credits };
  return out.intro || out.recap || out.credits ? out : null;
}

/** First source's value per segment type, the next source filling the gaps. */
export function mergeSegments(...list) {
  const out = { intro: null, recap: null, credits: null, source: null };
  for (const s of list) {
    if (!s) continue;
    for (const k of ['intro', 'recap', 'credits']) if (!out[k] && s[k]) out[k] = s[k];
    out.source ??= s.source || null;
  }
  return out.intro || out.recap || out.credits ? out : null;
}

/**
 * A forward jump that looks like skipping an intro: in the first 6 minutes of an
 * episode, 20 s – 3 min forward. → { start, end } to remember, or null.
 */
export function introFromSkip(fromPos, seconds, dur) {
  if (!(fromPos >= 0) || !(seconds >= 20 && seconds <= 180)) return null;
  if (fromPos > 360) return null;
  if (dur > 0 && fromPos + seconds > dur * 0.4) return null;
  return { start: Math.round(fromPos), end: Math.round(fromPos + seconds) };
}

/** Which segment the position is in (for the button): 'intro' | 'recap' | null. */
export function activeSegment(segments, pos) {
  if (!segments || !(pos >= 0)) return null;
  for (const k of ['recap', 'intro']) {
    const s = segments[k];
    // Offered from its start until 3 s before its end.
    if (s && pos >= s.start && pos < s.end - 3) return k;
  }
  return null;
}

// Remembered audio / subtitle choices: what you pick in the player's Audio &
// subtitles menu carries over to the next channel or episode (and the next time
// ONYX starts) — language, and surround or stereo — until you change the
// language settings. Pure helpers; electron/player.js keeps and saves the memory.

const norm = (l) => {
  const s = String(l || '').toLowerCase();
  // ISO 639-2 → 639-1 for the common ones, so "eng" and "en" match.
  return (
    {
      eng: 'en',
      spa: 'es',
      fre: 'fr',
      fra: 'fr',
      ger: 'de',
      deu: 'de',
      ita: 'it',
      por: 'pt',
      dut: 'nl',
      nld: 'nl',
      pol: 'pl',
      tur: 'tr',
      ara: 'ar',
      hin: 'hi',
      rus: 'ru',
      jpn: 'ja',
      kor: 'ko',
      chi: 'zh',
      zho: 'zh',
    }[s] || s
  );
};
const chans = (t) => Number(t?.['demux-channel-count'] || t?.['audio-channels'] || 0);

/** The audio track with this id → { lang, surround } to remember (null if unknown). */
export function audioMemory(trackList, id) {
  const t = (trackList || []).find((x) => x.type === 'audio' && x.id === id);
  if (!t) return null;
  const ch = chans(t);
  return { lang: norm(t.lang) || null, surround: ch ? ch > 2 : null };
}

/** The subtitle choice (id, or null for off) → { off } or { lang }. */
export function subMemory(trackList, id) {
  if (id == null || id === 'no') return { off: true };
  const t = (trackList || []).find((x) => x.type === 'sub' && x.id === id);
  return t ? { lang: norm(t.lang) || null, off: false } : null;
}

/** Best audio track for a remembered choice: same language first, then surround/stereo. */
export function pickRememberedAudio(trackList, mem) {
  const list = (trackList || []).filter((t) => t.type === 'audio');
  if (!mem || list.length < 2) return null;
  const score = (t) => {
    let s = 0;
    if (mem.lang && norm(t.lang) === mem.lang) s += 10;
    const ch = chans(t);
    if (mem.surround != null && ch) s += ch > 2 === mem.surround ? 3 : 0;
    if (/commentary/i.test(t.title || '')) s -= 5;
    return s;
  };
  const best = list.reduce((a, b) => (score(b) > score(a) ? b : a));
  if (score(best) <= 0) return null;
  const cur = list.find((t) => t.selected);
  return cur && score(cur) >= score(best) ? null : best.id;
}

/** Subtitle id for a remembered choice: 'no' for off, a track id, or null (no opinion). */
export function pickRememberedSub(trackList, mem) {
  if (!mem) return null;
  if (mem.off) return 'no';
  if (!mem.lang) return null;
  const t =
    (trackList || []).find((x) => x.type === 'sub' && norm(x.lang) === mem.lang && !x.forced) ||
    (trackList || []).find((x) => x.type === 'sub' && norm(x.lang) === mem.lang);
  return t ? t.id : null;
}

/** Settings that, when changed, mean "forget what I picked in the player". */
export const languageKey = (settings) => [settings?.audioLang, settings?.subMode, settings?.subLang].join('|');

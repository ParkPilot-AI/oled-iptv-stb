// Stream badges and health for the player overlay (src/osd), from the state the
// player broadcasts. Pure, shared by the desktop/box and Android builds.

/** Video and audio badges: ['4K', 'HDR10', '50fps', '5.1 Surround']. */
export function streamBadges(info = {}) {
  const out = [];
  const w = Number(info.width) || 0;
  const h = Number(info.height) || 0;
  if (w || h) {
    // By width as well as height: 3840×1600 scope films are still 4K.
    if (w >= 3200 || h >= 2000) out.push('4K');
    else if (w >= 2200 || h >= 1300) out.push('1440p');
    else if (w >= 1700 || h >= 1000) out.push('1080p');
    else if (w >= 1200 || h >= 700) out.push('720p');
    else out.push('SD');
  }
  if (/dolby\s*vision/i.test(info.vcodec || '')) out.push('Dolby Vision');
  else if (info.gamma === 'pq') out.push('HDR10');
  else if (info.gamma === 'hlg') out.push('HLG');
  const fps = Number(info.fps) || 0;
  if (fps >= 47) out.push(`${Math.round(fps)}fps`);
  const ch = String(info.channels || '').toLowerCase();
  if (/7\.1|8ch/.test(ch)) out.push('7.1 Surround');
  else if (/5\.1|6ch/.test(ch)) out.push('5.1 Surround');
  else if (/stereo|2ch/.test(ch)) out.push('Stereo');
  else if (/mono|1ch/.test(ch)) out.push('Mono');
  return out;
}

/**
 * How the stream is doing: { level: 'good' | 'weak' | 'reconnecting' | 'down', label }.
 * Weak: playing but little buffered (live TV under 2 s, films under 5 s).
 */
export function streamHealth(st) {
  if (!st) return null;
  if (st.error) return { level: 'down', label: 'Stream unavailable' };
  if (st.reconnect) return { level: 'reconnecting', label: `Reconnecting… (${st.reconnect.attempt}/${st.reconnect.of})` };
  if (st.buffering) return { level: 'weak', label: 'Buffering' };
  const low = st.kind === 'live' ? 2 : 5;
  const cache = Number(st.cacheSecs);
  if (Number.isFinite(cache) && cache > 0 && cache < low) return { level: 'weak', label: 'Weak connection' };
  return { level: 'good', label: 'Good connection' };
}

// TV mode helpers for Classic (X11, via xrandr): reading the current mode, and
// matching the refresh rate to a film's frame rate.

/**
 * Parse `xrandr --query`. Returns the first connected output:
 * { output, current: { mode, rate }, modes: [{ mode, rates: [number] }] } or null.
 */
export function parseXrandr(text) {
  const lines = String(text || '').split('\n');
  let out = null;
  for (const line of lines) {
    const head = /^(\S+) connected\b/.exec(line);
    if (head) {
      if (out) break; // first connected output only
      out = { output: head[1], current: null, modes: [] };
      continue;
    }
    if (!out) continue;
    if (/^\S/.test(line)) {
      if (out.modes.length) break; // next output
      continue;
    }
    const m = /^\s+(\d+x\d+)(i?)\s+(.*)$/.exec(line);
    if (!m || m[2]) continue; // skip interlaced modes
    const rates = [];
    for (const r of m[3].matchAll(/([\d.]+)([*+ ]*)/g)) {
      const rate = Number(r[1]);
      if (!rate) continue;
      rates.push(rate);
      if (r[2].includes('*')) out.current = { mode: m[1], rate };
    }
    out.modes.push({ mode: m[1], rates });
  }
  return out;
}

/** xrandr arguments to go back to the mode in use before. */
export function argsToRestore(info) {
  if (!info?.current) return null;
  return ['--output', info.output, '--mode', info.current.mode, '--rate', info.current.rate.toFixed(2)];
}

// ---------- Match frame rate (films at 24p) ----------
// A 23.976 fps film on a 60 Hz TV can't show every frame for the same time, so
// slow pans judder. While a film or episode plays, the TV's refresh rate (same
// resolution) is switched to one the film divides evenly into, then put back.

/** How well a refresh rate suits a frame rate: 0 = perfect, larger = worse, Infinity = unusable. */
export function rateMismatch(rate, fps) {
  if (!rate || !fps) return Infinity;
  const k = Math.round(rate / fps);
  if (k < 1 || k > 3) return Infinity;
  const err = Math.abs(rate - k * fps); // Hz off from an exact multiple
  return err > 0.06 ? Infinity : err + (k - 1) * 0.001; // prefer 1×, then 2×
}

/** xrandr arguments for the best rate for `fps` at the current resolution, or null to stay. */
export function argsForRate(info, fps) {
  if (!info?.current || !fps) return null;
  const mode = info.modes.find((m) => m.mode === info.current.mode);
  if (!mode) return null;
  const here = rateMismatch(info.current.rate, fps);
  let best = null;
  for (const r of mode.rates) {
    const e = rateMismatch(r, fps);
    if (e < (best?.e ?? Infinity)) best = { r, e };
  }
  if (!best || best.e >= here - 0.0005) return null; // nothing better than now
  if (here < 0.005) return null; // already exact
  return ['--output', info.output, '--mode', info.current.mode, '--rate', best.r.toFixed(2)];
}

/**
 * createRateMatcher({ exec }): match(fps) switches the TV to suit a film (remembering
 * the rate before the first switch); restore() puts it back.
 */
export function createRateMatcher({ exec, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let saved = null;
  let busy = Promise.resolve();
  const queue = (fn) => (busy = busy.then(fn, fn));
  return {
    match: (fps) =>
      queue(async () => {
        const q = await exec('xrandr', ['--query']).catch(() => null);
        const info = q?.code === 0 ? parseXrandr(q.stdout) : null;
        const args = argsForRate(info, fps);
        if (!args) return false;
        const r = await exec('xrandr', args).catch(() => null);
        if (r?.code !== 0) return false;
        saved ||= info;
        await settle(1200); // the TV re-syncs
        return true;
      }),
    restore: () =>
      queue(async () => {
        const args = argsToRestore(saved);
        saved = null;
        if (!args) return false;
        const r = await exec('xrandr', args).catch(() => null);
        return r?.code === 0;
      }),
    get switched() {
      return !!saved;
    },
  };
}

// Screen resolution switching for Games (X11, via xrandr): GeForce NOW's web player
// can run with the TV at 1080p — lighter on the box's graphics than drawing a 4K
// desktop, and the TV upscales — then the TV goes back to its usual mode on exit.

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

/** xrandr arguments to switch to 1920×1080 (60 Hz preferred), or null if not needed/available. */
export function argsFor1080(info) {
  if (!info?.current) return null;
  if (info.current.mode === '1920x1080') return null; // already 1080p
  const m = info.modes.find((x) => x.mode === '1920x1080');
  if (!m) return null;
  const rate = m.rates.find((r) => Math.abs(r - 60) < 0.1) ?? m.rates.find((r) => Math.abs(r - 59.94) < 0.1) ?? m.rates[0];
  return ['--output', info.output, '--mode', '1920x1080', ...(rate ? ['--rate', rate.toFixed(2)] : [])];
}

/** xrandr arguments to go back to the mode in use before. */
export function argsToRestore(info) {
  if (!info?.current) return null;
  return ['--output', info.output, '--mode', info.current.mode, '--rate', info.current.rate.toFixed(2)];
}

/**
 * createResolutionSwitcher({ exec(cmd,args) → Promise<{code, stdout}> }):
 * to1080() remembers the current mode and switches; restore() switches back.
 */
export function createResolutionSwitcher({ exec, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let saved = null;
  return {
    async to1080() {
      const q = await exec('xrandr', ['--query']).catch(() => null);
      const info = q?.code === 0 ? parseXrandr(q.stdout) : null;
      const args = argsFor1080(info);
      if (!args) return false;
      const r = await exec('xrandr', args).catch(() => null);
      if (r?.code !== 0) return false;
      saved = info;
      await settle(1500); // the TV re-syncs to the new mode
      return true;
    },
    async restore() {
      const args = argsToRestore(saved);
      saved = null;
      if (!args) return false;
      const r = await exec('xrandr', args).catch(() => null);
      await settle(1000);
      return r?.code === 0;
    },
  };
}

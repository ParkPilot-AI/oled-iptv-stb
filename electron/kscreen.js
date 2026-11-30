// Display control in the Wayland session (KWin), via kscreen-doctor — the Wayland
// counterpart of display.js (xrandr). One output (the TV); all changes for a title
// go in ONE kscreen-doctor call so the TV re-syncs once:
//   • films: refresh rate to suit the frame rate (same rules as display.js) and,
//     for HDR10/HLG films, the TV's HDR mode on;
//   • Games: 1920×1080 @ 60 Hz while GeForce NOW runs;
//   • afterwards: back to the mode (and SDR) it had before.
// Pure helpers are unit-tested (test/wayland.test.mjs).
import { rateMismatch } from './display.js';

/** `kscreen-doctor -j` → the TV: { name, current: {id, w, h, rate}, modes: [{id, w, h, rate}] } or null. */
export function parseKscreen(json) {
  let cfg;
  try {
    cfg = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return null;
  }
  const outs = (cfg?.outputs || []).filter((o) => o.connected !== false);
  const o = outs.find((x) => x.enabled) || outs[0];
  if (!o?.name) return null;
  const modes = (o.modes || []).map((m) => ({
    id: String(m.id),
    w: Number(m.size?.width) || 0,
    h: Number(m.size?.height) || 0,
    rate: Number(m.refreshRate ?? m.refresh_rate) || 0,
  }));
  const current = modes.find((m) => m.id === String(o.currentModeId)) || null;
  return { name: o.name, current, modes };
}

/** The mode at the current resolution whose rate best suits `fps` (null: stay). */
export function modeForRate(info, fps) {
  if (!info?.current || !fps) return null;
  const here = rateMismatch(info.current.rate, fps);
  if (here < 0.005) return null;
  let best = null;
  for (const m of info.modes) {
    if (m.w !== info.current.w || m.h !== info.current.h) continue;
    const e = rateMismatch(m.rate, fps);
    if (e < (best?.e ?? Infinity)) best = { m, e };
  }
  return best && best.e < here - 0.0005 ? best.m : null;
}

/** 1920×1080 at (closest to) 60 Hz, or null when already 1080p / not offered. */
export function modeFor1080(info) {
  if (!info?.current || (info.current.w === 1920 && info.current.h === 1080)) return null;
  const fhd = info.modes.filter((m) => m.w === 1920 && m.h === 1080);
  return fhd.sort((a, b) => Math.abs(a.rate - 60) - Math.abs(b.rate - 60))[0] || null;
}

/** kscreen-doctor arguments for a film: { mode?, hdr? } → [] when nothing to change. */
export function filmArgs(name, { mode = null, hdr = false } = {}) {
  const args = [];
  if (mode) args.push(`output.${name}.mode.${mode.id}`);
  if (hdr) args.push(`output.${name}.hdr.enable`, `output.${name}.wcg.enable`);
  return args;
}

/** Back to how the TV was: its mode, and SDR if we turned HDR on. */
export function restoreArgs(saved) {
  if (!saved) return [];
  const a = [];
  if (saved.mode) a.push(`output.${saved.name}.mode.${saved.mode.id}`);
  if (saved.hdr) a.push(`output.${saved.name}.hdr.disable`, `output.${saved.name}.wcg.disable`);
  return a;
}

/**
 * createKscreenDisplay({ exec }): the same calls main.js makes on X11 —
 * adapt({fps, hdr}) / restoreFilm() for films, to1080() / restore() for Games —
 * plus dpms(on).
 */
export function createKscreenDisplay({ exec, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let film = null; // { name, mode, hdr } as it was before the film
  let games = null;
  let busy = Promise.resolve();
  const queue = (fn) => (busy = busy.then(fn, fn));
  const query = async () => {
    const q = await exec('kscreen-doctor', ['-j']).catch(() => null);
    return q?.code === 0 ? parseKscreen(q.stdout) : null;
  };
  const apply = async (args) => {
    if (!args.length) return false;
    const r = await exec('kscreen-doctor', args).catch(() => null);
    return r?.code === 0;
  };
  return {
    adapt: ({ fps, hdr = false } = {}) =>
      queue(async () => {
        const info = await query();
        if (!info) return false;
        const mode = modeForRate(info, fps);
        const wantHdr = !!hdr && !film?.hdr;
        const args = filmArgs(info.name, { mode, hdr: wantHdr });
        if (!(await apply(args))) return false;
        film = { name: info.name, mode: film?.mode || (mode ? info.current : null), hdr: film?.hdr || wantHdr };
        await settle(1500); // the TV re-syncs
        return true;
      }),
    restoreFilm: () =>
      queue(async () => {
        const args = restoreArgs(film);
        film = null;
        return apply(args);
      }),
    get switched() {
      return !!film;
    },
    to1080: () =>
      queue(async () => {
        const info = await query();
        const mode = modeFor1080(info);
        if (!mode || !(await apply([`output.${info.name}.mode.${mode.id}`]))) return false;
        games = { name: info.name, mode: info.current };
        await settle(1500);
        return true;
      }),
    restore: () =>
      queue(async () => {
        const args = restoreArgs(games);
        games = null;
        const ok = await apply(args);
        if (ok) await settle(1000);
        return ok;
      }),
    dpms: (on) => apply(['--dpms', on ? 'on' : 'off']),
  };
}

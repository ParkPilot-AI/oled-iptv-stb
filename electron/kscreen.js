// Display control in the Wayland session (KWin), via kscreen-doctor — the Wayland
// counterpart of display.js (xrandr). One output (the TV); all changes for a title
// go in ONE kscreen-doctor call so the TV re-syncs once:
//   • films: refresh rate to suit the frame rate (same rules as display.js) and,
//     for HDR10/HLG films, the TV's HDR mode on;
//   • Games: 1920×1080 @ 60 Hz while GeForce NOW runs;
//   • afterwards: back to the mode (and SDR) it had before;
//   • at start: the TV's biggest resolution (KWin may pick the EDID's "preferred"
//     1080p), with the UI scaled to match (2× at 4K) so it looks the same, only sharper.
// Pure helpers are unit-tested (test/wayland.test.mjs).
import fs from 'node:fs';
import path from 'node:path';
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
  // kscreen-doctor lists "hdr" only when KWin can drive this TV in HDR (the TV's EDID
  // offers HDR10 and BT.2020, and the driver has the connector properties for it).
  return { name: o.name, current, modes, scale: Number(o.scale) || 1, hdrCapable: 'hdr' in o, hdr: !!o.hdr };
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

/** The UI scale for a screen height: 1080p layout everywhere (2× at 4K). */
export const scaleFor = (h) => Math.max(1, Math.round(h / 1080));

/**
 * The everyday mode: the biggest resolution the TV offers, at the rate closest to
 * 60 Hz (never above 61). null when the current mode already is that size.
 */
export function modeForDesktop(info) {
  if (!info?.current || !info.modes.length) return null;
  const area = (m) => m.w * m.h;
  const biggest = Math.max(...info.modes.map(area));
  if (area(info.current) >= biggest) return null;
  const pick = info.modes.filter((m) => area(m) === biggest && m.rate <= 61).sort((a, b) => Math.abs(a.rate - 60) - Math.abs(b.rate - 60))[0];
  return pick || null;
}

/** kscreen-doctor arguments for the everyday mode and its UI scale ([] when right already). */
export function desktopArgs(info) {
  if (!info?.current) return [];
  const mode = modeForDesktop(info);
  const scale = scaleFor((mode || info.current).h);
  const a = [];
  if (mode) a.push(`output.${info.name}.mode.${mode.id}`);
  if (scale !== info.scale) a.push(`output.${info.name}.scale.${scale}`);
  return a;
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
  if (saved.scale) a.push(`output.${saved.name}.scale.${saved.scale}`);
  if (saved.hdr) a.push(`output.${saved.name}.hdr.disable`, `output.${saved.name}.wcg.disable`);
  return a;
}

/**
 * createKscreenDisplay({ exec }): the same calls main.js makes on X11 —
 * adapt({fps, hdr}) / restoreFilm() for films, to1080() / restore() for Games —
 * plus dpms(on).
 */
/**
 * What the TV says it can do, from its EDID's CTA-861 blocks:
 * { pq, hlg, bt2020 } (HDR10 transfer, HLG, BT.2020 colour), or null if unreadable.
 * KWin offers HDR only when the TV has PQ and BT.2020 AND the box's output can send it.
 */
export function edidHdr(buf) {
  if (!buf || buf.length < 128 || buf[0] !== 0 || buf[1] !== 0xff) return null;
  const out = { pq: false, hlg: false, bt2020: false };
  for (let b = 128; b + 128 <= buf.length; b += 128) {
    if (buf[b] !== 0x02) continue; // CTA-861 extension
    const end = Math.min(b + buf[b + 2], b + 127);
    for (let i = b + 4; i < end;) {
      const tag = buf[i] >> 5;
      const len = buf[i] & 0x1f;
      if (tag === 7 && len >= 2) {
        const ext = buf[i + 1];
        if (ext === 0x05) out.bt2020 = (buf[i + 2] & 0xe0) !== 0; // Colorimetry: BT2020 cYCC/YCC/RGB
        if (ext === 0x06) {
          out.pq = (buf[i + 2] & 0x04) !== 0; // HDR static metadata: SMPTE ST 2084
          out.hlg = (buf[i + 2] & 0x08) !== 0;
        }
      }
      i += len + 1;
    }
  }
  return out;
}

/** The TV's EDID from sysfs (/sys/class/drm/card*-<connector>/edid), or null. */
export function readEdid(name, root = '/sys/class/drm') {
  try {
    const dir = fs.readdirSync(root).find((d) => d.endsWith(`-${name}`));
    return dir ? fs.readFileSync(path.join(root, dir, 'edid')) : null;
  } catch {
    return null;
  }
}

/** Why HDR isn't available: 'tv' (TV doesn't offer it), 'box' (TV does; this output can't), 'unknown'. */
export function hdrBlame(edid) {
  const e = edidHdr(edid);
  if (!e) return 'unknown';
  return e.pq && e.bt2020 ? 'box' : 'tv';
}

export function createKscreenDisplay({ exec, settle = (ms) => new Promise((r) => setTimeout(r, ms)), edid = readEdid }) {
  let film = null; // { name, mode, hdr } as it was before the film
  let games = null;
  // What happened to the last HDR film's request: on | tv (TV doesn't offer HDR) | failed.
  let hdrStatus = null;
  let busy = Promise.resolve();
  const queue = (fn) => (busy = busy.then(fn, fn));
  const query = async () => {
    const q = await exec('kscreen-doctor', ['-j']).catch(() => null);
    return q?.code === 0 ? parseKscreen(q.stdout) : null;
  };
  const apply = async (args) => {
    if (!args.length) return false;
    const r = await exec('kscreen-doctor', args).catch(() => null);
    if (r?.code !== 0) console.warn('[display] kscreen-doctor failed:', args.join(' '), (r?.stderr || r?.stdout || '').trim().slice(0, 300));
    return r?.code === 0;
  };
  return {
    adapt: ({ fps, hdr = false } = {}) =>
      queue(async () => {
        const info = await query();
        if (!info) return false;
        const mode = modeForRate(info, fps);
        if (hdr && !info.hdrCapable) hdrStatus = hdrBlame(edid(info.name));
        const wantHdr = !!hdr && info.hdrCapable && !info.hdr && !film?.hdr;
        let args = filmArgs(info.name, { mode, hdr: wantHdr });
        let hdrDone = wantHdr;
        if (!(await apply(args))) {
          // HDR refused: still switch the refresh rate on its own.
          if (!wantHdr) return false;
          hdrStatus = 'failed';
          hdrDone = false;
          args = filmArgs(info.name, { mode });
          if (!(await apply(args))) return false;
        } else if (hdr && info.hdrCapable) hdrStatus = 'on';
        film = { name: info.name, mode: film?.mode || (mode ? info.current : null), hdr: film?.hdr || hdrDone };
        await settle(1500); // the TV re-syncs
        return true;
      }),
    restoreFilm: () =>
      queue(async () => {
        const args = restoreArgs(film);
        film = null;
        hdrStatus = null;
        return apply(args);
      }),
    get switched() {
      return !!film;
    },
    /** The last HDR film's outcome: 'on' | 'tv' | 'box' | 'unknown' | 'failed' | null. */
    get hdrStatus() {
      return hdrStatus;
    },
    to1080: () =>
      queue(async () => {
        const info = await query();
        const mode = modeFor1080(info);
        if (!mode) {
          if (info) console.warn('[display] Games: no 1920×1080 mode to switch to (current', `${info.current?.w}×${info.current?.h})`);
          return false;
        }
        const modeArg = `output.${info.name}.mode.${mode.id}`;
        const scaleArg = info.scale !== 1 ? `output.${info.name}.scale.1` : null; // GeForce NOW at 1:1
        // Mode and scale together; if KWin refuses the pair, one after the other.
        let ok = await apply([modeArg, ...(scaleArg ? [scaleArg] : [])]);
        if (!ok) {
          ok = await apply([modeArg]);
          if (ok && scaleArg) await apply([scaleArg]);
        }
        if (!ok) return false;
        games = { name: info.name, mode: info.current, scale: info.scale !== 1 ? info.scale : null };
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
    /** At start: the TV's biggest resolution and the matching UI scale. */
    desktop: () =>
      queue(async () => {
        const info = await query();
        const args = desktopArgs(info);
        if (!args.length) return false;
        const ok = await apply(args);
        if (ok) await settle(1500);
        return ok;
      }),
    dpms: (on) => apply(['--dpms', on ? 'on' : 'off']),
  };
}

// ONYX straight on Hyprland (Lua config, 0.55+), with no KWin in between, so the
// picture keeps HDR and 4K at 60 Hz (a nested KWin window is SDR only).
//
// Window stacking on Hyprland: only one window per workspace can be full screen,
// and windows under a full-screen one aren't drawn. So mpv is THE full-screen window
// on the TV for as long as ONYX runs (black while idle; it also hides the desktop's
// bar), and the menus and player overlay float above it, sized to the TV. Rules:
//   • onyx-mpv: never focused (keys go to the menus / overlay), on the TV;
//   • menus + overlay: floating, the TV's size, at its corner, no full screen
//     (that would take full screen from mpv), the system stays awake while focused.
// A focused floating window comes up above a full-screen one
// (misc:on_focus_under_fullscreen = 1, Omarchy's default), so ONYX focuses its
// windows through Hyprland: Electron's own focus() does nothing on Wayland.
//
// Rules added with `hyprctl eval` are dropped when Hyprland reloads its config, so
// they are added again on Hyprland's "configreloaded" event.
//
// The TV's refresh rate (films) and HDR (HDR films, when it isn't on already) go
// through hl.monitor(), with the same surface as kscreen.js: adapt / restoreFilm /
// desktop / dpms. Pure helpers are unit-tested (test/hyprland.test.mjs).
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { modeForRate, readEdid, edidHdr, hdrBlame } from './kscreen.js';

export const MPV_CLASS = 'onyx-mpv';
export const MENUS_TITLE = 'ONYX';
export const OSD_TITLE = 'ONYX overlay';

/** Running in a Hyprland session that takes Lua (`hyprctl eval`)? Set ONYX_HYPRLAND=0 to opt out. */
export const isHyprland = (env = process.env) => !!env.HYPRLAND_INSTANCE_SIGNATURE && env.ONYX_HYPRLAND !== '0';

/** A Lua string literal. */
export const lua = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

/** A regex matching exactly this text (for title: matchers). */
export const exact = (s) => `^${String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

const INTERNAL = /^(eDP|LVDS|DSI)/i;

/** `hyprctl monitors -j` → the TV: the first enabled screen that isn't a laptop's panel, else the focused one. */
export function pickTv(monitors) {
  const on = (monitors || []).filter((m) => m && !m.disabled);
  return on.find((m) => !INTERNAL.test(m.name || '')) || on.find((m) => m.focused) || on[0] || null;
}

/** "3840x2160@23.98Hz" → { id, w, h, rate } */
export function parseMode(s) {
  const m = /^(\d+)x(\d+)@([\d.]+)/.exec(String(s || ''));
  return m ? { id: `${m[1]}x${m[2]}@${m[3]}`, w: +m[1], h: +m[2], rate: +m[3] } : null;
}

/** A Hyprland monitor → kscreen.js's shape, so modeForRate() works unchanged. */
export function monitorInfo(m) {
  if (!m) return null;
  const modes = (m.availableModes || []).map(parseMode).filter(Boolean);
  const near = (a, b) => Math.abs(a - b) < 0.02;
  const current = modes.find((x) => x.w === m.width && x.h === m.height && near(x.rate, m.refreshRate)) || {
    id: `${m.width}x${m.height}@${Number(m.refreshRate).toFixed(2)}`,
    w: m.width,
    h: m.height,
    rate: m.refreshRate,
  };
  return { name: m.name, current, modes, hdr: m.colorManagementPreset === 'hdr' };
}

/**
 * Lua for hl.monitor() that keeps the screen as it is (position, scale, 10-bit, colour
 * mode, SDR brightness) and changes only what's given: mode ("WxH@rate") and/or cm.
 */
export function monitorLua(m, { mode = null, cm = null } = {}) {
  const tenBit = /2101010|16161616|H$/i.test(m.currentFormat || '');
  const f = [
    `output = ${lua(m.name)}`,
    `mode = ${lua(mode || `${m.width}x${m.height}@${Number(m.refreshRate).toFixed(3)}`)}`,
    `position = ${lua(`${m.x}x${m.y}`)}`,
    `scale = ${Number(m.scale) || 1}`,
    `transform = ${Number(m.transform) || 0}`,
  ];
  const wantCm = cm || m.colorManagementPreset;
  if (tenBit || wantCm === 'hdr') f.push('bitdepth = 10');
  if (wantCm) f.push(`cm = ${lua(wantCm)}`);
  if (m.sdrBrightness && m.sdrBrightness !== 1) f.push(`sdrbrightness = ${m.sdrBrightness}`);
  if (m.sdrSaturation && m.sdrSaturation !== 1) f.push(`sdrsaturation = ${m.sdrSaturation}`);
  return `hl.monitor({ ${f.join(', ')} })`;
}

/** The window rules (Lua) for a TV: { name, width, height } in logical pixels. */
export function windowRules(tv) {
  const flat = 'no_anim = true, border_size = 0, rounding = 0, no_shadow = true, no_blur = true, no_dim = true';
  const on = tv?.name ? `, monitor = ${lua(tv.name)}` : '';
  const size = tv?.width ? `, size = ${lua(`${tv.width} ${tv.height}`)}, move = "0 0"` : '';
  const ui = (name, title) =>
    `hl.window_rule({ name = ${lua(name)}, match = { title = ${lua(exact(title))} }, float = true${size}${on}, ` +
    `suppress_event = "fullscreen maximize", idle_inhibit = "focus", ${flat} })`;
  return [
    `hl.window_rule({ name = "onyx-mpv", match = { class = ${lua(exact(MPV_CLASS))} }, no_focus = true${on}, ${flat} })`,
    ui('onyx-menus', MENUS_TITLE),
    ui('onyx-overlay', OSD_TITLE),
  ];
}

/**
 * createHyprland({ exec }): window rules, focus, and the TV's mode/HDR/power.
 * exec(cmd, args) → Promise<{ code, stdout, stderr }>.
 */
export function createHyprland({
  exec,
  env = process.env,
  settle = (ms) => new Promise((r) => setTimeout(r, ms)),
  edid = readEdid,
  execSync = (cmd, args) => execFileSync(cmd, args, { timeout: 4000, stdio: 'ignore' }),
}) {
  let film = null; // the TV's monitor JSON from before a film changed it
  let desktopWas = null; // ... and from before ONYX turned HDR on for everything
  let hdrStatus = null;
  let busy = Promise.resolve();
  let tvName = null;
  let events = null;
  const queue = (fn) => (busy = busy.then(fn, fn));

  const hyprctl = async (args) => {
    const r = await exec('hyprctl', args).catch((e) => ({ code: 1, stdout: '', stderr: String(e?.message || e) }));
    // hyprctl prints its errors on stdout with a zero exit code.
    const out = String(r?.stdout || '').trim();
    const ok = r?.code === 0 && !/^error|\berror:/i.test(out);
    if (!ok) console.warn('[hyprland]', args[0], String(args[1] || '').slice(0, 160), '→', (out || r?.stderr || '').slice(0, 300));
    return { ok, out };
  };
  const evalLua = (code) => hyprctl(['eval', code]);
  const dispatch = (code) => hyprctl(['dispatch', code]);
  const monitors = async () => {
    const r = await hyprctl(['monitors', '-j']);
    try {
      return r.ok ? JSON.parse(r.out) : [];
    } catch {
      return [];
    }
  };
  let rect = null; // the TV in the layout, logical pixels (what Electron's screen API uses)
  const tvMonitor = async () => {
    const all = await monitors();
    const m = (tvName && all.find((x) => x.name === tvName && !x.disabled)) || pickTv(all);
    if (m) {
      tvName = m.name;
      const s = Number(m.scale) || 1;
      rect = { x: m.x, y: m.y, width: Math.round(m.width / s), height: Math.round(m.height / s) };
    }
    return m;
  };

  async function installRules() {
    const m = await tvMonitor();
    const s = Number(m?.scale) || 1;
    const tv = m ? { name: m.name, width: Math.round(m.width / s), height: Math.round(m.height / s) } : null;
    let ok = true;
    for (const rule of windowRules(tv)) ok = (await evalLua(rule)).ok && ok;
    if (ok) console.log(`[hyprland] window rules for ${tv ? `${tv.name} (${tv.width}×${tv.height})` : 'the focused screen'}`);
    return ok;
  }

  /** Re-add the rules whenever Hyprland reloads its config (the reload drops them). */
  function watchReloads() {
    const sig = env.HYPRLAND_INSTANCE_SIGNATURE;
    const dir = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;
    if (!sig || events) return;
    const sock = path.join(dir, 'hypr', sig, '.socket2.sock');
    let buf = '';
    events = net.connect(sock);
    events.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      if (lines.some((l) => l.startsWith('configreloaded>>'))) installRules().catch(() => {});
    });
    events.on('error', () => {});
    events.on('close', () => (events = null));
  }

  return {
    /** Before ONYX opens any window: rules, and the TV focused so the windows open there. */
    async setup() {
      const ok = await installRules();
      watchReloads();
      if (tvName) await dispatch(`hl.dsp.focus({ monitor = ${lua(tvName)} })`);
      return ok;
    },
    /** Focus (and so raise above the video) the window with this title. */
    focus: (title) => dispatch(`hl.dsp.focus({ window = ${lua(`title:${exact(title)}`)} })`),
    /** Nothing has keyboard focus, or only ONYX's video does: ONYX may take it. */
    async focusIsFree() {
      const r = await hyprctl(['activewindow', '-j']);
      try {
        const w = r.ok ? JSON.parse(r.out || '{}') : null;
        return !!w && (!w.address || w.class === MPV_CLASS);
      } catch {
        return false;
      }
    },
    get tv() {
      return tvName;
    },
    /** The TV's place and size in the layout (logical pixels), once known. */
    get rect() {
      return rect;
    },

    // ----- the TV's mode for films (same surface as kscreen.js) -----
    adapt: ({ fps, hdr = false } = {}) =>
      queue(async () => {
        const m = await tvMonitor();
        const info = monitorInfo(m);
        if (!info) return false;
        const mode = fps ? modeForRate(info, fps) : null;
        let wantHdr = false;
        if (hdr) {
          if (info.hdr) hdrStatus = 'on';
          else {
            const caps = edidHdr(edid(info.name));
            if (caps && caps.pq && caps.bt2020) wantHdr = true;
            else hdrStatus = hdrBlame(edid(info.name));
          }
        }
        if (!mode && !wantHdr) return false;
        const before = film || m;
        let ok = (await evalLua(monitorLua(m, { mode: mode?.id, cm: wantHdr ? 'hdr' : null }))).ok;
        if (!ok && wantHdr) {
          hdrStatus = 'failed';
          ok = mode ? (await evalLua(monitorLua(m, { mode: mode.id }))).ok : false;
        } else if (ok && wantHdr) hdrStatus = 'on';
        if (!ok) return false;
        film = before;
        await settle(1500); // the TV re-syncs
        return true;
      }),
    restoreFilm: () =>
      queue(async () => {
        const was = film;
        film = null;
        hdrStatus = null;
        if (!was) return false;
        const now = (await monitors()).find((x) => x.name === was.name);
        if (!now) return false;
        return (
          await evalLua(
            monitorLua(
              { ...now, colorManagementPreset: was.colorManagementPreset, currentFormat: was.currentFormat },
              {
                mode: `${was.width}x${was.height}@${Number(was.refreshRate).toFixed(3)}`,
                cm: was.colorManagementPreset,
              }
            )
          )
        ).ok;
      }),
    get switched() {
      return !!film;
    },
    get hdrStatus() {
      return hdrStatus;
    },
    /**
     * HDR on the TV 'always': the TV in HDR while ONYX runs, if the desktop config
     * hasn't put it there already (it's put back when ONYX quits). Otherwise the
     * desktop's own setting stands; HDR films still switch it on (adapt).
     */
    desktop: ({ hdr = null } = {}) =>
      queue(async () => {
        if (film) return false;
        const m = await tvMonitor();
        if (!m) return false;
        if (hdr === true && m.colorManagementPreset !== 'hdr') {
          const caps = edidHdr(edid(m.name));
          if (!caps?.pq || !caps?.bt2020) return false;
          if (!(await evalLua(monitorLua(m, { cm: 'hdr' }))).ok) return false;
          desktopWas = desktopWas || m;
          await settle(1500);
          return true;
        }
        if (hdr !== true && desktopWas) {
          const was = desktopWas;
          desktopWas = null;
          return (await evalLua(monitorLua({ ...m, currentFormat: was.currentFormat }, { cm: was.colorManagementPreset || 'srgb' }))).ok;
        }
        return false;
      }),
    dpms: async (on) => {
      const m = await tvMonitor();
      const target = m ? `, monitor = ${lua(m.name)}` : '';
      return (await dispatch(`hl.dsp.dpms({ action = ${lua(on ? 'enable' : 'disable')}${target} })`)).ok;
    },
    /** ONYX is quitting: the TV goes back to how the desktop had it (synchronously). */
    dispose() {
      events?.destroy();
      events = null;
      const was = film || desktopWas;
      film = desktopWas = null;
      if (!was) return;
      try {
        const now = JSON.parse(execFileSync('hyprctl', ['monitors', '-j'], { timeout: 4000, encoding: 'utf8' })).find((x) => x.name === was.name);
        if (!now) return;
        const mode = `${was.width}x${was.height}@${Number(was.refreshRate).toFixed(3)}`;
        execSync('hyprctl', ['eval', monitorLua({ ...now, currentFormat: was.currentFormat }, { mode, cm: was.colorManagementPreset || 'srgb' })]);
      } catch {
        /* the next config reload puts it right */
      }
    },
  };
}

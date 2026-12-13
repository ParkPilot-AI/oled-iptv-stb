// mpv process controller over the JSON IPC protocol
// (https://mpv.io/manual/stable/#json-ipc). No Electron imports: testable in plain Node.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

let ipcSeq = 0;
export function makeIpcPath() {
  const id = `oled-iptv-mpv-${process.pid}-${++ipcSeq}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\${id}` : path.join(os.tmpdir(), `${id}.sock`);
}

/**
 * Resolve a helper binary: custom setting → bundled resource (resources/mpv/<exe>,
 * dev: resources/mpv/<win|linux>/<exe>) → PATH. Used for mpv and yt-dlp.
 */
export function resolveTool(name, { customPath, resourcesPath, platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const exe = platform === 'win32' ? `${name}.exe` : name;
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const candidates = [];
  if (customPath) candidates.push(customPath);
  if (resourcesPath) candidates.push(join(resourcesPath, 'mpv', exe));
  candidates.push(join(process.cwd(), 'resources', 'mpv', platform === 'win32' ? 'win' : 'linux', exe));
  for (const c of candidates) if (c && exists(c)) return c;
  for (const d of (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':')) {
    if (!d) continue;
    const p = join(d, exe);
    if (exists(p)) return p;
  }
  return null;
}

/** Resolve the mpv binary: custom setting → bundled resource → PATH. */
export function resolveMpvBinary({ customPath, resourcesPath } = {}) {
  return resolveTool('mpv', { customPath, resourcesPath });
}

/** Keys pressed while the mpv window has focus are routed back to the app. */
export const INPUT_CONF = [
  ['UP', 'ArrowUp'], ['DOWN', 'ArrowDown'], ['LEFT', 'ArrowLeft'], ['RIGHT', 'ArrowRight'],
  ['ENTER', 'Enter'], ['KP_ENTER', 'Enter'], ['ESC', 'Escape'], ['BS', 'Backspace'],
  ['SPACE', ' '], ['PGUP', 'PageUp'], ['PGDWN', 'PageDown'],
  ['CHANNEL_UP', 'ChannelUp'], ['CHANNEL_DOWN', 'ChannelDown'],
  ['PLAYPAUSE', 'MediaPlayPause'], ['PLAY', 'MediaPlayPause'], ['PAUSE', 'MediaPlayPause'],
  ['NEXT', 'MediaTrackNext'], ['PREV', 'MediaTrackPrevious'], ['STOP', 'MediaStop'],
  ['f', 'f'], ['F', 'f'], ['i', 'i'], ['I', 'i'], ['a', 'a'], ['s', 's'],
  ...'0123456789'.split('').map((d) => [d, d]),
  ['VOLUME_UP', 'AudioVolumeUp'], ['VOLUME_DOWN', 'AudioVolumeDown'], ['MUTE', 'AudioVolumeMute'],
  ['CLOSE_WIN', 'Escape'],
  ['MBTN_LEFT', 'ignore'], ['MBTN_LEFT_DBL', 'ignore'], ['WHEEL_UP', 'ignore'], ['WHEEL_DOWN', 'ignore'],
]
  .map(([k, v]) => `${k} script-message iptv-key "${v === ' ' ? 'Space' : v}"`)
  .join('\n');

// session 'wayland': gpu-next (HDR via the compositor's colour management), an app id
// the compositor's window rules match (keep mpv below the menus, never focused).
// gpu-next runs on OpenGL there, not Vulkan: Vulkan drivers that do HDR swapchains
// themselves (NVIDIA 620+) attach their own wp_color_management_surface_v1 to mpv's
// window, mpv adds a second one when a title starts, and the compositor rightly ends
// mpv's connection ("CM Surface already exists"): the picture vanishes, sound plays on.
// Over OpenGL only mpv speaks colour management, and HDR10 still reaches the TV.
export function buildMpvArgs({ ipcPath, inputConf, hwdec = 'auto-safe', deinterlace = false, extra = [], session = 'x11', platform = process.platform }) {
  const wl = session === 'wayland';
  // Linux "Auto": if the picture output can't take the decoder's frames directly
  // (mpv then silently decodes on the processor), decode on the graphics chip and
  // copy the frames back (vaapi-copy) instead.
  if (hwdec === 'auto-safe' && platform === 'linux') hwdec = 'auto-safe,auto-copy';
  return [
    '--no-config', // deterministic: ignore any user mpv.conf/scripts
    `--input-ipc-server=${ipcPath}`,
    ...(inputConf ? [`--input-conf=${inputConf}`] : []),
    '--no-input-default-bindings',
    '--idle=yes',
    '--force-window=yes',
    '--keep-open=no',
    '--fullscreen',
    '--border=no',
    '--title=ONYX',
    `--hwdec=${hwdec}`,
    // Wayland: a title of its own, so rules for the menus window ("ONYX") never match the video.
    ...(wl ? ['--vo=gpu-next', '--gpu-api=opengl', '--wayland-app-id=onyx-mpv', '--title=ONYX video', '--target-colorspace-hint=auto'] : ['--vo=gpu']),
    '--osc=no',
    '--osd-level=0',
    '--osd-bar=no',
    '--cursor-autohide=always',
    '--input-cursor=no',
    '--terminal=no',
    '--msg-level=all=warn',
    '--cache=yes',
    '--demuxer-max-bytes=256MiB',
    '--demuxer-max-back-bytes=64MiB',
    '--demuxer-readahead-secs=20',
    '--network-timeout=20',
    `--user-agent=OLED-IPTV/1.0 (mpv)`,
    '--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5',
    `--deinterlace=${deinterlace ? 'yes' : 'no'}`,
    '--audio-channels=auto-safe', // pass-through-friendly AC3/EAC3 downmix when needed
    '--sub-auto=fuzzy', // local files: pick up "Film.en.srt" next to "Film.mkv"
    ...extra,
  ];
}

export const OBSERVED = [
  'time-pos', 'duration', 'pause', 'paused-for-cache', 'cache-buffering-state', 'idle-active',
  'video-params', 'video-codec', 'audio-codec-name', 'audio-params', 'estimated-vf-fps', 'container-fps',
  'video-bitrate', 'audio-bitrate', 'hwdec-current', 'track-list', 'demuxer-cache-duration',
  'media-title', 'aid', 'sid', 'volume', 'mute', 'eof-reached',
  'frame-drop-count', 'decoder-frame-drop-count', 'display-fps',
];

export class Mpv extends EventEmitter {
  constructor({ binary, args, ipcPath }) {
    super();
    this.binary = binary;
    this.args = args;
    this.ipcPath = ipcPath;
    this.proc = null;
    this.sock = null;
    this.reqId = 0;
    this.pending = new Map();
    this.buf = '';
    this.alive = false;
  }

  async start({ connectTimeoutMs = 8000 } = {}) {
    if (process.platform !== 'win32') fs.rmSync(this.ipcPath, { force: true });
    this.proc = spawn(this.binary, this.args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false });
    this.alive = true;
    let stderr = '';
    this.proc.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-4000);
      this.emit('log', String(d));
    });
    const exited = new Promise((_, rej) =>
      this.proc.once('exit', (code) => {
        this.alive = false;
        this._failAll(new Error('mpv exited'));
        this.emit('exit', code);
        rej(new Error(`mpv exited (code ${code}) before IPC was ready: ${stderr.trim().slice(-400)}`));
      })
    );
    this.proc.once('error', (e) => this.emit('error', e));
    exited.catch(() => {});

    const deadline = Date.now() + connectTimeoutMs;
    const tryConnect = () =>
      new Promise((resolve, reject) => {
        const s = net.connect(this.ipcPath);
        s.once('connect', () => resolve(s));
        s.once('error', reject);
      });
    for (;;) {
      try {
        this.sock = await Promise.race([tryConnect(), exited]);
        break;
      } catch (e) {
        if (!this.alive || Date.now() > deadline) {
          this.kill();
          throw e.message?.startsWith('mpv exited') ? e : new Error(`Could not connect to mpv IPC: ${e.message}`);
        }
        await new Promise((r) => setTimeout(r, 60));
      }
    }
    this.sock.setEncoding('utf8');
    this.sock.on('data', (d) => this._onData(d));
    this.sock.on('close', () => this._failAll(new Error('mpv IPC closed')));
    this.sock.on('error', () => {});
    OBSERVED.forEach((name, i) => this.send(['observe_property', i + 1, name]).catch(() => {}));
    return this;
  }

  _onData(chunk) {
    this.buf += chunk;
    let nl;
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.request_id != null && this.pending.has(msg.request_id)) {
        const p = this.pending.get(msg.request_id);
        this.pending.delete(msg.request_id);
        msg.error === 'success' ? p.resolve(msg.data) : p.reject(new Error(`mpv: ${msg.error}`));
      } else if (msg.event === 'property-change') {
        this.emit('property', msg.name, msg.data);
      } else if (msg.event === 'client-message') {
        this.emit('client-message', msg.args || []);
      } else if (msg.event) {
        this.emit('event', msg);
      }
    }
  }

  _failAll(err) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  send(command) {
    if (!this.sock || this.sock.destroyed) return Promise.reject(new Error('mpv not connected'));
    const request_id = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(request_id, { resolve, reject });
      this.sock.write(JSON.stringify({ command, request_id }) + '\n');
    });
  }

  command(...args) {
    return this.send(args);
  }
  set(name, value) {
    return this.send(['set_property', name, value]);
  }
  get(name) {
    return this.send(['get_property', name]);
  }

  /** Load a URL; `start` (seconds) resumes, set via the start option before loading. */
  async load(url, { start = null } = {}) {
    await this.set('start', start != null && start > 0 ? String(Math.floor(start)) : 'none').catch(() => {});
    return this.command('loadfile', url, 'replace');
  }

  async quit() {
    if (!this.alive) return;
    const done = new Promise((r) => this.proc.once('exit', r));
    this.command('quit').catch(() => {});
    const t = setTimeout(() => this.kill(), 1500);
    await done;
    clearTimeout(t);
  }

  kill() {
    try {
      this.sock?.destroy();
    } catch {}
    if (this.alive) this.proc?.kill();
    this.alive = false;
    if (process.platform !== 'win32') fs.rmSync(this.ipcPath, { force: true });
  }
}

// ---------- why hardware decoding isn't used ----------
// mpv only explains a hardware-decoding fallback in verbose log lines; the player asks
// for them over IPC (request_log_messages) and keeps the ones about decoding.
const DECODE_PREFIX = /^(vd|vaapi|hwdec|ffmpeg\/video|ffmpeg|vo\/gpu-next|vo\/gpu|vo|libplacebo|vulkan|egl|drm)/;
const DECODE_TEXT = /hw|hardware|vaapi|va-api|libva|interop|decod|device|vulkan|dmabuf|drm|egl|p010|surface/i;

/** Is this mpv log message (from 'log-message') about decoding? */
export function isDecodeLog(msg) {
  return !!msg && DECODE_PREFIX.test(msg.prefix || '') && DECODE_TEXT.test(msg.text || '') && !/Using software decoding/.test(msg.text || '');
}

/** A short reason (for Stream info) from the kept log lines, newest last. */
export function hwdecReason(lines) {
  const all = (lines || []).map((l) => `${l.prefix}: ${String(l.text || '').trim()}`);
  const text = all.join('\n');
  const known = [
    [/disabled on this device/, 'turned off for this graphics chip by mpv'],
    [/vaInitialize failed|Failed to initialise VAAPI|libva: .*(failed|error)/i, 'VA-API wouldn’t start inside the player'],
    [/Could not create device/, 'the player couldn’t open the graphics chip’s decoder'],
    [/No (hwdec )?interop|interop.*(fail|not)/i, 'the picture output can’t take hardware frames'],
    [/unsupported\?/, 'the graphics chip can’t decode this stream’s format'],
    [/Attempting next decoding method after failure of/, 'hardware decoding failed mid-stream'],
  ];
  const hit = known.find(([re]) => re.test(text));
  const last = all.filter((l) => !/Looking at hwdec|Trying hardware decoding|Requesting/.test(l)).pop() || '';
  return { reason: hit ? hit[1] : last ? 'see the decoder note' : '', detail: last.slice(0, 160) };
}

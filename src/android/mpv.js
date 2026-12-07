// The Android stand-in for electron/mpv.js: the same Mpv interface the shared
// player (electron/player.js) drives, backed by the app's native player (Media3
// ExoPlayer). Commands go to OnyxNative.mpv([...]); the native side reports mpv
// style property changes and events back through window.__onyxMpv(msg).

let current = null;
window.__onyxMpv = (msg) => current?._onNative(msg);

export class Mpv {
  constructor() {
    this.alive = false;
    this.props = { volume: 100, mute: false, 'track-list': [], pause: false };
    this.handlers = { property: new Set(), event: new Set(), 'client-message': new Set(), exit: new Set(), error: new Set(), log: new Set() };
  }

  on(ev, cb) {
    this.handlers[ev]?.add(cb);
    return this;
  }
  emit(ev, ...a) {
    for (const cb of this.handlers[ev] || []) cb(...a);
  }

  async start() {
    current = this;
    this.alive = true;
    this._send(['start']);
    return this;
  }

  _send(args) {
    const r = window.OnyxNative.mpv(JSON.stringify(args));
    const out = r ? JSON.parse(r) : null;
    if (out?.error) throw new Error(out.error);
    return out?.data ?? null;
  }

  _onNative(msg) {
    if (msg.type === 'property') {
      this.props[msg.name] = msg.value;
      this.emit('property', msg.name, msg.value);
    } else if (msg.type === 'event') this.emit('event', msg);
    else if (msg.type === 'exit') {
      this.alive = false;
      this.emit('exit', 0);
    }
  }

  async command(...args) {
    if (!this.alive) throw new Error('player not running');
    return this._send(args);
  }
  async set(name, value) {
    if (!this.alive) throw new Error('player not running');
    return this._send(['set_property', name, value]);
  }
  async get(name) {
    if (name in this.props) return this.props[name];
    throw new Error(`property unavailable: ${name}`);
  }

  async load(url, { start = null } = {}) {
    return this.command('loadfile', url, 'replace', { start: start != null && start > 0 ? Math.floor(start) : null });
  }

  async quit() {
    if (!this.alive) return;
    this.alive = false;
    try {
      this._send(['quit']);
    } catch {}
    if (current === this) current = null;
  }
  kill() {
    this.quit();
  }
}

export const OBSERVED = [];
export const INPUT_CONF = '';
export const buildMpvArgs = () => [];
export const makeIpcPath = () => '';
export const resolveMpvBinary = () => 'native';
export const resolveTool = () => null;
export const isDecodeLog = () => false;
export const hwdecReason = () => ({ reason: '', detail: '' });

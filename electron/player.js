// Playback session: owns the mpv process for the duration of a viewing session,
// the playlist (channel list for zapping / episode list for auto-advance),
// progress persistence and state broadcasting to the transparent OSD window.
import { readHardware } from './hardware.js';
import path from 'node:path';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { Mpv, buildMpvArgs, makeIpcPath, resolveMpvBinary, resolveTool, INPUT_CONF, isDecodeLog, hwdecReason } from './mpv.js';
import { streamUrl } from './xtream.js';
import { pickSubtitle, subStyleProps } from './subs.js';
import { videoProps, audioProps } from './mpvprops.js';
import { describeTrack, pickAudio } from './tracks.js';
import { audioMemory, subMemory, pickRememberedAudio, pickRememberedSub, languageKey } from './trackmemory.js';
import { getSegments, learnSkip, autoSkipFor, setAutoSkip, activeSegment } from './segments.js';
import { channelIndexForNumber } from './channels.js';
import { mpvStartArgs } from './trailers.js';
import { getCredentials, getSettings, getDoc, setDoc, peekDoc, dataDir, readJson, writeJson } from './store.js';
import { sourceInfo, labelCheck, contentHint, chooseRung, stepDown, rungProps, tooManyDrops, perfKey, CONTENT_LABEL, SHADER_FILES } from './upscale.js';
import { classifyContent } from './ai.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const PROGRESS_EVERY_MS = 10000;
const WATCHED_RATIO = 0.92;
const FREEZE_GRAB_MS = 700; // give up on the freeze frame rather than delay the zap

/** Resolve within ms or give null (never throws). */
const within = (p, ms) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), ms))]);

// Episodes play on into the next one; so do episode files in a USB folder (S01E02…).
const episodic = (item) => item?.kind === 'episode' || (item?.kind === 'file' && !!item.episodic);

// AI upscaling's shaders: resources/shaders in the package (extraResources), or the
// repo's own when running from source.
function findShaderDir(resourcesPath) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dirs = [resourcesPath && path.join(resourcesPath, 'shaders'), path.join(here, '..', 'resources', 'shaders')].filter(Boolean);
  return dirs.find((d) => SHADER_FILES.every((f) => fs.existsSync(path.join(d, f)))) || null;
}
const perfFile = () => path.join(dataDir(), 'upscale-perf.json');

export class Player {
  /**
   * @param {{ showOsd:()=>void, hideOsd:()=>void, toOsd:(ch:string,data:any)=>void,
   *           onClosed:(summary:any)=>void, resourcesPath:string }} ui
   */
  constructor(ui) {
    this.ui = ui;
    this.mpv = null;
    this.session = null;
    this.state = null;
    this.sendTimer = null;
    this.lastProgressSave = 0;
    this.retries = 0;
    this.starting = null;
    this.windowMode = 'full'; // 'full' | 'dock' (mini-player) | 'peek' (trailer preview)
    this.shaderDir = undefined; // found on first use
    this.learned = null; // AI upscaling step-downs: { perfKey: rung }
    this.up = null; // this title's AI upscaling: { content, by, choice, samples, changedAt }
    this.trackMem = null; // audio/subtitles picked in the player: { key, audio, sub } (electron/trackmemory.js)
    this.sleepTimer = null; // { at: ms | null, end: bool } — Sleep timer (player ≡ menu)
    this.sleepCheck = null;
  }

  // ---------- Skip Intro / Recap (electron/segments.js) ----------
  async _loadSegments() {
    const st = this.state;
    const item = st?.item;
    if (item?.kind !== 'episode' || st.segLoading) return;
    st.segLoading = true;
    const [seg, auto] = await Promise.all([getSegments(item, st.dur || item.duration).catch(() => null), autoSkipFor(item.seriesId).catch(() => false)]);
    if (this.state !== st) return; // moved on meanwhile
    st.segments = seg;
    st.autoSkip = auto;
    this._broadcast(true);
  }

  _maybeAutoSkip() {
    const st = this.state;
    if (!st?.autoSkip || !st.segments || st.paused) return;
    const k = activeSegment(st.segments, st.pos);
    if (!k || st.skipped?.[k]) return;
    st.skipped = { ...st.skipped, [k]: true };
    st.notice = { text: k === 'recap' ? 'Skipped recap' : 'Skipped intro', at: Date.now() };
    this.mpv?.command('seek', st.segments[k].end, 'absolute').catch(() => {});
    this._broadcast(true);
  }

  // ---------- Sleep timer ----------
  _setSleep(minutes) {
    clearInterval(this.sleepCheck);
    this.sleepCheck = null;
    if (minutes === 'end') this.sleepTimer = { at: null, end: true };
    else if (Number(minutes) > 0) this.sleepTimer = { at: Date.now() + Number(minutes) * 60e3, end: false };
    else this.sleepTimer = null;
    if (this.sleepTimer?.at) this.sleepCheck = setInterval(() => this._checkSleep(), 5000);
    if (this.state) {
      this.state.sleep = this.sleepTimer;
      this._broadcast(true);
    }
    return this.sleepTimer;
  }

  _checkSleep() {
    if (this.sleepTimer?.at && Date.now() >= this.sleepTimer.at) this._sleepNow();
  }

  async _sleepNow() {
    this._setSleep(0);
    this._saveProgress?.();
    // The app's own Sleep (Settings → Power): stops playback, picture off where it can.
    if (this.ui.sleep) await this.ui.sleep().catch(() => {});
    else await this.stop({ reason: 'sleep' });
  }

  // ---------- remembered audio / subtitle picks ----------
  _trackMemFile() {
    return path.join(dataDir(), 'track-memory.json');
  }
  async _loadTrackMem() {
    if (this.trackMem) return this.trackMem;
    this.trackMem = await readJson(this._trackMemFile(), {}).catch(() => ({}));
    // Changed language settings since: they win.
    const key = languageKey(this.session?.settings);
    if (this.trackMem.key && this.trackMem.key !== key) this.trackMem = {};
    return this.trackMem;
  }
  async _rememberTrack(type, tracks, id) {
    const mem = await this._loadTrackMem();
    const m = type === 'audio' ? audioMemory(tracks, id) : subMemory(tracks, id);
    if (!m) return;
    mem[type] = m;
    mem.key = languageKey(this.session?.settings);
    await writeJson(this._trackMemFile(), mem).catch(() => {});
  }

  get active() {
    return !!this.session;
  }

  /**
   * Hyprland (ui.keepMpv): one mpv for as long as ONYX runs — the TV's full-screen
   * window, black while idle, with the menus floating above it (electron/hyprland.js).
   * Started at launch, stopped (not quit) between titles.
   */
  async warm() {
    if (!this.ui.keepMpv) return null;
    try {
      return await this._ensureMpv();
    } catch (e) {
      console.warn('[player] mpv backdrop:', e?.message || e);
      return null;
    }
  }

  async _ensureMpv() {
    if (this.mpv?.alive) {
      if (!this.ui.keepMpv) return this.mpv;
      // Kept between titles: start options (decoding, deinterlacing) changed in
      // Settings need a fresh mpv; everything else is applied to this one.
      const s = await getSettings();
      if (s.hwdec === this.hwdecSetting && !!s.deinterlace === this.deinterlaceSetting) {
        await this._applyOutputAndStyle(this.mpv, s);
        return this.mpv;
      }
      const old = this.mpv;
      this.mpv = null;
      await old.quit().catch(() => old.kill());
    }
    const settings = await getSettings();
    const binary = resolveMpvBinary({ customPath: settings.mpvPath, resourcesPath: this.ui.resourcesPath });
    if (!binary) {
      throw new Error('mpv was not found. Install mpv (or place mpv.exe in resources/mpv) or set its path in Settings.');
    }
    const inputConf = path.join(dataDir(), 'mpv-input.conf');
    await fsp.writeFile(inputConf, INPUT_CONF);
    const ipcPath = makeIpcPath();
    const mpv = new Mpv({
      binary,
      ipcPath,
      args: buildMpvArgs({
        ipcPath,
        inputConf,
        hwdec: settings.hwdec,
        deinterlace: settings.deinterlace,
        session: this.ui.session || 'x11',
        // Trailers fall back to mpv's ytdl hook; point it at the same yt-dlp.
        extra: mpvStartArgs(resolveTool('yt-dlp', { customPath: settings.ytdlpPath, resourcesPath: this.ui.resourcesPath })),
      }),
    });
    mpv.on('property', (n, v) => this._onProperty(n, v));
    mpv.on('event', (e) => (e.event === 'log-message' ? this._onLog(e) : this._onEvent(e)));
    mpv.on('client-message', (args) => {
      if (args[0] === 'iptv-key' && args[1] !== 'ignore') {
        // mpv window stole focus: forward key and take focus back.
        this.ui.toOsd('player:key', args[1] === 'Space' ? ' ' : args[1]);
        this.ui.showOsd();
      }
    });
    mpv.on('exit', () => {
      const ours = this.mpv === mpv;
      if (ours) this.mpv = null;
      if (this.session) this.stop({ reason: 'mpv-exit' });
      // The backdrop died on its own: bring it back (a few times, not in a loop).
      if (ours && this.ui.keepMpv && !this.disposed) {
        const now = Date.now();
        this.respawns = (this.respawns || []).filter((t) => now - t < 60000).concat(now);
        if (this.respawns.length <= 3) setTimeout(() => !this.disposed && !this.mpv && this.warm(), 1500);
      }
    });
    await mpv.start();
    this.mpv = mpv;
    this.hwdecSetting = settings.hwdec;
    this.deinterlaceSetting = !!settings.deinterlace;
    this.decodeLog = [];
    // Verbose decoder messages, so Stream info can say why hardware decoding isn't used.
    mpv.command('request_log_messages', 'v').catch(() => {});
    await this._applyOutputAndStyle(mpv, settings);
    // Freeze frames for channel changes: small, fast JPEGs.
    await mpv.set('screenshot-format', 'jpg').catch(() => {});
    await mpv.set('screenshot-jpeg-quality', 70).catch(() => {});
    return mpv;
  }

  async _applyOutputAndStyle(mpv, settings) {
    const dev = String(settings.audioDevice || 'auto');
    await mpv.set('audio-device', dev.startsWith('mpv:') ? dev.slice(4) : 'auto').catch(() => {});
    const props = { ...subStyleProps(settings), ...videoProps(settings, readHardware()), ...audioProps(settings) };
    for (const [k, v] of Object.entries(props)) await mpv.set(k, v).catch((e) => console.warn(`mpv ${k}:`, e.message));
    // AI upscaling chooses scale, shaders and debanding itself (videoProps leaves them out).
    if (settings.upscaling === 'ai') await this._applyUpscale({ force: true });
    else if (this.state?.info) delete this.state.info.upscale;
  }

  // ---------- AI upscaling (Settings → Picture → Upscaling → AI), see upscale.js ----------

  /** New title: work out what's in it (Claude for films and series not obvious from their name). */
  _startUpscale(item) {
    this.up = { content: 'live', by: 'default', choice: null, samples: [], changedAt: Date.now(), srcKey: null };
    if (this.session?.settings.upscaling !== 'ai') return;
    const hint = contentHint(item);
    if (hint) Object.assign(this.up, { content: hint, by: item.kind === 'live' ? 'channel' : 'name' });
    else {
      const title = item.seriesName || item.name;
      const up = this.up;
      classifyContent(title).then((c) => {
        if (!c || this.up !== up) return;
        Object.assign(up, { content: c, by: 'Claude' });
        this._applyUpscale();
      });
    }
  }

  async _applyUpscale({ force = false } = {}) {
    const up = this.up;
    const s = this.session;
    const info = this.state?.info;
    if (!up || !s || !info || !this.mpv || s.settings.upscaling !== 'ai') return;
    const src = sourceInfo(info);
    if (!src.tier) return;
    this.learned ??= await readJson(perfFile(), {});
    if (this.shaderDir === undefined) this.shaderDir = findShaderDir(this.ui.resourcesPath);
    const choice = chooseRung({ src, content: up.content, hw: readHardware(), learned: this.learned });
    // Without the shader files the networks can't run: the classic scaler stands in.
    if (choice.rung?.shaders && !this.shaderDir)
      Object.assign(choice, { name: 'lanczos', rung: { scale: 'ewa_lanczossharp', label: 'High quality (Lanczos)' }, reason: 'AI shaders missing' });
    const key = `${choice.name}|${src.tier}|${up.content}`;
    if (!force && up.srcKey === key) return;
    up.srcKey = key;
    up.src = src;
    this._setUpscale(choice, src);
  }

  async _setUpscale(choice, src) {
    const up = this.up;
    if (!up || !this.session) return;
    up.choice = choice;
    up.samples = [];
    up.changedAt = Date.now();
    const props = rungProps(choice, { shaderDir: this.shaderDir, src, deband: this.session.settings.deband });
    for (const [k, v] of Object.entries(props)) await this.mpv?.set(k, v).catch((e) => console.warn(`mpv ${k}:`, e.message));
    const info = this.state?.info;
    if (!info) return;
    const what = `${CONTENT_LABEL[up.content] || up.content}${up.by === 'Claude' ? ' (Claude)' : ''}`;
    info.upscale = choice.rung ? `${choice.rung.label} · ${what} · ${choice.reason}` : 'None needed (native 4K)';
    this._broadcast(true);
  }

  /** Frames dropping on the current network: one rung lighter, remembered for streams like this. */
  _watchDrops(drops) {
    const up = this.up;
    const st = this.state;
    if (!up?.choice?.rung || !up.src || this.session?.settings.upscaling !== 'ai') return;
    const playing = !!st && !st.paused && !st.buffering && this.windowMode === 'full' && Date.now() - up.changedAt > 4000;
    up.samples.push({ t: Date.now(), drops, playing });
    if (up.samples.length > 200) up.samples.splice(0, 100);
    if (!tooManyDrops(up.samples)) return;
    const next = stepDown(up.content, up.choice.name);
    if (!next) return;
    this.learned[perfKey(up.content, up.src)] = next;
    writeJson(perfFile(), this.learned).catch(() => {});
    const choice = chooseRung({ src: up.src, content: up.content, hw: readHardware(), learned: this.learned });
    choice.reason = 'stepped down after dropped frames';
    up.srcKey = `${choice.name}|${up.src.tier}|${up.content}`;
    this._setUpscale(choice, up.src);
  }

  async _applySubtitleChoice() {
    const s = this.session;
    if (!this.mpv || !s) return;
    const tracks = await this.mpv.get('track-list').catch(() => null);
    const mem = await this._loadTrackMem();
    const id = pickRememberedSub(tracks, mem.sub) ?? pickSubtitle(tracks, { mode: s.settings.subMode, lang: s.settings.subLang });
    await this.mpv.set('sid', id).catch(() => {});
  }

  /** English (or the chosen language) audio by default, even when tracks are only named. */
  async _applyAudioChoice() {
    const s = this.session;
    if (!this.mpv || !s) return;
    const tracks = await this.mpv.get('track-list').catch(() => null);
    const mem = await this._loadTrackMem();
    const id = (mem.audio && pickRememberedAudio(tracks, mem.audio)) ?? pickAudio(tracks, s.settings.audioLang);
    if (id != null) await this.mpv.set('aid', id).catch(() => {});
  }

  /** Settings changed while playing: apply audio output / subtitle prefs live. */
  async applySettings(settings) {
    // New language settings replace what was picked in the player.
    if (this.trackMem && this.trackMem.key && this.trackMem.key !== languageKey(settings)) {
      this.trackMem = {};
      writeJson(this._trackMemFile(), {}).catch(() => {});
    }
    if (this.session) this.session.settings = settings;
    if (!this.mpv) return;
    await this._applyOutputAndStyle(this.mpv, settings);
    await this._applySubtitleChoice();
  }

  async volume(action) {
    if (!this.mpv) return null;
    if (action === 'mute') await this.mpv.command('cycle', 'mute');
    else await this.mpv.command('add', 'volume', action === 'up' ? 5 : -5);
    const [volume, muted] = await Promise.all([this.mpv.get('volume'), this.mpv.get('mute')]);
    return { volume: Math.round(Math.min(100, volume)), muted: !!muted };
  }

  /** Start a session. items: [{kind,id,name,ext,...}], index: start position. */
  async play({ profileId, items, index = 0, resume = true, mode = 'full', muted = false }) {
    if (!items?.length) throw new Error('Nothing to play');
    // One stream at a time (most providers allow 1–2 connections): whatever is
    // playing — full screen, mini-player or preview — is replaced, never doubled.
    if (this.session) {
      this._saveProgress();
      this.ui.onClosed({ reason: 'replaced', profileId: this.session.profileId, item: this.state?.item, index: this.session.index });
      this.state = null;
    }
    // Live TV or a trailer after a film: the TV goes back to its usual refresh rate.
    if (!['movie', 'episode', 'file'].includes(items[index]?.kind)) {
      this._rateKey = null;
      this.ui.restoreRate?.().catch(() => {});
    }
    const creds = items.every((it) => it.kind === 'trailer' || it.kind === 'file') ? null : await getCredentials(profileId);
    const settings = await getSettings();
    const progress = await getDoc(profileId, 'progress');
    this.session = { profileId, creds, settings, items, index, progress };
    try {
      await this._ensureMpv();
    } catch (e) {
      this.session = null;
      throw e;
    }
    // Spotlight trailer previews play muted; everything else with sound.
    await this.mpv.set('mute', !!muted).catch(() => {});
    await this.setWindow(mode);
    await this._loadCurrent({ resume });
  }

  /**
   * Where the video goes: 'full' (full screen with the overlay), 'dock' (mini-player
   * in the corner while browsing) or 'peek' (floating trailer preview). The same mpv
   * keeps playing, so there's never a second stream.
   */
  async setWindow(mode) {
    const mpv = this.mpv;
    this.windowMode = mode;
    if (mpv && this.ui.session === 'wayland') {
      // Wayland: mpv stays full screen below the menus; the picture goes into the
      // see-through rectangle the menus leave for it.
      const m = this.ui.videoMargins(mode);
      for (const [side, v] of Object.entries(m)) await mpv.set(`video-margin-ratio-${side}`, v).catch(() => {});
    } else if (mpv) {
      if (mode === 'full') {
        await mpv.set('ontop', false).catch(() => {});
        await mpv.set('fullscreen', true).catch(() => {});
      } else {
        await mpv.set('fullscreen', false).catch(() => {});
        await mpv.set('geometry', this.ui.pipGeometry(mode)).catch(() => {});
        await mpv.set('ontop', true).catch(() => {});
      }
    }
    if (mode === 'full') {
      this.ui.showOsd();
      if (this.state?.info?.fps) this._maybeMatchRate(this.state.info.fps);
    } else this.ui.windowed(mode, this.state?.item || this.session?.items[this.session.index]);
    if (this.state) {
      this.state.window = mode;
      this._broadcast(true);
    }
  }

  /**
   * Live TV zapping: grab the current picture so the overlay can keep showing it
   * (dimmed, with a small spinner) while the next channel connects, instead of a
   * black screen. Returns a data: URL, or null if it isn't quick enough.
   */
  async _grabFrame() {
    const st = this.state;
    if (!this.mpv || !st || st.kind !== 'live' || st.buffering || st.error) return null;
    const file = path.join(os.tmpdir(), `onyx-freeze-${process.pid}.jpg`);
    const ok = await within(
      this.mpv.command('screenshot-to-file', file, 'video').then(() => true),
      FREEZE_GRAB_MS
    );
    if (!ok) return null;
    try {
      const buf = await fsp.readFile(file);
      fsp.rm(file, { force: true }).catch(() => {});
      return buf.length ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
    } catch {
      return null;
    }
  }

  async _zapTo(index) {
    const freeze = await this._grabFrame();
    this.session.index = index;
    return this._loadCurrent({ resume: true, freeze });
  }

  async _loadCurrent({ resume = true, autoNext = false, freeze = null } = {}) {
    const s = this.session;
    const item = s.items[s.index];
    const url = this._urlFor(item);
    const saved = item.kind === 'trailer' ? null : s.progress[`${item.kind}:${item.id}`];
    const start = resume && item.kind !== 'live' && saved && !saved.watched && saved.pos > 15 ? saved.pos - 5 : null;
    this.retries = 0;
    this._startUpscale(item);
    this.state = {
      active: true,
      profileId: s.profileId,
      osdTimeoutSec: s.settings.osdTimeoutSec,
      theme: s.settings.theme,
      screensaverMin: s.settings.screensaverMin,
      overscan: s.settings.osdOverscan || 0, // the overlay's own fit, separate from the menus'
      kind: item.kind,
      index: s.index,
      total: s.items.length,
      item,
      pos: start || 0,
      dur: item.duration || 0,
      paused: false,
      buffering: true,
      cacheSecs: 0,
      info: {},
      tracks: { audio: [], sub: [], aid: null, sid: null },
      error: null,
      autoNext,
      window: this.windowMode,
      pipOnBack: s.settings.pipOnBack !== false,
      freeze, // last picture of the previous channel, shown until this one starts
      started: false, // first picture up (the overlay shows a loading card until then)
      segments: undefined, // episodes: { intro, recap, credits } timings (Skip Intro), null if none
      autoSkip: false, // skip intros/recaps of this series by itself
      skipped: {},
      notice: null, // { text, at }: a one-off message for the overlay ("Skipped intro")
      sleep: this.sleepTimer, // Sleep timer
      aiOn: !!s.settings.aiKey && s.settings.ai !== false, // "Catch me up" / "What's this?" in the ≡ menu
      reconnect: null, // { attempt, of } while the stream is being reconnected
      next: episodic(item) && s.items[s.index + 1] ? s.items[s.index + 1] : null,
      loadedAt: Date.now(),
    };
    this._broadcast(true);
    await this.mpv.set('pause', false).catch(() => {});
    await this.mpv.set('sid', 'no').catch(() => {}); // chosen on file-loaded from the user's prefs
    await this._prepareTrailer(item);
    await this.mpv.load(url, { start });
  }

  _urlFor(item) {
    if (item.kind === 'trailer') return item.load.url;
    if (item.kind === 'file') return item.id; // a video on a USB drive (checked in main)
    return streamUrl(this.session.creds, item, { liveFormat: this.session.settings.liveFormat });
  }

  /**
   * Trailers come as separate video + audio streams: the audio is attached through
   * the audio-files option before loadfile (works the same on mpv < 0.38 and ≥ 0.38,
   * whose loadfile gained an index argument before the per-file options).
   */
  async _prepareTrailer(item) {
    const t = item.kind === 'trailer' ? item.load : null;
    if (t?.audio) await this.mpv.command('change-list', 'audio-files', 'set', t.audio).catch(() => {});
    else await this.mpv.command('change-list', 'audio-files', 'clr', '').catch(() => {});
    for (const [k, v] of t?.props || []) await this.mpv.set(k, v).catch(() => {});
  }

  _onProperty(name, v) {
    const st = this.state;
    if (!st) return;
    const info = st.info;
    switch (name) {
      case 'time-pos':
        if (typeof v === 'number') {
          st.pos = v;
          if (v > 5) this.retries = 0;
          this._maybeSaveProgress();
          this._maybeAutoSkip();
        }
        break;
      case 'duration':
        if (typeof v === 'number') {
          st.dur = v;
          if (v > 0 && st.kind === 'episode' && st.segments === undefined) this._loadSegments();
        }
        break;
      case 'pause':
        st.paused = !!v;
        return this._broadcast(true);
      case 'paused-for-cache':
        st.buffering = !!v;
        return this._broadcast(true);
      case 'onyx-reconnect': // Android: the native player is reconnecting silently
        st.reconnect = v && typeof v === 'object' ? { attempt: v.attempt, of: v.of } : null;
        return this._broadcast(true);
      case 'demuxer-cache-duration':
        st.cacheSecs = typeof v === 'number' ? v : 0;
        break;
      case 'video-params':
        if (v) {
          Object.assign(info, { width: v.w, height: v.h, pixfmt: v.pixelformat || v['hw-pixelformat'], colormatrix: v.colormatrix, gamma: v.gamma });
          // What the stream really is, and whether that's what its name says.
          const src = sourceInfo(info);
          info.source = src.label;
          info.labelNote = labelCheck(st.item?.name, src);
          this._applyUpscale();
        }
        if (v && info.fps) this._maybeMatchRate(info.fps);
        break;
      case 'video-codec':
        info.vcodec = v;
        break;
      case 'audio-codec-name':
        info.acodec = v;
        break;
      case 'audio-params':
        if (v) info.channels = v['hr-channels'] || v.channels;
        break;
      case 'estimated-vf-fps':
        if (v) {
          const first = !info.fps;
          info.fps = v;
          if (first) this._applyUpscale();
        }
        break;
      case 'container-fps':
        if (v && !info.fps) {
          info.fps = v;
          this._applyUpscale();
        }
        if (v && (info.gamma || this.ui.session !== 'wayland')) this._maybeMatchRate(v);
        break;
      case 'frame-drop-count':
        info.voDrops = v || 0;
        info.dropped = (info.voDrops || 0) + (info.decDrops || 0);
        this._watchDrops(info.voDrops);
        break;
      case 'decoder-frame-drop-count':
        info.decDrops = v || 0;
        info.dropped = (info.voDrops || 0) + (info.decDrops || 0);
        break;
      case 'display-fps':
        if (v) info.displayFps = v;
        break;
      case 'video-bitrate':
        info.vbitrate = v;
        break;
      case 'audio-bitrate':
        info.abitrate = v;
        break;
      case 'hwdec-current':
        info.hwdec = v || 'no';
        this._explainHwdec();
        break;
      case 'track-list':
        if (Array.isArray(v)) {
          const map = (t) => ({ id: t.id, lang: t.lang || '', title: t.title || '', codec: t.codec || '', selected: !!t.selected });
          st.tracks.audio = v.filter((t) => t.type === 'audio').map(map);
          st.tracks.sub = v.filter((t) => t.type === 'sub').map(map);
        }
        break;
      default:
        return;
    }
    this._broadcast(false);
  }

  _onLog(msg) {
    if (!isDecodeLog(msg)) return;
    this.decodeLog = [...(this.decodeLog || []), msg].slice(-40);
    if (this.state?.info?.hwdec === 'no') {
      this._explainHwdec();
      this._broadcast(false);
    }
  }

  // Stream info: why "HW decoding" is "no".
  _explainHwdec() {
    const info = this.state?.info;
    if (!info) return;
    if (info.hwdec !== 'no') {
      delete info.hwdecWhy;
      delete info.hwdecNote;
      return;
    }
    if (this.hwdecSetting === 'no') {
      info.hwdecWhy = 'Off in Settings → Hardware decoding';
      delete info.hwdecNote;
      return;
    }
    const r = hwdecReason(this.decodeLog);
    info.hwdecWhy = r.reason;
    info.hwdecNote = r.detail;
  }

  _onEvent(e) {
    const st = this.state;
    if (e.event === 'start-file') this.decodeLog = [];
    if (!this.session || !st) return;
    if (e.event === 'playback-restart' && (st.freeze || !st.started)) {
      // First picture of the new channel is up: drop the freeze frame / loading card.
      st.freeze = null;
      st.started = true;
      this._broadcast(true);
    } else if (e.event === 'file-loaded') {
      st.buffering = false;
      st.error = null;
      this._broadcast(true);
      this._applySubtitleChoice();
      this._applyAudioChoice();
    } else if (e.event === 'end-file') {
      if (e.reason === 'eof') this._onEof();
      else if (e.reason === 'error') this._onError(e.file_error || 'playback error');
    }
  }

  async _onEof() {
    const s = this.session;
    const item = s.items[s.index];
    if (item.kind === 'live') return this._onError('stream ended');
    if (item.kind === 'trailer') return this.stop({ reason: 'ended' }); // back to the detail page
    // Providers often just close the connection mid-film, which mpv reports as
    // end-of-file. Only treat it as finished near the real end; otherwise reconnect.
    const st = this.state;
    if (this.sleepTimer?.end && st.dur > 0 && st.pos >= st.dur - 120) {
      this._saveProgress();
      return this._sleepNow();
    }
    const nearEnd = st.dur > 0 ? st.pos >= st.dur * WATCHED_RATIO || st.dur - st.pos < 90 : false;
    if (!nearEnd) return this._onError('connection dropped');
    this._saveProgress({ watched: true });
    if (episodic(item) && s.index + 1 < s.items.length) {
      this._markUpNext(s.items[s.index + 1]);
      s.index++;
      await this._loadCurrent({ resume: false, autoNext: true });
    } else {
      this.stop({ reason: 'ended' });
    }
  }

  async _onError(msg) {
    const st = this.state;
    if (this.retries < 3) {
      this.retries++;
      st.buffering = true;
      st.error = null;
      this._broadcast(true);
      setTimeout(() => {
        if (this.state === st) {
          this.mpv?.load(this._urlFor(st.playItem || st.item), { start: st.kind === 'live' ? null : st.pos }).catch(() => {});
        }
      }, 1500 * this.retries);
      return;
    }
    // De-duplicated titles carry their other versions (best first): try the next one.
    const alt = st.item?.alts?.[st.altIndex || 0];
    if (alt) {
      st.altIndex = (st.altIndex || 0) + 1;
      this.retries = 0;
      st.buffering = true;
      st.error = null;
      this._broadcast(true);
      st.playItem = { ...st.item, id: alt.id, ext: alt.ext || st.item.ext };
      this.mpv?.load(this._urlFor(st.playItem), { start: st.kind === 'live' ? null : st.pos }).catch(() => {});
      return;
    }
    st.error = `Stream unavailable (${msg})`;
    st.buffering = false;
    st.freeze = null;
    this._broadcast(true);
  }

  _broadcast(immediate) {
    if (immediate) {
      clearTimeout(this.sendTimer);
      this.sendTimer = null;
      this.ui.toOsd('player:state', this.state);
      return;
    }
    if (this.sendTimer) return;
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      if (this.state) this.ui.toOsd('player:state', this.state);
    }, 250);
  }

  _maybeSaveProgress() {
    if (Date.now() - this.lastProgressSave > PROGRESS_EVERY_MS) this._saveProgress();
  }

  _saveProgress({ watched = false } = {}) {
    const s = this.session;
    const st = this.state;
    if (!s || !st || st.kind === 'live' || st.kind === 'trailer' || st.kind === 'catchup' || !st.pos) return; // trailers and catch-up never count
    this.lastProgressSave = Date.now();
    const dur = st.dur > st.pos ? st.dur : 0; // ignore nonsense durations from some streams
    const key = `${st.kind}:${st.item.id}`;
    const entry = {
      key,
      pos: Math.floor(st.pos),
      dur: Math.floor(dur),
      watched: watched || (dur > 120 && st.pos / dur >= WATCHED_RATIO),
      updatedAt: Date.now(),
      item: st.item,
    };
    // Always update the *current* document (the UI may have replaced it, e.g. "Play from start").
    const doc = peekDoc(s.profileId, 'progress') || s.progress;
    if (doc[key]?.upNext && !entry.watched && entry.pos <= 30) entry.upNext = true; // still "up next"
    // Stopping right after the end must not un-finish it.
    if (doc[key]?.watched && !entry.watched && Math.abs(doc[key].pos - entry.pos) < 10) entry.watched = true;
    const next = { ...doc, [key]: entry };
    s.progress = next;
    setDoc(s.profileId, 'progress', next).catch((e) => console.error('progress save failed', e));
  }

  /** The next episode, marked "up next", when the current one has been watched. */
  _suggestNext() {
    const s = this.session;
    const st = this.state;
    if (!s || st?.kind !== 'episode') return null;
    const doc = peekDoc(s.profileId, 'progress') || s.progress;
    if (!doc[`episode:${st.item.id}`]?.watched) return null;
    const next = s.items[s.index + 1];
    if (!next || next.kind !== 'episode') return null;
    this._markUpNext(next);
    return next;
  }

  /** Finished an episode: the next one shows in Continue Watching even before it's started. */
  _markUpNext(next) {
    const s = this.session;
    const key = `${next.kind}:${next.id}`;
    const doc = peekDoc(s.profileId, 'progress') || s.progress;
    if (doc[key] && (doc[key].pos > 0 || doc[key].watched)) return;
    const updated = { ...doc, [key]: { key, pos: 0, dur: 0, watched: false, upNext: true, updatedAt: Date.now() + 1, item: next } };
    s.progress = updated;
    setDoc(s.profileId, 'progress', updated).catch(() => {});
  }

  async command(cmd) {
    const mpv = this.mpv;
    const s = this.session;
    if (!mpv || !s) return;
    switch (cmd.type) {
      case 'toggle-pause':
        return mpv.command('cycle', 'pause');
      case 'seek':
        if (this.state.kind !== 'live') {
          // A jump forward early in an episode is probably the intro: remember it.
          if (this.state.kind === 'episode' && !this.state.segments?.intro) {
            learnSkip(this.state.item, this.state.pos, cmd.seconds, this.state.dur).catch(() => {});
          }
          return mpv.command('seek', cmd.seconds, 'relative+exact');
        }
        return;
      case 'skip-segment': {
        const seg = this.state.segments?.[cmd.segment];
        if (!seg) return;
        this.state.skipped = { ...this.state.skipped, [cmd.segment]: true };
        return mpv.command('seek', seg.end, 'absolute');
      }
      case 'auto-skip': {
        const it = this.state.item;
        if (it?.kind !== 'episode') return;
        this.state.autoSkip = await setAutoSkip(it.seriesId, !!cmd.on);
        this._broadcast(true);
        return { message: this.state.autoSkip ? `Intros skipped for ${it.seriesName || 'this series'}` : 'Intros no longer skipped' };
      }
      case 'go-live': {
        // From a catch-up programme back to the channel, live.
        const it = this.state.item;
        if (it?.kind !== 'catchup') return { message: 'Already live' };
        await this.play({
          profileId: this.session.profileId,
          items: [{ kind: 'live', id: it.id, name: it.channelName || it.name, icon: it.icon, epg: it.epg, archive: true }],
          index: 0,
        });
        return { message: 'Live' };
      }
      case 'voice': {
        // Ask ONYX while watching (aiText.js parseAskReply "player" commands).
        const secs = cmd.seconds || 30;
        const tracks = this.state.tracks || { sub: [] };
        switch (cmd.command) {
          case 'subs_on': {
            const want = String(s.settings.subLang || 'en').toLowerCase();
            const t =
              tracks.sub.find((x) =>
                String(x.lang || '')
                  .toLowerCase()
                  .startsWith(want.slice(0, 2))
              ) || tracks.sub[0];
            if (!t) return { message: 'No subtitles for this programme' };
            await mpv.set('sid', t.id);
            return { message: `Subtitles on${t.lang ? ` (${t.lang.toUpperCase()})` : ''}` };
          }
          case 'subs_off':
            await mpv.set('sid', 'no');
            return { message: 'Subtitles off' };
          case 'audio_next':
            return this.command({ type: 'cycle-audio' });
          case 'pause':
            await mpv.set('pause', true);
            return { message: 'Paused' };
          case 'play':
            await mpv.set('pause', false);
            return { message: 'Playing' };
          case 'back':
          case 'forward':
            if (this.state.kind === 'live') return { message: 'Can’t skip in live TV' };
            await mpv.command('seek', cmd.command === 'back' ? -secs : secs, 'relative+exact');
            return { message: `${cmd.command === 'back' ? 'Back' : 'Forward'} ${secs} seconds` };
          case 'restart':
            // Live: from the start of the programme, from the provider's recordings (catch-up channels).
            if (this.state.kind === 'live') return (await this.ui.restartLive?.(this.session, this.state.item)) || { message: 'Can’t restart this channel' };
            await mpv.command('seek', 0, 'absolute');
            return { message: 'From the start' };
          case 'next_episode':
            return this.state.next ? this.command({ type: 'play-next' }).then(() => ({ message: 'Next episode' })) : { message: 'No next episode' };
          case 'stop':
            await this.stop({ reason: 'user' });
            return { message: 'Stopped' };
          case 'sleep':
            return this.command({ type: 'sleep-timer', minutes: cmd.minutes || 30 });
          default:
            return { message: 'Not sure what to do' };
        }
      }
      case 'sleep-timer': {
        const t = this._setSleep(cmd.minutes);
        return {
          message: !t
            ? 'Sleep timer off'
            : t.end
              ? `Sleeping at the end of this ${this.state.kind === 'episode' ? 'episode' : 'programme'}`
              : `Sleeping in ${cmd.minutes} minutes`,
        };
      }
      case 'seek-abs':
        return mpv.command('seek', cmd.seconds, 'absolute');
      case 'zap':
      case 'jump': {
        if (s.items.length < 2 && cmd.type === 'zap') return;
        this._saveProgress();
        const n = s.items.length;
        return this._zapTo(cmd.type === 'zap' ? (s.index + cmd.delta + n) % n : Math.max(0, Math.min(n - 1, cmd.index)));
      }
      case 'jump-num': {
        const target = channelIndexForNumber(s.items, cmd.num);
        if (target < 0 || target === s.index) return;
        return this._zapTo(target);
      }
      case 'cycle-audio':
      case 'cycle-sub': {
        // Returns e.g. { message: 'Audio: English · AC3 5.1 (2/3)' } for the OSD to show.
        const type = cmd.type === 'cycle-audio' ? 'audio' : 'sub';
        if (type === 'audio') {
          // Step through the audio tracks only — never to "no audio".
          const before = (await mpv.get('track-list').catch(() => [])).filter((t) => t.type === 'audio');
          const i = before.findIndex((t) => t.selected);
          if (before.length) await mpv.set('aid', before[(i + 1) % before.length].id);
        } else {
          await mpv.command('cycle', 'sid'); // includes "off"
        }
        const tracks = await mpv.get('track-list').catch(() => []);
        const sel = tracks.find((t) => t.type === type && t.selected);
        this._rememberTrack(type, tracks, sel ? sel.id : null).catch(() => {});
        return { message: describeTrack(tracks, type) };
      }
      // Audio & subtitles menu (remote's menu button): pick a track directly.
      case 'set-audio': {
        await mpv.set('aid', cmd.id);
        const tracks = await mpv.get('track-list').catch(() => []);
        this._rememberTrack('audio', tracks, cmd.id).catch(() => {});
        return { message: describeTrack(tracks, 'audio') };
      }
      case 'set-sub': {
        await mpv.set('sid', cmd.id == null ? 'no' : cmd.id);
        const tracks = await mpv.get('track-list').catch(() => []);
        this._rememberTrack('sub', tracks, cmd.id).catch(() => {});
        return { message: describeTrack(tracks, 'sub') };
      }
      case 'volume':
        return mpv.command('add', 'volume', cmd.delta);
      case 'stop':
        return this.stop({ reason: 'user' });
      case 'play-next': {
        // "Up next" card: finish this episode now and start the next one.
        if (this.state?.kind !== 'episode' || s.index + 1 >= s.items.length) return;
        this._saveProgress({ watched: true });
        this._markUpNext(s.items[s.index + 1]);
        s.index++;
        return this._loadCurrent({ resume: false });
      }
      case 'dock':
        return this.setWindow('dock');
      case 'undock':
        return this.setWindow('full');
    }
  }

  /**
   * Match frame rate (Settings → Picture): films and episodes switch the TV to a
   * refresh rate their frame rate divides into (23.976 fps → 23.98 Hz), once per
   * title, only full screen. Put back when playback stops or live TV starts.
   */
  _maybeMatchRate(fps) {
    const s = this.session;
    const item = this.state?.item;
    if (!s || !item || !this.ui.matchRate) return;
    if (this.windowMode !== 'full' || !['movie', 'episode', 'file'].includes(item.kind)) return;
    // HDR10/HLG films also switch the TV into HDR (same re-sync), unless it's on already.
    const hdr = this.ui.session === 'wayland' && s.settings.hdrOutput !== 'off' && /^(pq|hlg)$/.test(this.state.info?.gamma || '');
    const rate = s.settings.matchRate !== 'off';
    if (!rate && !hdr) return;
    const key = `${item.kind}:${item.id}`;
    if (this._rateKey === key) return;
    this._rateKey = key;
    if (/^(pq|hlg)$/.test(this.state.info?.gamma || '')) {
      // Stream info: whether the TV went into HDR (and why not).
      this.state.info.hdrOut = s.settings.hdrOutput === 'off' ? 'setting' : 'pending';
    }
    this.ui
      .matchRate({ fps: rate ? fps : null, hdr })
      .then((r) => {
        if (r?.hdr && this.state?.info && this._rateKey === key) {
          this.state.info.hdrOut = r.hdr;
          this._broadcast(true);
        }
      })
      .catch(() => {});
  }

  async stop({ reason = 'user' } = {}) {
    if (!this.session) return;
    this._rateKey = null;
    this.ui.restoreRate?.().catch(() => {});
    this._saveProgress();
    // Finished an episode and stopped (e.g. during the credits): its next episode goes
    // to the front of Continue Watching.
    const upNext = this._suggestNext();
    const summary = { reason, profileId: this.session.profileId, item: this.state?.item, index: this.session.index, window: this.windowMode, upNext };
    this.windowMode = 'full';
    this.session = null;
    this.state = null;
    clearTimeout(this.sendTimer);
    this.sendTimer = null;
    this.ui.toOsd('player:state', { active: false });
    const mpv = this.mpv;
    const keep = this.ui.keepMpv && mpv?.alive;
    if (!keep) this.mpv = null;
    this.ui.hideOsd();
    this.ui.onClosed(summary);
    if (keep) {
      // Hyprland: mpv stays as the black full-screen backdrop, ready for the next title.
      await mpv.command('stop').catch(() => {});
      for (const side of ['left', 'right', 'top', 'bottom']) await mpv.set(`video-margin-ratio-${side}`, 0).catch(() => {});
      await mpv.set('mute', false).catch(() => {});
      return;
    }
    await mpv?.quit().catch(() => mpv.kill());
  }

  dispose() {
    this.disposed = true;
    this._saveProgress();
    this.ui.restoreRate?.().catch(() => {});
    this.mpv?.kill();
  }
}

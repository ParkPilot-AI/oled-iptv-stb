import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import {
  useStore,
  setState,
  getState,
  toast,
  confirmDialog,
  activateProfile,
  loadEpg,
  applyTheme,
  applyScreenFit,
  reloadCatalog,
  quitApp,
  sleep,
  refreshView,
} from '../lib/store.js';
import { clearArtCache } from '../lib/art.js';
import { THEMES, applyFocusStyle } from '../lib/theme.js';
import { ProfileRows } from '../components/ProfileSettings.jsx';
import { HealthRow } from '../components/BoxHealth.jsx';
import { AdultRows } from '../components/AdultSettings.jsx';
import { ControllerSettings } from '../components/ControllerSettings.jsx';
import { Focusable } from '../components/Focusable.jsx';
import { TextField } from '../components/VirtualKeyboard.jsx';
import { SyncSettings } from '../components/SyncSettings.jsx';
import { UpdateRow } from '../components/SystemUpdate.jsx';
import { NetworkRow } from '../components/NetworkSettings.jsx';
import { ProvisionRow } from '../components/SystemUpdate.jsx';
import { RemoteButtons } from '../components/RemoteButtons.jsx';
import { ButtonMapping } from '../components/ButtonMapping.jsx';
import { PhoneQr, PHONE_EVENTS } from '../components/PhoneQr.jsx';
import { Modal } from '../components/Modal.jsx';
import { PillTabs, useTabCycle } from '../components/PillTabs.jsx';
import { useKeyHandler } from '../nav/keys.js';
import { focusFirst } from '../nav/spatial.js';

const OPTIONS = {
  liveFormat: [
    ['ts', 'MPEG-TS (.ts) — lowest latency'],
    ['m3u8', 'HLS (.m3u8)'],
  ],
  maxQuality: [
    ['best', 'Best available'],
    ['1080p', 'Up to 1080p'],
    ['HD', 'Up to 720p'],
  ],
  hwdec: [
    ['auto-safe', 'Auto (recommended)'],
    ['d3d11va', 'D3D11VA (Windows)'],
    ['vaapi', 'VA-API (Linux)'],
    ['nvdec', 'NVDEC (NVIDIA)'],
    ['no', 'Off (software)'],
  ],
  deinterlace: [
    [false, 'Off'],
    [true, 'On (interlaced live TV)'],
  ],
  osdTimeoutSec: [
    [3, '3 seconds'],
    [4, '4 seconds'],
    [6, '6 seconds'],
    [10, '10 seconds'],
  ],
  screensaverMin: [
    [1, '1 minute'],
    [3, '3 minutes'],
    [5, '5 minutes'],
    [10, '10 minutes'],
  ],
  catalogTtlHours: [
    [6, 'Every 6 hours'],
    [12, 'Every 12 hours'],
    [24, 'Daily'],
    [168, 'Weekly'],
  ],
  epgTtlHours: [
    [3, 'Every 3 hours'],
    [6, 'Every 6 hours'],
    [12, 'Every 12 hours'],
    [24, 'Daily'],
  ],
  guideRegion: [
    ['london', 'London'],
    ['southeast', 'South East'],
    ['south', 'South'],
    ['southwest', 'South West'],
    ['west', 'West'],
    ['westmidlands', 'West Midlands'],
    ['eastmidlands', 'East Midlands'],
    ['east', 'East'],
    ['northwest', 'North West'],
    ['northeast', 'North East'],
    ['yorkshire', 'Yorkshire'],
    ['scotland', 'Scotland'],
    ['wales', 'Wales'],
    ['ni', 'Northern Ireland'],
  ],
  startFullscreen: [
    [true, 'On'],
    [false, 'Off'],
  ],
  overscan: [
    [0, 'Full screen'],
    [0.0125, 'Shrink 2.5%'],
    [0.025, 'Shrink 5%'],
    [0.0375, 'Shrink 7.5%'],
    [0.05, 'Shrink 10%'],
    [0.0625, 'Shrink 12.5%'],
    [0.075, 'Shrink 15%'],
  ],
  theme: Object.entries(THEMES).map(([id, t]) => [id, t.name]),
  osdOverscan: [
    [0, 'Full screen'],
    [0.0125, 'Shrink 2.5%'],
    [0.025, 'Shrink 5%'],
    [0.0375, 'Shrink 7.5%'],
    [0.05, 'Shrink 10%'],
  ],
  artSource: [
    ['prefer', 'TMDB first (recommended)'],
    ['missing', 'Provider first, TMDB for gaps'],
    ['off', 'Off'],
  ],
  liveOrder: [
    ['auto', 'Automatic (UK order for UK playlists)'],
    ['uk', 'UK: Sky & Freeview numbers'],
    ['provider', 'Your provider’s numbers'],
  ],
  logoSource: [
    ['prefer', 'Official logos (recommended)'],
    ['missing', 'Provider first'],
    ['off', 'Provider logos only'],
  ],
  subMode: [
    ['off', 'Off'],
    ['on', 'On'],
  ],
  trailers: [
    [true, 'On'],
    [false, 'Off'],
  ],
  aspect: [
    ['auto', 'Original'],
    ['16:9', '16:9'],
    ['4:3', '4:3'],
    ['21:9', 'Cinema 21:9'],
    ['zoom', 'Zoom to fill'],
    ['stretch', 'Stretch to fill'],
  ],
  upscaling: [
    ['ai', 'AI (adaptive): a neural network picked for each stream'],
    ['standard', 'Standard'],
    ['high', 'High quality (more GPU; Standard on low-power boxes)'],
    ['fast', 'Fast (weak PCs)'],
  ],
  deband: [
    [false, 'Off'],
    [true, 'On (smooths blocky gradients)'],
  ],
  toneMapping: [
    ['auto', 'Automatic'],
    ['natural', 'Natural'],
    ['bright', 'Bright'],
  ],
  hdrPeak: [
    ['fixed', 'Standard (smooth 4K HDR)'],
    ['dynamic', 'Scene by scene (more GPU)'],
  ],
  matchRate: [
    ['films', 'Films and episodes'],
    ['off', 'Off'],
  ],
  hdrOutput: [
    ['always', 'Always on'],
    ['auto', 'HDR films only'],
    ['off', 'Off (convert to SDR)'],
  ],
  audioLang: [
    ['auto', 'Stream default'],
    ['en', 'English'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['it', 'Italian'],
    ['pt', 'Portuguese'],
    ['nl', 'Dutch'],
    ['pl', 'Polish'],
    ['tr', 'Turkish'],
    ['ar', 'Arabic'],
    ['hi', 'Hindi'],
    ['ur', 'Urdu'],
    ['ro', 'Romanian'],
    ['el', 'Greek'],
    ['sv', 'Swedish'],
  ],
  speakers: [
    ['auto', 'Automatic (surround if supported)'],
    ['stereo', 'Stereo (TV speakers)'],
  ],
  passthrough: [
    [false, 'Off'],
    [true, 'On (soundbar / AV receiver)'],
  ],
  nightMode: [
    ['off', 'Off'],
    ['night', 'Night mode (quieter peaks)'],
    ['level', 'Even volume (louder dialogue)'],
  ],
  subLang: [
    ['en', 'English'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['it', 'Italian'],
    ['pt', 'Portuguese'],
    ['nl', 'Dutch'],
    ['pl', 'Polish'],
    ['tr', 'Turkish'],
    ['ar', 'Arabic'],
    ['hi', 'Hindi'],
    ['ur', 'Urdu'],
    ['ro', 'Romanian'],
    ['el', 'Greek'],
    ['sv', 'Swedish'],
  ],
  subSize: [
    ['small', 'Small'],
    ['medium', 'Medium'],
    ['large', 'Large'],
    ['xlarge', 'Extra large'],
  ],
  subBackground: [
    ['box', 'Dark box (easiest to read)'],
    ['outline', 'Outline only'],
  ],
};

/** Sound output: cycles through what this machine actually has (HDMI ports, jack, USB…). */
function AudioOutputRow({ settings, update }) {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .invoke('audio:outputs')
      .then(setList)
      .catch(() => setList({ outputs: [{ id: 'auto', label: 'Automatic' }] }));
  }, []);
  const outs = list?.outputs || [];
  const cur = settings.audioDevice || 'auto';
  const idx = Math.max(
    0,
    outs.findIndex((o) => o.id === cur)
  );
  const next = async () => {
    if (busy || outs.length < 2) return;
    const o = outs[(idx + 1) % outs.length];
    setBusy(true);
    try {
      await update({ audioDevice: o.id });
      toast(`Sound: ${o.label}`);
    } catch (e) {
      toast(`Couldn't switch output: ${e.message}`, 5000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Focusable className="setting-row" onSelect={next}>
      <span>Audio output</span>
      <span className="setting-value">
        {!list ? 'Checking…' : busy ? 'Switching…' : outs[idx]?.label || 'Automatic'} {outs.length > 1 && <span className="muted">›</span>}
      </span>
    </Focusable>
  );
}

function Cycle({ label, k, settings, update, autoFocus }) {
  const opts = OPTIONS[k];
  const idx = Math.max(
    0,
    opts.findIndex(([v]) => v === settings[k])
  );
  const next = () => update({ [k]: opts[(idx + 1) % opts.length][0] });
  return (
    <Focusable className="setting-row" onSelect={next} autoFocus={autoFocus}>
      <span>{label}</span>
      <span className="setting-value">
        {k === 'theme' && <i className="swatch" style={{ background: THEMES[settings.theme]?.accent }} />}
        {opts[idx][1]} <span className="muted">›</span>
      </span>
    </Focusable>
  );
}

/** ◀ ▶ adjusts a number (OK resets it to the middle). */
function Slider({ label, k, settings, update, min = -50, max = 50, step = 5, format = (v) => (v > 0 ? `+${v}` : `${v}`), zero = 0 }) {
  const ref = useRef(null);
  const v = Number(settings[k] ?? zero);
  const set = (nv) => {
    const c = Math.max(min, Math.min(max, nv));
    if (c !== v) update({ [k]: c });
  };
  useKeyHandler(
    (action) => {
      if (document.activeElement !== ref.current || (action !== 'left' && action !== 'right')) return false;
      set(v + (action === 'right' ? step : -step));
      return true;
    },
    { priority: 30 }
  );
  const pct = ((v - min) / (max - min)) * 100;
  const zpct = ((zero - min) / (max - min)) * 100;
  return (
    <Focusable ref={ref} className="setting-row slider-row" onSelect={() => set(zero)}>
      <span>{label}</span>
      <span className="setting-value slider-value">
        <span className="slider-track">
          <i className="slider-fill" style={{ left: `${Math.min(pct, zpct)}%`, width: `${Math.abs(pct - zpct)}%` }} />
          <i className="slider-knob" style={{ left: `${pct}%` }} />
        </span>
        <span className="slider-num">{format(v)}</span>
      </span>
    </Focusable>
  );
}

/** A read-only line (not focusable): version numbers and the like. */
function InfoRow({ label, value }) {
  return (
    <div className="setting-row is-static">
      <span>{label}</span>
      {value && <span className="setting-value muted">{value}</span>}
    </div>
  );
}

const cleanErr = (e) => String(e?.message || e || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Runs a slow job once: repeat presses are ignored until it finishes. */
function useJob() {
  const [busy, setBusy] = useState({});
  const running = useRef(new Set());
  const run = async (name, fn) => {
    if (running.current.has(name)) return;
    running.current.add(name);
    setBusy((b) => ({ ...b, [name]: true }));
    try {
      await fn();
    } catch (e) {
      toast(cleanErr(e) || 'Something went wrong', 5000);
    } finally {
      running.current.delete(name);
      setBusy((b) => ({ ...b, [name]: false }));
    }
  };
  return { busy, run };
}

/** What's updating in the background (playlist, TV guide, channel logos). */
function SyncRow() {
  const tasks = useStore((s) => s.sync.tasks);
  return (
    <div className="setting-row is-static">
      <span>Background updates</span>
      <span className="setting-value muted">{tasks.length ? `${tasks.join(' · ')}…` : 'Up to date'}</span>
    </div>
  );
}

/**
 * API keys pasted on a phone (long keys are a pain to type with a remote): a QR
 * code opens a one-use form on the phone; the keys come back, are checked and saved.
 */
function PhoneKeysRow({ saveTmdbKey, saveAiKey, saveGuideUrls }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    return api.on(PHONE_EVENTS.keys, async (k = {}) => {
      setOpen(false);
      if (k.tmdbKey) await saveTmdbKey(k.tmdbKey);
      if (k.aiKey) await saveAiKey(k.aiKey);
      if (k.guideUrls) await saveGuideUrls(k.guideUrls);
    });
  }, [open, saveTmdbKey, saveAiKey, saveGuideUrls]);
  return (
    <>
      <Action label="Paste API keys and TV guides from your phone" value="Show code ›" onSelect={() => setOpen(true)} />
      {open && (
        <Modal onClose={() => setOpen(false)} className="phone-keys" priority={150}>
          <h2>API keys and TV guides from your phone</h2>
          <PhoneQr
            kind="keys"
            title="Scan with your phone"
            text="Same Wi-Fi as this TV. Paste the TMDB and/or Anthropic key, and any extra TV guide addresses, then press Send: the TV checks and saves them."
          />
          <div className="row-buttons">
            <Focusable className="btn btn-primary" onSelect={() => setOpen(false)}>
              Close
            </Focusable>
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * Android: a newer ONYX APK (the release the CI publishes) — downloaded and handed
 * to Android's installer, which asks to confirm.
 */
function AndroidUpdateRow({ version }) {
  const [state, setStateLocal] = useState({ busy: '', latest: null, url: null });
  const check = async () => {
    setStateLocal({ busy: 'Checking…' });
    try {
      const r = await api.invoke('android:update:check');
      setStateLocal({ busy: '', latest: r.latest, url: r.newer ? r.url : null });
      if (!r.newer) toast(`ONYX ${version} is the newest`);
    } catch (e) {
      setStateLocal({ busy: '' });
      toast(e.message || 'Couldn’t check for updates', 5000);
    }
  };
  const install = async () => {
    setStateLocal((s) => ({ ...s, busy: 'Downloading…' }));
    try {
      await api.invoke('android:update:install', { url: state.url });
      setStateLocal((s) => ({ ...s, busy: '' }));
    } catch (e) {
      setStateLocal((s) => ({ ...s, busy: '' }));
      toast(e.message || 'Update failed', 6000);
    }
  };
  if (state.url)
    return <Action label={`Install ONYX ${state.latest}`} value={state.busy || 'Download and install ›'} onSelect={() => !state.busy && install()} />;
  return <Action label="Check for updates" value={state.busy || (state.latest ? 'Up to date' : '')} onSelect={() => !state.busy && check()} />;
}

function ButtonMappingRow() {
  const [open, setOpen] = useState(false);
  const n = useStore((s) => Object.keys(s.settings?.remoteLearned || {}).length + Object.keys(s.settings?.remoteLearnedKeys || {}).length);
  return (
    <>
      <Action label="Button mapping" value={n ? `${n} button${n === 1 ? '' : 's'} set ›` : 'Set each remote button ›'} onSelect={() => setOpen(true)} />
      {open && <ButtonMapping onClose={() => setOpen(false)} />}
    </>
  );
}

function RemoteButtonsRow() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action label="Remote buttons" value="What each button does · test ›" onSelect={() => setOpen(true)} />
      {open && <RemoteButtons onClose={() => setOpen(false)} />}
    </>
  );
}

/** Menus vs screen size, for spotting a window that doesn't fit ("1920×1080 · fits · 2×"). */
function screenFit() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const sw = window.screen.width;
  const sh = window.screen.height;
  const fits = Math.abs(w - sw) <= 2 && Math.abs(h - sh) <= 2;
  const px = `${Math.round(sw * devicePixelRatio)}×${Math.round(sh * devicePixelRatio)}`;
  return `${px} · menus ${w}×${h} of ${sw}×${sh}${fits ? ' · fits' : ' · DOESN’T FIT'} · ${devicePixelRatio}×`;
}

/** Settings → System: the device's error log (errors the safety net caught). OK clears it. */
function ErrorLogRow() {
  const [list, setList] = useState(null);
  useEffect(() => {
    api
      .invoke('app:errors')
      .then(setList)
      .catch(() => setList([]));
  }, []);
  if (!list) return null;
  const last = list[list.length - 1];
  const when = last ? new Date(last.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const total = list.reduce((n, e) => n + (e.count || 1), 0);
  return (
    <Action
      label="Error log"
      value={last ? `${total} error${total > 1 ? 's' : ''} · last ${when}: ${last.message.slice(0, 60)} · OK to clear` : 'No errors'}
      onSelect={last ? () => api.invoke('app:errors-clear').then(setList) : undefined}
    />
  );
}

/** How well the guide matched: sources, channels matched, guides corrected. Refreshes with the guide. */
function GuideStatus({ pid }) {
  const ver = useStore((s) => s.epgVersion);
  const [st, setSt] = useState(null);
  useEffect(() => {
    api
      .invoke('epg:status', { profileId: pid })
      .then(setSt)
      .catch(() => setSt(null));
  }, [pid, ver]);
  if (!st) return null;
  const src = st.sources
    .map((x) => (x.error ? `${x.name}: unavailable` : `${x.name}: ${x.channels ? `${x.channels} channels` : `${x.kept} listings`}`))
    .join(' · ');
  const bits = [`${st.matched} re-matched`];
  if (st.ai) bits.push(`${st.ai} with Claude's help`);
  if (st.fixed) bits.push(`${st.fixed} by hand`);
  const issues = [st.unmatched.length ? `${st.unmatched.length} without a guide` : 'Every channel has a guide'];
  if (st.offsets.length) issues.push(`${st.offsets.length} guide${st.offsets.length > 1 ? 's' : ''} put right (times were out)`);
  return (
    <>
      <Action label="Guide sources" value={src} />
      <Action label="Channels matched" value={bits.join(' · ')} />
      <Action label="Guide checks" value={issues.join(' · ')} />
      <p className="muted setting-note">To fix one channel: highlight it in Live TV and press ≡ → Fix TV guide for this channel.</p>
    </>
  );
}

function Action({ label, value, onSelect, danger }) {
  return (
    <Focusable className={`setting-row ${danger ? 'is-danger' : ''}`} onSelect={onSelect}>
      <span>{label}</span>
      {value && <span className="setting-value muted">{value}</span>}
    </Focusable>
  );
}

/**
 * Settings in seven groups. The box also has Controllers (Bluetooth pairing).
 * Android shows only what its player supports.
 */
function tabsFor(info) {
  return [
    { id: 'general', label: 'General' },
    { id: 'picture', label: 'Picture' },
    { id: 'sound', label: 'Sound' },
    { id: 'subs', label: 'Subtitles' },
    { id: 'library', label: 'Library' },
    { id: 'parental', label: 'Parental' },
    ...(info?.updater ? [{ id: 'controllers', label: 'Controllers' }] : []),
    { id: 'system', label: 'System' },
  ];
}
const memory = { tab: 'general' };

const PICTURE_RESET = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  gamma: 0,
  aspect: 'auto',
  upscaling: 'standard',
  deband: false,
  toneMapping: 'auto',
  hdrPeak: 'fixed',
  deinterlace: false,
};

export function Settings() {
  const settings = useStore((s) => s.settings);
  const viewer = useStore((s) => s.viewer);
  const pid = useStore((s) => s.profileId);
  const epgStatus = useStore((s) => s.epgStatus);
  const catalog = useStore((s) => s.catalog);
  const profiles = useStore((s) => s.profiles);
  const [info, setInfo] = useState(null);
  const TABS = tabsFor(info);
  const [tabState, setTab] = useState(memory.tab);
  const tab = TABS.some((t) => t.id === tabState) ? tabState : TABS[0].id;
  const android = info?.platform === 'android';
  const body = useRef(null);
  useEffect(() => {
    api.invoke('app:info').then(setInfo);
  }, []);
  const changeTab = (id) => {
    memory.tab = id;
    setTab(id);
  };
  useTabCycle(TABS, tab, changeTab, () => requestAnimationFrame(() => focusFirst(body.current)));

  const update = async (patch) => {
    const s = await api.invoke('settings:update', patch);
    if (patch.theme) applyTheme(patch.theme);
    if ('boldFocus' in patch) applyFocusStyle(patch.boldFocus);
    if ('overscan' in patch) applyScreenFit(patch.overscan);
    setState({ settings: s });
    if ('artSource' in patch || 'tmdbKey' in patch) clearArtCache();
    if ('logoSource' in patch || 'liveOrder' in patch || 'guideRegion' in patch) reloadCatalog().catch(() => {});
  };
  const saveTmdbKey = async (key) => {
    if (!key) return update({ tmdbKey: '' });
    try {
      await api.invoke('art:testKey', key);
      await update({ tmdbKey: key });
      toast('TMDB key saved — artwork will appear as you browse');
    } catch (e) {
      toast(e.message || 'That key did not work', 5000);
    }
  };
  const saveAiKey = async (key) => {
    if (!key) return update({ aiKey: '' });
    try {
      await api.invoke('ai:testKey', key);
      await update({ aiKey: key, ai: true });
      toast('Claude key saved — titles are being put into English in the background', 4000);
    } catch (e) {
      toast(e.message || 'That key did not work', 5000);
    }
  };
  const profile = profiles.list.find((p) => p.id === pid);
  const job = useJob();
  const C = (label, k) => <Cycle label={label} k={k} settings={settings} update={update} />;
  // Guide sources changed: fetch the guide again in the background.
  // (debounced: the region is chosen by pressing OK through the list)
  const guideTimer = useRef(null);
  const reloadGuide = () => {
    clearTimeout(guideTimer.current);
    guideTimer.current = setTimeout(() => loadEpg(pid, true), 4000);
  };
  const ms = (v) => (v === 0 ? 'In sync' : `${v > 0 ? '+' : ''}${v} ms`);

  const col = (children, group = 'settings-a') => (
    <div className="settings-col" data-focus-group={group} data-focus-trap="down">
      {children}
    </div>
  );

  const pages = {
    general: (
      <>
        {col(
          <>
            <h2>Theme</h2>
            {C('Theme', 'theme')}
            {C('Screen fit: menus', 'overscan')}
            {C('Screen fit: player', 'osdOverscan')}
            <InfoRow label="Screen" value={screenFit()} />
            <Toggle label="Button hints" on={settings.showHints !== false} onChange={(on) => update({ showHints: on })} />
            <Toggle label="Navigation sounds" on={settings.uiSounds !== false} onChange={(on) => update({ uiSounds: on })} />
            <Toggle label="High-contrast focus" on={!!settings.boldFocus} onChange={(on) => update({ boldFocus: on })} />
          </>
        )}
        {col(
          <>
            <h2>Playback</h2>
            {C('Playback quality', 'maxQuality')}
            <Toggle
              label="Duplicate titles: best quality only"
              on={settings.dedupe !== false}
              onChange={(on) => update({ dedupe: on }).then(() => refreshView())}
            />
            {C('Live stream format', 'liveFormat')}
            {C('Hide on-screen controls after', 'osdTimeoutSec')}
            {C('Screensaver when paused', 'screensaverMin')}
            <Toggle label="Back keeps live TV playing in a corner" on={settings.pipOnBack !== false} onChange={(on) => update({ pipOnBack: on })} />
            <TextField
              label="Sport reminders: your teams"
              value={settings.sportTeams || ''}
              onChange={(v) => update({ sportTeams: v })}
              placeholder="e.g. Arsenal, England rugby (comma separated)"
            />
            {info?.updater && (
              <>
                <RemoteButtonsRow />
                <ButtonMappingRow />
              </>
            )}
          </>,
          'settings-b'
        )}
      </>
    ),
    picture: col(
      <>
        <h2>Image</h2>
        {(info?.tvControl || info?.updater || android) && C('Match frame rate', 'matchRate')}
        {(info?.tvControl || info?.updater) && C('HDR on the TV', 'hdrOutput')}
        {!android && (
          <>
            {C('Aspect ratio', 'aspect')}
            {C('Upscaling', 'upscaling')}
            {C('Debanding', 'deband')}
            {C('HDR to SDR', 'toneMapping')}
            {C('HDR brightness', 'hdrPeak')}
            {C('Deinterlacing', 'deinterlace')}
            {C('Hardware decoding', 'hwdec')}
            <Action label="Reset picture settings" onSelect={() => update(PICTURE_RESET).then(() => toast('Picture settings reset'))} />
          </>
        )}
        {android && <InfoRow label="HDR" value="HDR10, HLG and Dolby Vision go to the TV as they are" />}
      </>
    ),
    sound: (
      <>
        {col(
          <>
            <h2>Output</h2>
            {android ? (
              <InfoRow label="Sound" value="Through this device’s own sound settings · Dolby and DTS go to the TV or receiver as they are" />
            ) : (
              <>
                <AudioOutputRow settings={settings} update={update} />
                {C('Speakers', 'speakers')}
                {C('Dolby / DTS passthrough', 'passthrough')}
              </>
            )}
          </>
        )}
        {col(
          <>
            <h2>Listening</h2>
            {C('Audio language', 'audioLang')}
            {!android && (
              <>
                {C('Volume levelling', 'nightMode')}
                <Slider label="Lip-sync delay" k="audioDelayMs" settings={settings} update={update} min={-500} max={500} step={25} format={ms} />
              </>
            )}
          </>,
          'settings-b'
        )}
      </>
    ),
    subs: col(
      <>
        <h2>Subtitles</h2>
        <Toggle label="Subtitles" on={settings.subMode === 'on'} onChange={(on) => update({ subMode: on ? 'on' : 'off' })} />
        {C('Preferred language', 'subLang')}
        {C('Size', 'subSize')}
        {C('Background', 'subBackground')}
      </>
    ),
    library: (
      <>
        {col(
          <>
            <h2>Playlist · {profile?.name}</h2>
            <Action label="Switch or edit playlists" onSelect={() => setState({ boot: 'login' })} />
            <Action
              label="Refresh channels & library now"
              value={catalog ? `Updated ${new Date(catalog.fetchedAt).toLocaleString()}` : ''}
              onSelect={() => activateProfile(pid, { force: true })}
            />
            <Action
              label="Refresh TV guide now"
              value={job.busy.epg ? 'Refreshing…' : epgStatus}
              onSelect={() =>
                job.run('epg', async () => {
                  const r = await loadEpg(pid, true);
                  if (!r.ok) throw new Error(`Guide refresh failed: ${r.error}`);
                  toast('Guide refreshed');
                })
              }
            />
            {C('Auto-refresh library', 'catalogTtlHours')}
            {C('Auto-refresh guide', 'epgTtlHours')}
            <Toggle
              label="Freeview guide (UK channels, accurate times)"
              on={settings.guideFreeview !== false}
              onChange={(on) => (update({ guideFreeview: on }), reloadGuide())}
            />
            <Cycle label="Regional listings (BBC One, ITV, Channel 4)" k="guideRegion" settings={settings} update={(v) => (update(v), reloadGuide())} />
            <TextField
              label="Extra TV guides"
              value={settings.guideUrls || ''}
              onChange={(v) => (update({ guideUrls: v }), reloadGuide())}
              placeholder="XMLTV guide addresses, separated by spaces"
              urlKeys
            />
            <GuideStatus pid={pid} />
            <SyncRow />
            <Action
              label="Clear cached data & images"
              value={job.busy.clear ? 'Clearing…' : ''}
              onSelect={() =>
                job.run('clear', async () => {
                  if (
                    !(await confirmDialog({
                      title: 'Clear caches?',
                      message: 'Channel lists, guide data and posters will be downloaded again.',
                      confirmLabel: 'Clear',
                      danger: true,
                    }))
                  )
                    return;
                  toast('Clearing…');
                  await api.invoke('cache:clear', { profileId: pid });
                  activateProfile(getState().profileId, { force: true });
                })
              }
            />
          </>
        )}
        {col(
          <>
            <h2>Artwork</h2>
            <TextField label="TMDB API key" value={settings.tmdbKey || ''} mask onChange={saveTmdbKey} placeholder="Free at themoviedb.org → Settings → API" />
            <PhoneKeysRow
              saveTmdbKey={saveTmdbKey}
              saveAiKey={saveAiKey}
              saveGuideUrls={async (v) => {
                await update({ guideUrls: v });
                reloadGuide();
                toast('TV guides saved · the guide is reloading');
              }}
            />
            {C('Movie & series artwork', 'artSource')}
            {C('Channel order', 'liveOrder')}
            {C('Channel logos', 'logoSource')}
            {!android && C('Trailers', 'trailers')}
            <Action
              label="Re-match channel logos now"
              value={job.busy.logos ? 'Matching…' : ''}
              onSelect={() =>
                job.run('logos', async () => {
                  toast('Matching channel logos…');
                  const r = await api.invoke('art:refreshLogos', { profileId: pid });
                  if (!r) throw new Error("Couldn't update channel logos (check the connection)");
                  toast(`Channel logos updated · ${r.hits.toLocaleString()} of ${r.total.toLocaleString()} matched`);
                })
              }
            />
            <p className="credits-note">
              Movie and TV artwork from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Channel logos from tv-logo/tv-logos
              (github.com/tv-logo/tv-logos, for personal use) and the iptv-org open database.
            </p>

            <h2>AI (Claude)</h2>
            <TextField label="Anthropic API key" value={settings.aiKey || ''} mask onChange={saveAiKey} placeholder="console.anthropic.com → API keys" />
            {settings.aiKey && <Toggle label="English titles, AI search & picks" on={settings.ai !== false} onChange={(v) => update({ ai: v })} />}
            <p className="credits-note">
              Film and series names and descriptions in British English, search suggestions as you type, and a “Picked For You” row on Home. Uses your own
              Anthropic API key (pay-as-you-go; results are cached). Titles you watch and favourite are sent to Anthropic to make picks.
            </p>
          </>,
          'settings-b'
        )}
      </>
    ),
    parental: col(
      <>
        <h2>Parental</h2>
        {!viewer?.kids && <AdultRows settings={settings} />}
        <h2>Who's watching</h2>
        <ProfileRows />
      </>
    ),
    controllers: <ControllerSettings />,
    system: (
      <>
        {col(
          <>
            <h2>Updates</h2>
            <InfoRow label="Version" value={info ? `${info.version}${info.build ? ` · build ${info.build}` : ''}` : ''} />
            {android && <AndroidUpdateRow version={info?.version} />}
            {info?.updater && (
              <>
                <UpdateRow />
                <ProvisionRow />
                <NetworkRow />
                <HealthRow />
              </>
            )}
            <SyncSettings />
            <ErrorLogRow />
          </>
        )}
        {col(
          <>
            <h2>Power</h2>
            <Action label="Sleep" value="Stops playback, screen off · any key wakes" onSelect={() => sleep()} />
            <Action label="Quit ONYX" value={info?.updater ? 'Restarts the app' : 'Back to the home screen'} danger onSelect={() => quitApp()} />
          </>,
          'settings-b'
        )}
      </>
    ),
  };

  return (
    <div className="settings">
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      <PillTabs tabs={TABS} active={tab} onChange={changeTab} group="settings-tabs" onSelected={() => requestAnimationFrame(() => focusFirst(body.current))} />
      <div className="settings-cols" ref={body} key={tab}>
        {pages[tab]}
      </div>
    </div>
  );
}

/** On/Off switch row. */
function Toggle({ label, on, onChange }) {
  return (
    <Focusable className="setting-row" onSelect={() => onChange(!on)}>
      <span>{label}</span>
      <span className={`switch ${on ? 'is-on' : ''}`} role="switch" aria-checked={on}>
        <i />
      </span>
    </Focusable>
  );
}

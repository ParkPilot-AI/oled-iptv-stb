import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  useStore,
  setState,
  boot,
  toggleFavorite,
  favRegistry,
  activateProfile,
  getState,
  powerOff,
  toast,
  sleep,
  wake,
  watchNow,
  play,
  resumeEntry,
  openItem,
} from './lib/store.js';
import { dispatchKey, dispatchKeyUp, setLongPressHandler, useBack, useKeyHandler, keyAction, setKeyOverrides, overridesFrom } from './nav/keys.js';
import { VolumeHud, changeVolume } from './components/VolumeHud.jsx';
import { JobModal, useProvision } from './components/SystemUpdate.jsx';
import { startControllerWatch, btJustConnected } from './lib/controllers.js';
import { startGamepadNav, padName } from './lib/gamepad.js';
import { noteInput, configureFeedback } from './lib/feedback.js';
import { HintBar } from './components/HintBar.jsx';
import { api } from './lib/api.js';
import { focusFirst, focusGroup, focusByKey, recoverFocus } from './nav/spatial.js';
import { NavRail } from './components/NavRail.jsx';
import { ConfirmHost, ToastHost, usePixelShift } from './components/Modal.jsx';
import { AskEvents } from './components/AskOnyx.jsx';
import { openAsk } from './lib/ask.js';
import { useReminders } from './lib/reminders.js';
import { useCloudSync } from './lib/cloudsync.js';
import { ReminderPrompt } from './components/ReminderPrompt.jsx';
import { Screensaver, useIdle } from './components/Screensaver.jsx';
import { Focusable } from './components/Focusable.jsx';
import { ItemMenu, openItemMenu } from './components/ItemMenu.jsx';
import { GuideFix } from './components/GuideFix.jsx';
import { Home } from './views/Home.jsx';
import { presetSearch } from './lib/searchMemory.js';
import { LogoIntro, StartupIntro, introPlayed } from './components/LogoIntro.jsx';
import { ErrorBoundary, watchErrors } from './components/ErrorBoundary.jsx';

// Screens load when first opened (Home is in the main bundle), so ONYX starts
// faster on slower boxes; once Home is up, the rest load quietly in the background.
const SCREENS = {
  LiveTV: () => import('./views/LiveTV.jsx'),
  Library: () => import('./views/Library.jsx'),
  Favorites: () => import('./views/Favorites.jsx'),
  Search: () => import('./views/Search.jsx'),
  Settings: () => import('./views/Settings.jsx'),
  Media: () => import('./views/Media.jsx'),
  Login: () => import('./views/Login.jsx'),
  WhoIsWatching: () => import('./views/WhoIsWatching.jsx'),
  MovieDetail: () => import('./views/MovieDetail.jsx'),
  SeriesDetail: () => import('./views/SeriesDetail.jsx'),
  PersonPage: () => import('./components/People.jsx'),
};
const screen = (name) => lazy(() => SCREENS[name]().then((m) => ({ default: m[name] })));
const LiveTV = screen('LiveTV');
const Library = screen('Library');
const Favorites = screen('Favorites');
const Search = screen('Search');
const Settings = screen('Settings');
const Media = screen('Media');
const Login = screen('Login');
const WhoIsWatching = screen('WhoIsWatching');
const MovieDetail = screen('MovieDetail');
const SeriesDetail = screen('SeriesDetail');
const PersonPage = screen('PersonPage');
let warmed = false;
function warmScreens() {
  if (warmed) return;
  warmed = true;
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  const names = Object.keys(SCREENS);
  const next = () => {
    const n = names.shift();
    if (!n) return;
    SCREENS[n]()
      .catch(() => {})
      .finally(() => idle(next));
  };
  idle(next);
}

const OsdApp = lazy(() => import('./osd/OsdApp.jsx'));

export default function App() {
  if (location.hash.startsWith('#osd')) {
    watchErrors('osd');
    return (
      // The player overlay: if it fails, it hides (the video keeps playing; Back still stops it).
      <ErrorBoundary name="osd" silent>
        <Suspense fallback={null}>
          <OsdApp />
        </Suspense>
      </ErrorBoundary>
    );
  }
  watchErrors('ui');
  return <MainApp />;
}

const UI_SCREENSAVER_MS = 10 * 60 * 1000;

function MainApp() {
  const bootState = useStore((s) => s.boot);
  const rootRef = useRef(null);
  const fbSettings = useStore((s) => s.settings);
  useEffect(() => configureFeedback(fbSettings || {}), [fbSettings]);
  // No screensaver while a video plays (full screen or mini-player): the menus get no key presses
  // then, so the idle timer would run out behind the film. It starts afresh afterwards.
  const watching = useStore((s) => s.playerFull || !!s.docked);
  const [idle, setIdle] = useIdle(UI_SCREENSAVER_MS, !watching);
  const idleRef = useRef(idle);
  idleRef.current = idle;
  usePixelShift(rootRef, 120000, true);
  // Game controllers (USB or Bluetooth) drive the menus like a remote.
  // Never leave the remote with nothing selected: if the focused button vanished
  // (a row re-rendered) or the window just got focus back, select the nearest one.
  useEffect(() => {
    const check = () => {
      const st = getState();
      if (st.sleeping || st.playerFull || !document.hasFocus()) return;
      recoverFocus();
    };
    const t = setInterval(check, 700);
    // Focus dropped to nothing (the focused card was windowed out of a grid, a row
    // re-rendered): pick the nearest at the next frame instead of waiting for the timer.
    const onOut = (e) => !e.relatedTarget && requestAnimationFrame(check);
    window.addEventListener('focus', check);
    document.addEventListener('focusout', onOut);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', check);
      document.removeEventListener('focusout', onOut);
    };
  }, []);

  useEffect(() => {
    const stop = startGamepadNav({ enabled: () => true });
    const onConnect = (e) => {
      const name = padName(e.gamepad?.id);
      // Bluetooth pads already get a toast (with battery) from the Bluetooth watch.
      setTimeout(() => !btJustConnected() && toast(`Controller connected · ${name}`, 4000), 2500);
    };
    const onGone = (e) => !btJustConnected(60000) && toast(`Controller disconnected · ${padName(e.gamepad?.id)}`, 4000);
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onGone);
    return () => {
      stop();
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onGone);
    };
  }, []);

  useEffect(() => {
    boot().catch((e) => setState({ boot: 'login', catalogStatus: { error: e.message } }));
  }, []);

  // Remote buttons read straight from the remote (electron/remote.js) arrive as key
  // names; turn them into key events like the controller does.
  useEffect(() => {
    return api.on('remote:key', ({ key, type, repeat } = {}) => {
      const ev = new KeyboardEvent(type === 'keyup' ? 'keyup' : 'keydown', { key, repeat: !!repeat, bubbles: true, cancelable: true });
      ev.onyxRemote = true;
      window.dispatchEvent(ev);
    });
  }, []);
  // Buttons taught in Button mapping, by the key name the window gets.
  const logoKey = useStore((s) => s.settings?.remoteLogoKey);
  const taughtKeys = useStore((s) => s.settings?.remoteLearnedKeys);
  useEffect(() => setKeyOverrides(overridesFrom({ remoteLogoKey: logoKey, remoteLearnedKeys: taughtKeys })), [logoKey, taughtKeys]);

  useEffect(() => {
    // The same button can arrive twice: from the window and read from the remote.
    const recent = new Map(); // action → { t, remote }
    const onKey = (e) => {
      const a0 = keyAction(e);
      if (a0 && !e.repeat) {
        const r = recent.get(a0);
        const now = performance.now();
        if (r && now - r.t < 250 && r.remote !== !!e.onyxRemote) {
          e.preventDefault();
          return;
        }
        recent.set(a0, { t: now, remote: !!e.onyxRemote });
      }
      noteInput(e);
      // Asleep: the first key (or controller button) only wakes the screen.
      if (getState().sleeping) {
        e.preventDefault();
        wake();
        return;
      }
      // Wayland, full-screen video: the (see-through) menus shouldn't act on keys.
      if (getState().playerFull && document.documentElement.classList.contains('wl')) {
        e.preventDefault();
        return;
      }
      const act = keyAction(e);
      // Nothing selected: a direction or OK selects the nearest item rather than being lost.
      if (['up', 'down', 'left', 'right', 'enter'].includes(act) && (!document.activeElement || document.activeElement === document.body) && recoverFocus()) {
        e.preventDefault();
        return;
      }
      if (act === 'sleep') {
        e.preventDefault();
        sleep();
        return;
      }
      if (act === 'volUp' || act === 'volDown' || act === 'mute') {
        e.preventDefault();
        changeVolume(act);
        return;
      }
      if (idleRef.current) {
        // First key only wakes the screen.
        e.preventDefault();
        setIdle(false);
        return;
      }
      dispatchKey(e);
    };
    const onKeyUp = (e) => !idleRef.current && dispatchKeyUp(e);
    // Hold OK on a card → add/remove Favourites (no F key needed on a remote).
    setLongPressHandler((el) => {
      const item = favRegistry.get(el.dataset.fav);
      if (item) toggleFavorite(item);
    });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      setLongPressHandler(null);
    };
  }, [setIdle]);

  // Info (Y on a controller) on a film or series poster: floating trailer preview
  // beside the grid. Info again, or Back, closes it; OK still opens the title.
  useKeyHandler(
    (action) => {
      if (action !== 'info') return false;
      const key = document.activeElement?.dataset?.fav;
      const d = getState().docked;
      if (d?.mode === 'peek') {
        api.invoke('player:command', { type: 'stop' }).catch(() => {});
        if (!key || (d.item?.from && `${d.item.from.kind}:${d.item.from.id}` === key)) return true;
      }
      if (!key || !/^(movie|series):/.test(key)) return false;
      const item = favRegistry.get(key);
      const s = getState().settings;
      if (!item) return false;
      if (!s?.tmdbKey || s.trailers === false) {
        toast('Trailer previews need a TMDB key (Settings → Library)', 3500);
        return true;
      }
      toast(`Loading trailer · ${item.name}`, 1800);
      api
        .invoke('trailer:play', {
          profileId: getState().profileId,
          item: { kind: item.kind, id: item.id, name: item.name, year: item.year, tmdbId: item.tmdbId },
          title: item.name,
          mode: 'peek',
        })
        .catch((e) => toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 3500));
      return true;
    },
    { priority: -10 }
  );
  useBack(
    () => {
      if (getState().docked?.mode !== 'peek') return false;
      api.invoke('player:command', { type: 'stop' }).catch(() => {});
      return true;
    },
    { priority: 50 }
  );

  // Remote buttons in the menus (Settings → Remote buttons lists them all).
  //  Home → Home screen · ≡ → side menu (and back) · logo → its chosen place
  //  ▷|| on a poster or channel → play it (when nothing is playing in the corner)
  useKeyHandler(
    (action) => {
      const s = getState();
      if (action === 'home') return (goTo('home'), true);
      if (action === 'guide') return (goTo('live'), true);
      if (action === 'ask') return (openAsk(), true);
      if (action === 'logo') {
        const to = s.settings?.remoteLogo || 'search';
        if (to === 'ask') openAsk();
        else if (to === 'sleep') sleep();
        else goTo(to);
        return true;
      }
      if (action === 'menu') {
        // On a poster or channel: its menu (play, favourite, details).
        const item = favRegistry.get(document.activeElement?.dataset?.fav);
        if (item && !document.activeElement.closest('.rail')) return (openItemMenu(item), true);
        if (document.activeElement?.closest('.rail')) focusFirst(document.querySelector('.content')) || focusFirst();
        else focusByKey(`rail-${s.section}`) || focusGroup('rail');
        return true;
      }
      if (action === 'playPause' && !s.docked) {
        const item = favRegistry.get(document.activeElement?.dataset?.fav);
        if (!item) return false;
        if (item.kind === 'live') play([item]);
        else watchNow(item);
        return true;
      }
      return false;
    },
    { priority: -5 }
  );
  // Opened from another app on the TV (Lumen's Continue watching and picks): resume a film or
  // episode, show a series, or search. On a cold start, wait for the playlist to be ready.
  useEffect(() => {
    let alive = true;
    const take = async () => {
      const req = await api.invoke('ui:takeOpen').catch(() => null);
      if (!req || !alive) return;
      for (let i = 0; i < 80 && alive && !getState().profileId; i++) await new Promise((r) => setTimeout(r, 250));
      if (!alive || !getState().profileId) return;
      const it = req.item;
      if (it && (it.kind === 'movie' || it.kind === 'episode')) resumeEntry({ item: it });
      else if (it && it.kind === 'series') openItem(it);
      else if (req.query) {
        presetSearch(req.query);
        goTo('search');
      }
    };
    take();
    const off = api.on('ui:open', take);
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  useEffect(
    () =>
      api.on('ui:navigate', ({ to } = {}) => {
        const s = getState();
        if (to === 'home') goTo('home');
        else if (to === 'guide') goTo('live');
        else if (to === 'logo') {
          const dest = s.settings?.remoteLogo || 'search';
          if (dest === 'ask') openAsk();
          else if (dest === 'sleep') sleep();
          else goTo(dest);
        }
      }),
    []
  );

  // Global: F toggles favorite on the focused item.
  useKeyHandler(
    (action) => {
      if (action !== 'fav') return false;
      const item = favRegistry.get(document.activeElement?.dataset?.fav);
      if (item) toggleFavorite(item);
      return !!item;
    },
    { priority: -10 }
  );

  return (
    <div className="app" ref={rootRef}>
      {bootState === 'loading' && <Splash text="Starting…" />}
      {(bootState === 'viewer' || bootState === 'login') && (
        <ErrorBoundary name={`boot:${bootState}`} resetKey={bootState}>
          <Suspense fallback={null}>
            {bootState === 'viewer' && <WhoIsWatching />}
            {bootState === 'login' && <Login />}
          </Suspense>
        </ErrorBoundary>
      )}
      {bootState === 'catalog' && <CatalogLoading />}
      {bootState === 'ready' && <Shell />}
      {bootState === 'ready' && <ProvisionPrompt />}
      {bootState === 'ready' && <ControllerWatch />}
      {bootState === 'ready' && <ItemMenu />}
      {bootState === 'ready' && <GuideFix />}
      <StartupIntro />
      <ConfirmHost />
      <AskEvents />
      <ReminderPrompt />
      <ReminderRunner />
      <ToastHost />
      {bootState === 'ready' && <DockCaption />}
      {bootState === 'ready' && <SyncPill />}
      {bootState === 'ready' && <HintBar />}
      <VolumeHud />
      {idle && <Screensaver />}
      <SleepScreen />
    </div>
  );
}

/**
 * Boxes upgraded to 1.2 by the 1.1 updater are missing Bluetooth/Flatpak until
 * 'stb-update provision' runs: ask once (it stays in Settings → System after that).
 */
/** Go to a section from anywhere (remote Home / logo buttons): closes a title page. */
function goTo(section) {
  setState({ detail: null, section });
  requestAnimationFrame(() => focusFirst(document.querySelector('.content')) || focusByKey(`rail-${section}`));
}

/** Programme reminders and your teams' matches (lib/reminders.js). */
function ReminderRunner() {
  useReminders();
  useCloudSync();
  return null;
}

/** Watch controllers in the background (connect/disconnect toasts). */
function ControllerWatch() {
  useEffect(() => startControllerWatch(), []);
  return null;
}

function ProvisionPrompt() {
  const settings = useStore((s) => s.settings);
  const { st, refresh } = useProvision();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (st?.needed && !settings?.provisionPrompted) {
      setOpen(true);
      api.invoke('settings:update', { provisionPrompted: true }).then((s) => setState({ settings: s }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.needed]);
  if (!open) return null;
  return <JobModal job="provision" onClose={() => setOpen(false)} onFinished={refresh} />;
}

function Splash({ text }) {
  // Under the start-up intro this stays empty (the intro shows the logo and status);
  // later loading screens show the finished logo.
  return <div className="splash">{introPlayed() ? <LogoIntro text={text} settled /> : null}</div>;
}

function CatalogLoading() {
  const st = useStore((s) => s.catalogStatus);
  const pid = useStore((s) => s.profileId);
  const ref = useRef(null);
  useEffect(() => {
    if (st.error) requestAnimationFrame(() => focusFirst(ref.current));
  }, [st.error]);
  if (!st.error) return <Splash text={st.stage || 'Loading playlist…'} />;
  return (
    <div className="splash" ref={ref}>
      <h2>Couldn’t load the playlist</h2>
      <p className="error-text">{st.error}</p>
      <div className="row-buttons">
        <Focusable className="btn btn-primary" autoFocus onSelect={() => activateProfile(pid)}>
          Retry
        </Focusable>
        <Focusable className="btn" onSelect={() => setState({ boot: 'login' })}>
          Change playlist
        </Focusable>
      </div>
    </div>
  );
}

/** Pure black while asleep (the screen is also switched off on the box). */
function SleepScreen() {
  const on = useStore((s) => s.sleeping);
  return on ? <div className="sleep-screen" /> : null;
}

const STARTED_AT = Date.now();
/** "Updating TV guide…" while background updates run — only around start-up (OLED). */
function SyncPill() {
  const tasks = useStore((s) => s.sync.tasks);
  const [early, setEarly] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setEarly(false), Math.max(0, 90000 - (Date.now() - STARTED_AT)));
    return () => clearTimeout(t);
  }, []);
  if (!early || !tasks.length) return null;
  return (
    <div className="sync-pill">
      <span className="spinner-sm" />
      {tasks[0]}…
    </div>
  );
}

/** Caption above the mini-player (the video itself is mpv's window, floating above). */
function DockCaption() {
  const d = useStore((s) => s.docked);
  if (!d || d.mode !== 'dock') return null;
  const it = d.item || {};
  return (
    <div className="dock-caption">
      <span className="live-dot" />
      {it.num ? `${it.num} · ` : ''}
      {it.name || 'Now playing'}
    </div>
  );
}

function Shell() {
  const section = useStore((s) => s.section);
  const detail = useStore((s) => s.detail);
  const contentRef = useRef(null);

  useEffect(() => {
    requestAnimationFrame(() => focusFirst(contentRef.current));
  }, []);

  // Mini-player / trailer preview: Play/Pause (X on a controller) goes back to
  // full screen, Stop closes it.
  useKeyHandler(
    (action) => {
      const d = getState().docked;
      if (!d) return false;
      if (action === 'playPause') {
        api.invoke('player:command', { type: d.mode === 'peek' ? 'stop' : 'undock' }).catch(() => {});
        return true;
      }
      if (action === 'stop') {
        api.invoke('player:command', { type: 'stop' }).catch(() => {});
        return true;
      }
      return false;
    },
    { priority: 40 }
  );

  // Base back behaviour: content → rail → (close the mini-player) → exit confirmation.
  useBack(
    () => {
      const inRail = document.activeElement?.closest('.rail');
      if (!inRail) {
        focusByKey(`rail-${getState().section}`) || focusGroup('rail');
        return true;
      }
      if (getState().docked) {
        api.invoke('player:command', { type: 'stop' }).catch(() => {});
        return true;
      }
      powerOff();
      return true;
    },
    { priority: -100 }
  );

  const View = {
    home: Home,
    live: LiveTV,
    movies: Library,
    series: Library,
    favorites: Favorites,
    search: Search,
    settings: Settings,
    media: Media,
  }[section];

  useEffect(() => warmScreens(), []);
  const home = () => {
    setState({ section: 'home', detail: null });
    requestAnimationFrame(() => focusByKey('rail-home') || focusGroup('rail'));
  };

  return (
    <div className="shell">
      <NavRail section={section} onSelect={(id) => setState({ section: id, detail: null })} />
      <main className="content" ref={contentRef} key={section}>
        <ErrorBoundary name={`section:${section}`} resetKey={section} onRecover={home} actionLabel={section === 'home' ? 'Try again' : 'Back to Home'}>
          <Suspense fallback={null}>
            <View section={section === 'series' ? 'series' : 'vod'} />
          </Suspense>
        </ErrorBoundary>
      </main>
      {detail && (
        <ErrorBoundary
          name={`detail:${detail.kind}`}
          resetKey={detail.item?.id ?? detail.person?.id}
          onRecover={() => setState({ detail: null })}
          actionLabel="Close"
        >
          <Suspense fallback={null}>
            {detail.kind === 'movie' && <MovieDetail item={detail.item} />}
            {detail.kind === 'series' && <SeriesDetail item={detail.item} />}
            {detail.kind === 'person' && <PersonPage key={detail.person.id} person={detail.person} back={detail.back} />}
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}

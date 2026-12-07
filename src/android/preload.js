// Android (NVIDIA Shield): sets up window.iptv — the API the UI uses everywhere —
// before the UI's modules load. Imported first by src/main.jsx (via @onyx/platform).
//
//  • main page (menus): the back end (src/android/backend.js) runs right here;
//  • player overlay page (#osd, a second WebView above the video): calls go through
//    the native side to the main page and back.
const N = window.OnyxNative;

function localEvents() {
  const map = new Map();
  return {
    on(ch, cb) {
      if (!map.has(ch)) map.set(ch, new Set());
      map.get(ch).add(cb);
      return () => map.get(ch)?.delete(cb);
    },
    emit(ch, data) {
      for (const cb of map.get(ch) || []) cb(data);
    },
  };
}

// Older Android WebViews (Fire OS 6/7): what the UI uses that they may lack.
if (N) {
  for (const T of [Array, String]) {
    if (!T.prototype.at)
      Object.defineProperty(T.prototype, 'at', {
        configurable: true,
        writable: true,
        value(i) {
          const n = Math.trunc(i) || 0;
          return this[n < 0 ? this.length + n : n];
        },
      });
  }
  if (!window.structuredClone) window.structuredClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
}

if (N && !window.iptv) {
  // The video is a native surface below this page: everything the page doesn't
  // paint stays see-through (the box's Wayland mode, html.wl).
  document.documentElement.classList.add('wl', 'android');
  // Laid out at 1920 CSS px wide like the box (4K at 2×), whatever the TV's density.
  document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=1920, user-scalable=no');
  // Remote and controller buttons, from the native side (Back, Menu, channel ±, …).
  window.__onyxKey = (type, key, repeat = false) => {
    const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : window;
    target.dispatchEvent(new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true }));
  };
  const events = localEvents();
  // The native side sends events (player state to the overlay, remote buttons …).
  window.__onyxEmit = (ch, data) => events.emit(ch, data);

  if (location.hash.startsWith('#osd')) {
    let seq = 0;
    const pending = new Map();
    window.__onyxReply = (id, ok, data) => {
      const p = pending.get(id);
      pending.delete(id);
      if (!p) return;
      if (ok) p.resolve(data);
      else p.reject(new Error(data));
    };
    window.iptv = {
      platform: 'android',
      invoke: (ch, arg) =>
        new Promise((resolve, reject) => {
          const id = `o${++seq}`;
          pending.set(id, { resolve, reject });
          N.invoke(id, ch, JSON.stringify(arg ?? null));
        }),
      on: events.on,
      send: () => {},
    };
  } else {
    const backend = import('./backend.js');
    // Events the back end sends to this page, plus native ones (__onyxEmit).
    const offs = new WeakMap();
    window.iptv = {
      platform: 'android',
      invoke: async (ch, arg) => (await backend).invoke(ch, arg),
      on(ch, cb) {
        const off1 = events.on(ch, cb);
        let off2 = null;
        let gone = false;
        backend.then((b) => {
          if (!gone) off2 = b.on(ch, cb);
        });
        const off = () => {
          gone = true;
          off1();
          off2?.();
        };
        offs.set(cb, off);
        return off;
      },
      send: () => {},
    };
  }
}

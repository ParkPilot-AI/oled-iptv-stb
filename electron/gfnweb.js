// GeForce NOW in ONYX: NVIDIA's web player (play.geforcenow.com) in a full-screen
// Chromium window. Sign-in happens inside the same window, so there's no hand-off
// to a browser, and video is decoded by Chromium (VA-API) rather than the Flatpak
// app's Vulkan video. Sign-in is remembered (its own persistent session).
/** "…Chrome/140… Electron/45… oled-iptv-player/1.4" → a plain Chrome user agent (NVIDIA checks the browser). */
export const plainUserAgent = (ua) => String(ua).replace(/\s(Electron|oled-iptv-player|ONYX)\/\S+/g, '');

/** Keys that close GeForce NOW and return to ONYX: Ctrl+Alt+Home, or Home on a remote. */
export const isExitKey = (input) => input.type === 'keyDown' && (input.key === 'BrowserHome' || (input.key === 'Home' && input.control && input.alt));

export const GFN_WEB_URL = 'https://play.geforcenow.com/';
export const GFN_WEB_TITLE = 'ONYX GeForce NOW';
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'notifications']);

/** Only NVIDIA's own pages (sign-in included) may load in this window. */
export function isNvidiaUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(geforcenow\.com|nvidia\.com|nvidiagrid\.net|nvgs\.nvidia\.cn)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function createGfnWebWindow(BrowserWindow, session, { onClosed } = {}) {
  const ses = session.fromPartition('persist:geforcenow');
  ses.setUserAgent(plainUserAgent(ses.getUserAgent()));
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED_PERMISSIONS.has(perm)));
  const win = new BrowserWindow({
    fullscreen: true,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: GFN_WEB_TITLE,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  const wc = win.webContents;
  // The way back to ONYX (seen before the page, even with keyboard lock on).
  wc.on('before-input-event', (e, input) => {
    if (isExitKey(input)) {
      e.preventDefault();
      win.close();
    }
  });
  // Sign-in pop-ups open in the same window; anything else is refused.
  wc.setWindowOpenHandler(({ url }) => {
    if (isNvidiaUrl(url)) wc.loadURL(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!isNvidiaUrl(url)) e.preventDefault();
  });
  win.on('closed', () => onClosed?.());
  win.loadURL(GFN_WEB_URL);
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  return win;
}

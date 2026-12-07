import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => path.join(here, 'src', p);

// Android (NVIDIA Shield, `vite build --mode android`): the back-end modules in
// electron/ run in the page, with Node/Electron APIs swapped for src/android/shims.
const androidAliases = [
  ['node:fs/promises', 'android/shims/fsp.js'],
  ['node:fs', 'android/shims/fs.js'],
  ['node:path', 'android/shims/path.js'],
  ['node:os', 'android/shims/os.js'],
  ['node:crypto', 'android/shims/crypto.js'],
  ['node:url', 'android/shims/url.js'],
  ['node:worker_threads', 'android/shims/worker_threads.js'],
  ['node:child_process', 'android/shims/child_process.js'],
  ['node:http', 'android/shims/http.js'],
  ['electron', 'android/shims/electron.js'],
  // electron/player.js's mpv → the native player; hardware → the native side.
  ['./mpv.js', 'android/mpv.js'],
  ['./hardware.js', 'android/hardware.js'],
  ['@onyx/platform', 'android/preload.js'],
].map(([find, to]) => ({ find: new RegExp(`^${find.replace(/[./]/g, '\\$&')}$`), replacement: src(to) }));

// Strict CSP is injected only into production builds (the dev server needs inline
// react-refresh preamble scripts).
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' imgcache: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'";

const cspPlugin = {
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace(
      '<head>',
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`
    );
  },
};

// The demo backend (src/lib/mockApi.js) is only bundled for the dev server and
// `vite build --mode demo`; the Electron build (plain `vite build`) leaves it out.
export default defineConfig(({ command, mode }) => ({
  base: './',
  plugins: [react(), cspPlugin],
  define: { __DEMO__: JSON.stringify(command === 'serve' || mode === 'demo') },
  resolve: {
    alias: mode === 'android' ? androidAliases : [{ find: /^@onyx\/platform$/, replacement: src('lib/platform-none.js') }],
  },
  build: {
    // Android: straight into the app's assets (android/app/src/main/assets/web).
    outDir: mode === 'android' ? 'android/app/src/main/assets/web' : 'dist',
    emptyOutDir: true,
    // Android: older Fire TV Sticks have an older built-in browser engine.
    target: mode === 'android' ? 'chrome69' : 'chrome120',
    sourcemap: false,
  },
  server: { port: 5173, strictPort: true },
}));

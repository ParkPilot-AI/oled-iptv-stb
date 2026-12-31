// "Type it on your phone": while the playlist form (or Settings → API keys from your
// phone) is open, a tiny one-time web form is served on the home network. The TV
// shows its address as a QR code; what the phone sends goes to the TV (a playlist
// still needs Save & connect; keys are checked and saved). Only the random path is
// answered; it changes after every successful send.
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';

const MAX_BODY = 8 * 1024;

/**
 * The form's port: fixed, so a firewall can let phones in (e.g. Omarchy's ufw, which
 * drops everything not allowed: `sudo ufw allow from 192.168.0.0/16 to any port 47100
 * proto tcp`). ONYX_PHONE_PORT overrides; 0 = any free port. If it's taken, any free one.
 */
export const PHONE_PORT = 47100;

/** What each phone form becomes on the TV (sent to the menus page). */
export const PHONE_EVENTS = { playlist: 'phonelogin:submit', keys: 'phonelink:keys', ask: 'phonelink:ask', sync: 'phonelink:sync' };
export function phonePort(env = process.env) {
  const n = Number.parseInt(env.ONYX_PHONE_PORT ?? '', 10);
  return Number.isInteger(n) && n >= 0 && n < 65536 ? n : PHONE_PORT;
}

/** A firewall that drops incoming connections is switched on (ufw: readable without root). */
export function firewallOn(read = (f) => fs.readFileSync(f, 'utf8')) {
  if (process.platform !== 'linux') return false;
  try {
    return /^\s*ENABLED\s*=\s*yes\b/im.test(read('/etc/ufw/ufw.conf'));
  } catch {
    return false;
  }
}

// Interfaces a phone on the home network can't reach: containers, VMs, VPNs.
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|lxc|lxd|incus|podman|cni|flannel|tun|tap|wg|tailscale|zt|utun)/i;

/** The TV's address on the home network (private IPv4 on a real interface first), or null. */
export function lanAddress(ifaces = os.networkInterfaces()) {
  const all = Object.entries(ifaces)
    .flatMap(([name, list]) => (list || []).map((a) => ({ ...a, name })))
    .filter((a) => a && (a.family === 'IPv4' || a.family === 4) && !a.internal);
  const priv = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const real = (a) => !VIRTUAL.test(a.name);
  return (all.find((a) => real(a) && priv(a.address)) || all.find(real) || all.find((a) => priv(a.address)) || all[0])?.address || null;
}

/** Parse and tidy the phone's form (url-encoded). Returns { fields } or { error }. */
export function parseSubmission(body) {
  const p = new URLSearchParams(body);
  const f = {
    name: (p.get('name') || '').trim().slice(0, 60),
    server: (p.get('server') || '').trim().slice(0, 300),
    username: (p.get('username') || '').trim().slice(0, 200),
    password: (p.get('password') || '').slice(0, 200),
  };
  if (!f.server || !f.username || !f.password) return { error: 'Server URL, username and password are all needed.' };
  if (!/^https?:\/\//i.test(f.server)) f.server = `http://${f.server}`;
  try {
    new URL(f.server);
  } catch {
    return { error: 'That server address doesn’t look right.' };
  }
  return { fields: f };
}

/** API keys (and extra TV guide addresses) pasted on the phone (Settings): at least one. */
export function parseKeys(body) {
  const p = new URLSearchParams(body);
  const clean = (v, n) => (v || '').replace(/\s+/g, '').slice(0, n);
  const raw = (p.get('guideUrls') || '').trim();
  const urls = raw.split(/[\s,]+/).filter(Boolean);
  const good = urls.filter((u) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(u)).slice(0, 6);
  if (urls.length && good.length < urls.length) return { error: 'A guide address doesn’t look right: each should start with http:// or https://.' };
  const f = { tmdbKey: clean(p.get('tmdbKey'), 300), aiKey: clean(p.get('aiKey'), 300), guideUrls: good.join(' ').slice(0, 2000) };
  if (!f.tmdbKey && !f.aiKey && !f.guideUrls) return { error: 'Paste at least one key or guide address.' };
  for (const k of Object.keys(f)) if (!f[k]) delete f[k];
  return { fields: f };
}

/** Ask ONYX from the phone: one request (typed, or dictated with the keyboard's mic). */
export function parseAsk(body) {
  const q = (new URLSearchParams(body).get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return q ? { fields: { q } } : { error: 'Type or say what you’d like to watch.' };
}

/** Sync across devices: the household's sync code typed on the phone. */
export function parseSync(body) {
  const code = (new URLSearchParams(body).get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length >= 20 && code.length <= 64
    ? { fields: { code } }
    : { error: 'That code doesn’t look right: it’s 25 letters and numbers, as shown on your other TV.' };
}

const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ONYX · Add playlist</title>
<style>
body{margin:0;background:#000;color:#f5f5f5;font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:28rem;margin:0 auto;padding:2rem 1.25rem}
h1{font-size:1.5rem;letter-spacing:.2em;margin:0 0 .25rem}p{color:#8e8e93;margin:.25rem 0 1.5rem}
label{display:block;font-size:.85rem;color:#8e8e93;margin:1rem 0 .35rem}
input,textarea{box-sizing:border-box;width:100%;font-family:inherit;padding:.85rem 1rem;border-radius:.7rem;border:1px solid #2a2a2e;background:#121214;color:#f5f5f5;font-size:1rem}
button{margin-top:1.75rem;width:100%;padding:1rem;border:0;border-radius:.8rem;background:#e50914;color:#fff;font-size:1.05rem;font-weight:600}
.ok{font-size:1.2rem;color:#f5f5f5}.err{color:#ff6b6b}
</style></head><body><main><h1>ONYX</h1>${body}</main></body></html>`;

const KINDS = {
  playlist: {
    intro: 'Add an Xtream Codes playlist. It goes straight to your TV.',
    fields: `<label for="n">Name (optional)</label><input id="n" name="name" placeholder="Living room">
<label for="s">Server URL</label><input id="s" name="server" inputmode="url" placeholder="http://provider.tv:8080" required autocapitalize="off" autocorrect="off">
<label for="u">Username</label><input id="u" name="username" required autocapitalize="off" autocorrect="off">
<label for="p">Password</label><input id="p" name="password" type="password" required>`,
    parse: parseSubmission,
    done: 'Check the TV and press <b>Save &amp; connect</b>.',
  },
  keys: {
    intro: 'Paste your API keys and extra TV guides. They go straight to your TV, which checks and saves them. Leave a box empty to keep it as it is.',
    fields: `<label for="t">TMDB API key (artwork)</label><input id="t" name="tmdbKey" placeholder="From themoviedb.org → Settings → API" autocapitalize="off" autocorrect="off" spellcheck="false">
<label for="a">Anthropic API key (Claude)</label><input id="a" name="aiKey" placeholder="sk-ant-…" autocapitalize="off" autocorrect="off" spellcheck="false">
<label for="g">Extra TV guides (XMLTV addresses, one per line)</label><textarea id="g" name="guideUrls" rows="3" inputmode="url" placeholder="https://example.com/guide.xml.gz" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea>`,
    parse: parseKeys,
    done: 'The TV is checking the keys now.',
  },
  sync: {
    intro: 'Type the sync code shown on your other TV (Settings → System → Sync across devices). Dashes and spaces don’t matter.',
    fields: `<label for="c">Sync code</label><input id="c" name="code" placeholder="ABCDE-FGHJK-…" autocapitalize="characters" autocorrect="off" spellcheck="false" required>`,
    parse: parseSync,
    done: 'This TV is joining now: what you watch and favourite will follow you between TVs.',
  },
  ask: {
    intro: 'Ask ONYX. Type, or tap the microphone on your keyboard and speak: “put on BBC One”, “a funny film under 90 minutes”, “what football’s on tonight?”',
    fields: `<label for="q">What would you like to watch?</label><input id="q" name="q" placeholder="Something like Heat but newer" autocomplete="off" enterkeyhint="send" autofocus>`,
    parse: parseAsk,
    done: 'Look at the TV. Ask again any time:',
    keep: true, // the page stays usable: ask as often as you like
    button: 'Ask',
  },
};

const FORM = (kind, error = '') =>
  page(`<p>${KINDS[kind].intro}</p>
${error ? `<p class="err">${error}</p>` : ''}
<form method="post" autocomplete="off">
${KINDS[kind].fields}
<button type="submit">${KINDS[kind].button || 'Send to TV'}</button></form>`);

const DONE = (kind) =>
  KINDS[kind].keep
    ? FORM(kind).replace('<p>', `<p class="ok">Sent ✓</p><p>${KINDS[kind].done}</p><p>`)
    : page(`<p class="ok">Sent ✓</p><p>${KINDS[kind].done}</p>`);
const EXPIRED = () => page('<p>This link has expired. Scan the code on the TV again.</p>');

/**
 * The form logic without the web server (also used on Android, where the native
 * side runs the server): start(kind) makes a fresh one-use path; respond() answers
 * one request → { code, html, fields? } (fields: what was sent, the path is then used up).
 */
export function createPhoneForms() {
  const st = { kind: 'playlist', token: null };
  return {
    get kind() {
      return st.kind;
    },
    get token() {
      return st.token;
    },
    start(kind = 'playlist') {
      st.kind = KINDS[kind] ? kind : 'playlist';
      st.token = crypto.randomBytes(12).toString('hex');
      return st.token;
    },
    stop() {
      st.token = null;
    },
    respond({ method, path, body = '' }) {
      if (!st.token || path !== `/${st.token}`) return { code: 404, html: EXPIRED() };
      if (method === 'GET') return { code: 200, html: FORM(st.kind) };
      if (method !== 'POST') return { code: 405, html: page('<p>Not allowed.</p>') };
      if (body.length > MAX_BODY) return { code: 413, html: FORM(st.kind, 'Too long.') };
      const kind = st.kind;
      const r = KINDS[kind].parse(body);
      if (r.error) return { code: 400, html: FORM(kind, r.error) };
      if (!KINDS[kind].keep) st.token = crypto.randomBytes(12).toString('hex'); // one use per code
      return { code: 200, html: DONE(kind), fields: r.fields, kind };
    },
  };
}

/**
 * createPhoneLogin({ onSubmit(fields, url, kind), address? }) →
 * { start({kind}) → {url}|{error}, stop() }. kind: 'playlist' (default) | 'keys' | 'ask'.
 */
export function createPhoneLogin({ onSubmit, address = lanAddress, host = '0.0.0.0', port: wantPort = phonePort(), firewall = firewallOn }) {
  let server = null;
  let port = 0;
  const forms = createPhoneForms();
  const url = () => `http://${address()}:${port}/${forms.token}`;

  const handler = (req, res) => {
    const send = ({ code, html }) => {
      res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
      res.end(html);
    };
    if (req.method !== 'POST') return send(forms.respond({ method: req.method, path: req.url }));
    let body = '';
    let tooBig = false;
    req.setEncoding('utf8');
    req.on('data', (d) => {
      body += d;
      if (body.length > MAX_BODY) {
        tooBig = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooBig) return;
      const r = forms.respond({ method: 'POST', path: req.url, body });
      send(r);
      if (r.fields) onSubmit(r.fields, url(), r.kind);
    });
  };

  return {
    async start({ kind = 'playlist' } = {}) {
      if (!address()) return { error: 'Not connected to a network' };
      if (!server) {
        const listen = (p) =>
          new Promise((resolve, reject) => {
            const s = http.createServer(handler);
            s.once('error', reject);
            s.listen(p, host, () => resolve(s));
          });
        // The fixed port (firewalls can allow it); if something else has it, any free one.
        server = await listen(wantPort).catch((e) => {
          if (!wantPort || e?.code !== 'EADDRINUSE') throw e;
          console.warn(`[phone] port ${wantPort} is in use; using a random one (a firewall may block it)`);
          return listen(0);
        });
        port = server.address().port;
      }
      forms.start(kind);
      // A firewall is on: the TV says which port to let through if the phone can't connect.
      return firewall() ? { url: url(), firewallPort: port } : { url: url() };
    },
    stop() {
      server?.close();
      // Same port next time: don't leave a phone's keep-alive connection to a closed form.
      server?.closeAllConnections?.();
      server = null;
      forms.stop();
    },
  };
}

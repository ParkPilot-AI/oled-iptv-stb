// Runs the Android web build (npm run build:android) in desktop Chromium with a
// stand-in for the native side (window.OnyxNative): files in memory, the /proxy
// and /img endpoints, the player overlay page relay and a pretend video player.
// A small fake Xtream panel answers on another port. Checks login → catalogue →
// Home → live TV playback (the overlay page gets the player state) → back.
//
//   node scripts/android-sim.mjs [--shots /tmp/onyx-android]
// Needs Playwright (PLAYWRIGHT=/path/to/playwright/index.mjs to point at it).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright/index.mjs');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'android/app/src/main/assets/web');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

// ---------- fake Xtream panel ----------
const live = Array.from({ length: 12 }, (_, i) => ({
  num: i + 1,
  name: `UK: Channel ${i + 1} HD`,
  stream_id: 100 + i,
  stream_icon: '',
  epg_channel_id: `ch${i + 1}.uk`,
  category_id: '1',
}));
const vod = Array.from({ length: 30 }, (_, i) => ({
  name: `Film ${i + 1} (202${i % 6})`,
  stream_id: 500 + i,
  stream_icon: '',
  rating: '7.1',
  category_id: '10',
  container_extension: 'mkv',
  added: String(1700000000 + i),
}));
const series = Array.from({ length: 8 }, (_, i) => ({
  name: `Show ${i + 1}`,
  series_id: 900 + i,
  cover: '',
  category_id: '20',
  last_modified: String(1700000000 + i),
}));
const panel = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (d) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(d)));
  if (u.pathname === '/player_api.php') {
    if (u.searchParams.get('password') !== 'pw') return json({ user_info: { auth: 0 } });
    const a = u.searchParams.get('action');
    if (!a)
      return json({
        user_info: { auth: 1, status: 'Active', exp_date: null, max_connections: '1' },
        server_info: { timezone: 'Europe/London', time_now: '2026-12-07 12:00:00' },
      });
    if (a === 'get_live_categories') return json([{ category_id: '1', category_name: 'UK | General' }]);
    if (a === 'get_vod_categories') return json([{ category_id: '10', category_name: 'Movies' }]);
    if (a === 'get_series_categories') return json([{ category_id: '20', category_name: 'Series' }]);
    if (a === 'get_live_streams') return json(live);
    if (a === 'get_vod_streams') return json(vod);
    if (a === 'get_series') return json(series);
    if (a === 'get_short_epg') return json({ epg_listings: [] });
    return json([]);
  }
  if (u.pathname === '/xmltv.php') {
    const t = (h) => new Date(Date.now() + h * 3600e3).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(
      `<?xml version="1.0"?><tv>${live.map((c) => `<channel id="${c.epg_channel_id}"><display-name>${c.name}</display-name></channel><programme start="${t(-1)}" stop="${t(1)}" channel="${c.epg_channel_id}"><title>News on ${c.name}</title></programme>`).join('')}</tv>`
    );
  }
  res.writeHead(404).end();
});
await new Promise((r) => panel.listen(0, '127.0.0.1', r));
const PANEL = `http://127.0.0.1:${panel.address().port}`;

// ---------- the "native" HTTP side: app files, /proxy, /img ----------
const app = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/proxy' || u.pathname === '/img') {
    try {
      const r = await fetch(u.searchParams.get('u'), { headers: JSON.parse(u.searchParams.get('h') || '{}') });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      res.writeHead(502, { 'content-type': 'text/plain' });
      return res.end(String(e.message));
    }
  }
  const file = path.join(root, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file)) return res.writeHead(404).end();
  const type =
    { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' }[path.extname(file)] ||
    'application/octet-stream';
  res.writeHead(200, { 'content-type': type });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const APP = `http://127.0.0.1:${app.address().port}`;

// ---------- browser: main page + player overlay page ----------
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const log = [];
const native = { osdShown: [], mpv: [], rate: [], fastZap: [] };
const main = await ctx.newPage();
const osd = await ctx.newPage();
for (const [name, p] of [
  ['main', main],
  ['osd', osd],
]) {
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && log.push(`[${name}] ${m.text()}`));
  p.on('pageerror', (e) => log.push(`[${name}] PAGE ERROR ${e.message}`));
}

// Calls from the pages that need the other page or Node (fire and forget).
await ctx.exposeBinding('__nativeAsync', async ({ page }, kind, a, b, c) => {
  if (kind === 'toOsd') return osd.evaluate(([ch, d]) => window.__onyxEmit?.(ch, JSON.parse(d)), [a, b]).catch(() => {});
  if (kind === 'invoke') return main.evaluate(([id, ch, arg]) => window.__onyxServe(id, ch, JSON.parse(arg)), [a, b, c]);
  if (kind === 'reply') return osd.evaluate(([id, ok, d]) => window.__onyxReply(id, ok, JSON.parse(d)), [a, b, c]);
  if (kind === 'showOsd') native.osdShown.push(a);
  if (kind === 'mpv') native.mpv.push(JSON.parse(a));
  if (kind === 'rate') native.rate.push([a, b]);
  if (kind === 'fastZap') native.fastZap.push(a);
  return null;
});

await ctx.addInitScript(() => {
  // Files survive a reload (sessionStorage), like the app's private storage.
  const saved = JSON.parse(sessionStorage.getItem('sim-files') || '[]');
  const files = new Map(saved);
  const keep = () => sessionStorage.setItem('sim-files', JSON.stringify([...files]));
  const dirs = new Set(['/data']);
  const A = (...x) => window.__nativeAsync(...x);
  // Pretend video player: the mpv-style properties and events the native side sends.
  const props = (o) => Object.entries(o).forEach(([name, value]) => window.__onyxMpv?.({ type: 'property', name, value }));
  let tick = null;
  window.OnyxNative = {
    version: () => '2.0.0-sim',
    dataDir: () => '/data',
    hardware: () => JSON.stringify({ model: 'NVIDIA SHIELD Android TV (sim)', cpu: 'Tegra X1+', lowPower: false }),
    readText: (p) => (files.has(p) ? files.get(p) : null),
    writeText: (p, t) => (files.set(p, t), keep(), true),
    mkdir: (p) => (dirs.add(p), true),
    rename: (a, b) => (files.has(a) ? (files.set(b, files.get(a)), files.delete(a), keep(), true) : false),
    rm: (p) => {
      let hit = files.delete(p);
      for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) hit = files.delete(k) || hit;
      keep();
      return hit;
    },
    exists: (p) => files.has(p) || dirs.has(p),
    readdir: () => '[]',
    stat: (p) => (files.has(p) ? JSON.stringify({ size: files.get(p).length, mtimeMs: Date.now(), dir: false }) : null),
    encrypt: (s) => btoa(`enc:${s}`),
    decrypt: (s) => atob(s).slice(4),
    toOsd: (ch, d) => void A('toOsd', ch, d),
    invoke: (id, ch, arg) => void A('invoke', id, ch, arg),
    reply: (id, ok, d) => void A('reply', id, ok, d),
    showOsd: (on) => void A('showOsd', on),
    matchRate: (fps, hdr) => (A('rate', fps, hdr), JSON.stringify({ hdr: hdr ? 'on' : null })),
    restoreRate: () => true,
    fastZap: (on) => A('fastZap', on),
    volume: () => JSON.stringify({ volume: 40, muted: false }),
    clearImageCache: () => true,
    exit: () => {},
    phoneStart: () => JSON.stringify({ ip: '192.168.1.50', port: 41234 }),
    phoneStop: () => {},
    phoneReply: (id, code, html) => (window.__phoneReplies = [...(window.__phoneReplies || []), { id, code, html }]),
    request: () => {},
    mpv(json) {
      const [cmd, ...args] = JSON.parse(json);
      A('mpv', json);
      if (cmd === 'loadfile') {
        clearInterval(tick);
        setTimeout(() => {
          window.__onyxMpv?.({ type: 'event', event: 'start-file' });
          props({
            'track-list': [
              { id: 1, type: 'video', codec: 'hevc' },
              { id: 1, type: 'audio', lang: 'eng', codec: 'eac3', selected: true },
              { id: 2, type: 'audio', lang: 'fre', codec: 'aac' },
              { id: 1, type: 'sub', lang: 'eng', codec: 'subrip' },
            ],
            duration: 5400,
            'hwdec-current': 'mediacodec',
            'video-codec': 'hevc',
            'video-params': { w: 3840, h: 2160, pixelformat: 'yuv420p10', gamma: 'pq' },
            'container-fps': 23.976,
          });
          window.__onyxMpv?.({ type: 'event', event: 'file-loaded' });
          window.__onyxMpv?.({ type: 'event', event: 'playback-restart' });
          let t = args[2]?.start || 0;
          tick = setInterval(() => props({ 'time-pos': (t += 0.5) }), 500);
        }, 150);
      }
      if (cmd === 'quit') clearInterval(tick);
      return JSON.stringify({ data: null });
    },
  };
});

const errors = () => log.filter((l) => !/favicon|Failed to load resource: the server responded with a status of 404/.test(l));
const shot = async (p, name) => shots && p.screenshot({ path: path.join(shots, `${name}.png`) });

try {
  await main.goto(`${APP}/index.html`);
  await osd.goto(`${APP}/index.html#osd`);
  await main.waitForFunction(() => !!window.iptv?.invoke);

  // Login (the same call the Login screen makes), then a fresh start like after setup.
  const saved = await main.evaluate((server) => window.iptv.invoke('profiles:save', { name: 'Test', server, username: 'u', password: 'pw' }), PANEL);
  assert.ok(saved.profile.id, 'profile saved');
  assert.equal(saved.auth.user.status, 'Active');
  await main.evaluate((id) => window.iptv.invoke('profiles:activate', id), saved.profile.id);
  const wrong = await main.evaluate(
    (server) =>
      window.iptv.invoke('profiles:save', { name: 'X', server, username: 'u', password: 'nope' }).then(
        () => 'ok',
        (e) => e.message
      ),
    PANEL
  );
  assert.match(wrong, /wrong username or password/);

  const cat = await main.evaluate((profileId) => window.iptv.invoke('catalog:load', { profileId }), saved.profile.id);
  assert.equal(cat.live.items.length, 12);
  assert.equal(cat.vod.items.length, 30);
  const epg = await main.evaluate((profileId) => window.iptv.invoke('epg:load', { profileId }), saved.profile.id);
  assert.ok(epg.channels >= 1, `EPG channels: ${JSON.stringify(epg)}`);
  const nn = await main.evaluate(([profileId, ids]) => window.iptv.invoke('epg:nowNext', { profileId, ids }), [saved.profile.id, ['ch1.uk']]);
  assert.match(JSON.stringify(nn), /News on UK: Channel 1/);

  // Fresh start: the UI boots into Home with the catalogue.
  await main.reload();
  await main.waitForTimeout(4000);
  await shot(main, '1-home');
  const ui = await main.evaluate(() => document.body.innerText.slice(0, 400));
  assert.match(ui, /Film 1|Channel 1|Home/i, `Home didn't show: ${ui}`);

  // Live TV: plays, the overlay page gets the state, the native overlay is shown.
  const item = { ...cat.live.items[0] };
  const states = [];
  await osd.exposeFunction('__osdSaw', (s) => states.push(s));
  await osd.evaluate(() => window.iptv.on('player:state', (s) => window.__osdSaw(s)));
  await main.evaluate(([profileId, items]) => window.iptv.invoke('player:play', { profileId, items, index: 0 }), [saved.profile.id, cat.live.items]);
  await main.waitForTimeout(1500);
  assert.ok(native.osdShown.includes(true), 'overlay shown');
  const load = native.mpv.find((c) => c[0] === 'loadfile');
  assert.ok(load && load[1].startsWith(`${PANEL}/live/u/pw/${item.id}.`), `stream URL: ${load?.[1]}`);
  const last = states.at(-1);
  assert.equal(last?.active, true);
  assert.equal(last.item.id, item.id);
  assert.equal(last.info.hwdec, 'mediacodec');
  assert.equal(last.tracks.audio.length, 2);
  await shot(osd, '2-osd-live');

  // Plain live playback: the overlay hands Channel ± and numbers to the native side.
  assert.equal(native.fastZap.at(-1), true, `fastZap: ${JSON.stringify(native.fastZap)}`);
  // The overlay shows stream health and badges with the bar.
  const bar = await osd.evaluate(() => document.body.innerText);
  assert.match(bar, /Good connection/, `health: ${bar}`);
  assert.match(bar, /4K/, `badges: ${bar}`);
  assert.match(bar, /HDR10/, `badges: ${bar}`);
  // A native zap (FastZap.kt → __onyxZap) loads the next channel without the overlay.
  const loadsBefore = native.mpv.filter((c) => c[0] === 'loadfile').length;
  await main.evaluate(() => window.__onyxZap(1));
  await main.waitForTimeout(800);
  const loads = native.mpv.filter((c) => c[0] === 'loadfile');
  assert.equal(loads.length, loadsBefore + 1, 'native zap loaded a stream');
  assert.ok(loads.at(-1)[1].includes(`/${cat.live.items[1].id}.`), `zapped to: ${loads.at(-1)[1]}`);
  // Typed digits from the native side are shown by the overlay.
  await osd.evaluate(() => window.__onyxEmit('osd:digits', '12'));
  await osd.waitForTimeout(100);
  assert.match(await osd.evaluate(() => document.querySelector('.osd-digits')?.innerText || ''), /12/);
  await osd.evaluate(() => window.__onyxEmit('osd:digits', ''));
  // Silent reconnect: the native side reports it; the overlay says so.
  await main.evaluate(() => window.__onyxMpv({ type: 'property', name: 'onyx-reconnect', value: { attempt: 2, of: 5 } }));
  await main.evaluate(() => window.__onyxMpv({ type: 'property', name: 'paused-for-cache', value: true }));
  await osd.waitForTimeout(300);
  assert.deepEqual(states.at(-1).reconnect, { attempt: 2, of: 5 });
  assert.match(await osd.evaluate(() => document.body.innerText), /Reconnecting… \(2\/5\)/);
  await shot(osd, '2b-osd-reconnecting');
  await main.evaluate(() => window.__onyxMpv({ type: 'property', name: 'onyx-reconnect', value: null }));
  await main.evaluate(() => window.__onyxMpv({ type: 'property', name: 'paused-for-cache', value: false }));
  // Before the first picture: a loading card with the channel, not a black screen.
  await osd.waitForTimeout(300);
  await osd.evaluate((st) => window.__onyxEmit('player:state', { ...st, started: false, buffering: true, reconnect: null }), states.at(-1));
  await osd.waitForTimeout(150);
  assert.match(await osd.evaluate(() => document.querySelector('.osd-loading')?.innerText || ''), /Channel 2[\s\S]*Connecting…/);
  await shot(osd, '2c-osd-loading');
  await osd.evaluate((st) => window.__onyxEmit('player:state', { ...st, reconnect: null, buffering: false }), states.at(-1));
  // Skip Intro: an episode inside its intro shows the button. (Read in the same task as
  // the state is sent, before the real player's next broadcast replaces it.)
  const skipText = await osd.evaluate(async (st) => {
    window.__onyxEmit('player:state', {
      ...st,
      kind: 'episode',
      item: { kind: 'episode', id: 1, seriesId: 5, seriesName: 'Metro Chronicles', season: 1, episode: 1, name: 'Pilot' },
      segments: { intro: { start: 10, end: 70 }, recap: null, credits: null },
      autoSkip: false,
      pos: 20,
      dur: 3000,
      reconnect: null,
      buffering: false,
    });
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return document.querySelector('.osd-skip')?.innerText || document.body.innerText;
  }, states.at(-1));
  assert.match(skipText, /Skip Intro/);
  await shot(osd, '2d-osd-skip-intro');
  const skipGone = await osd.evaluate(async (st) => {
    window.__onyxEmit('player:state', { ...st, kind: 'live', segments: null, reconnect: null, buffering: false });
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return !document.querySelector('.osd-skip');
  }, states.at(-1));
  assert.equal(skipGone, true, 'Skip button gone outside an intro');
  // A reminder starting while watching: a banner over the picture.
  const bannerText = await osd.evaluate(async () => {
    window.__onyxEmit('osd:reminder', { epgId: 'x', title: 'Match of the Day', channelName: 'UK: Channel 3', start: Date.now(), stop: Date.now() + 3600e3 });
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return document.querySelector('.osd-reminder')?.innerText || '';
  });
  assert.match(bannerText, /Starting now[\s\S]*Match of the Day/);
  await shot(osd, '2e-osd-reminder');
  await osd.keyboard.press('Escape');
  // An audio track picked in the player is picked again on the next channel.
  await osd.evaluate(() => window.iptv.invoke('player:command', { type: 'set-audio', id: 2 }));
  await main.waitForTimeout(200);
  const mark = native.mpv.length;
  await main.evaluate(() => window.__onyxZap(1));
  await main.waitForTimeout(900);
  assert.ok(
    native.mpv.slice(mark).some((c) => c[0] === 'set_property' && c[1] === 'aid' && c[2] === 2),
    `remembered audio: ${JSON.stringify(native.mpv.slice(mark))}`
  );

  // The overlay page's own calls go through the main page (favourites doc).
  const favs = await osd.evaluate((profileId) => window.iptv.invoke('doc:get', { profileId, name: 'favorites' }), saved.profile.id);
  assert.ok(favs && typeof favs === 'object');

  // A film: progress is saved; the refresh rate request goes to the native side.
  const film = { ...cat.vod.items[0] };
  await main.evaluate(([profileId, items]) => window.iptv.invoke('player:play', { profileId, items, index: 0 }), [saved.profile.id, [film]]);
  await main.waitForTimeout(1200);
  assert.ok(
    native.rate.some(([fps, hdr]) => Math.abs(fps - 23.976) < 0.01 && hdr === true),
    `rate: ${JSON.stringify(native.rate)}`
  );
  await osd.evaluate(() => window.iptv.invoke('player:command', { type: 'stop' }));
  await main.waitForTimeout(500);
  assert.ok(native.osdShown.at(-1) === false, 'overlay hidden after stop');
  assert.ok(native.mpv.some((c) => c[0] === 'quit'));
  await shot(main, '3-after-stop');

  // Settings → Paste API keys from your phone: the form answers through the page.
  const phone = await main.evaluate(async () => {
    const got = [];
    window.iptv.on('phonelink:keys', (k) => got.push(k));
    const { url } = await window.iptv.invoke('phonelogin:start', { kind: 'keys' });
    const path = new URL(url).pathname;
    window.__onyxPhone('a', 'GET', path, '');
    window.__onyxPhone('b', 'POST', path, 'tmdbKey=abc123&aiKey=');
    window.__onyxPhone('c', 'GET', path, ''); // used up
    await new Promise((r) => setTimeout(r, 50));
    return { url, replies: window.__phoneReplies.map((r) => [r.id, r.code, /Anthropic API key/.test(r.html)]), got };
  });
  assert.match(phone.url, /^http:\/\/192\.168\.1\.50:41234\/[0-9a-f]{24}$/);
  assert.deepEqual(phone.replies, [
    ['a', 200, true],
    ['b', 200, false],
    ['c', 404, false],
  ]);
  assert.deepEqual(phone.got, [{ tmdbKey: 'abc123' }]);

  // Ask ONYX from the phone page: without an AI key the words become a search.
  await main.evaluate(() => window.__onyxEmit('phonelink:ask', { q: 'Channel 2' }));
  await main.waitForTimeout(800);
  const afterAsk = await main.evaluate(() => ({ text: document.body.innerText, ask: !!document.querySelector('.ask-onyx') }));
  assert.equal(afterAsk.ask, false, 'Ask panel closed after handing over to Search');
  assert.match(afterAsk.text, /Channel 2/);
  // The panel itself (opened from the rail).
  await main.evaluate(() => document.querySelector('[data-focus-key="rail-ask"]')?.click());
  await main.waitForTimeout(400);
  assert.ok(await main.evaluate(() => !!document.querySelector('.ask-onyx')), 'Ask panel opens from the rail');
  await shot(main, '3b-ask-onyx');
  await main.keyboard.press('Escape');
  await main.waitForTimeout(300);

  // Settings (screenshots only): the pages Android shows.
  if (shots) {
    await main.keyboard.press('ArrowLeft');
    for (let i = 0; i < 9; i++) await main.keyboard.press('ArrowDown'); // … Search, Ask ONYX, Settings
    await main.keyboard.press('Enter');
    await main.waitForTimeout(1200);
    await shot(main, '4-settings');
    for (const [i, name] of [
      [1, 'picture'],
      [4, 'library'],
      [6, 'system'],
    ]) {
      await main.evaluate(() => document.querySelector('.pill-tabs button, .pill-tabs .pill, [data-focus-group=settings-tabs] .focusable')?.focus());
      for (let k = 0; k < i; k++) await main.keyboard.press('ArrowRight');
      await main.keyboard.press('Enter');
      await main.waitForTimeout(600);
      await shot(main, `5-settings-${name}`);
    }
  }

  const errs = errors();
  if (errs.length) console.log('console:\n' + errs.join('\n'));
  console.log('android-sim: all checks passed');
} catch (e) {
  console.error('console:\n' + errors().join('\n'));
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  panel.close();
  app.close();
}

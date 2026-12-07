// Node globals the shared back-end modules expect, in the Android page.
import { Buffer } from './shims/buffer.js';

globalThis.Buffer ??= Buffer;
globalThis.process ??= { pid: 1, platform: 'android', env: {}, versions: {}, resourcesPath: '' };

// The page can't reach other servers itself (no CORS on IPTV panels): GET requests
// go through the app's proxy at /proxy, which the native side answers.
const direct = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!/^https?:/i.test(url) || url.startsWith(location.origin)) return direct(input, init);
  const method = (init.method || 'GET').toUpperCase();
  const headers = Object.fromEntries(new Headers(init.headers || {}).entries());
  if (method !== 'GET' && method !== 'HEAD') return nativeFetch(url, { ...init, method, headers });
  const q = new URLSearchParams({ u: url });
  if (Object.keys(headers).length) q.set('h', JSON.stringify(headers));
  return direct(`/proxy?${q}`, { method, signal: init.signal });
};

// POST and friends (e.g. the Claude API): the native side sends them and answers
// with a token the page fetches from /proxy/r?id=… (bodies can be large).
let seq = 0;
const waiting = new Map();
window.__onyxNetDone = (id, ok, err) => {
  const w = waiting.get(id);
  waiting.delete(id);
  if (!w) return;
  if (ok) direct(`/proxy/r?id=${id}`).then(w.resolve, w.reject);
  else w.reject(new TypeError(err || 'fetch failed'));
};
function nativeFetch(url, { method, headers, body, signal }) {
  const id = `n${++seq}`;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    signal?.addEventListener('abort', () => {
      waiting.delete(id);
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    });
    window.OnyxNative.request(id, url, method, JSON.stringify(headers), typeof body === 'string' ? body : body == null ? '' : String(body));
  });
}

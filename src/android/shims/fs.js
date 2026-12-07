// node:fs for the Android build: the app's private files, through the native bridge
// (window.OnyxNative, synchronous @JavascriptInterface calls). Text files only.
const N = () => window.OnyxNative;
const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: 'ENOENT' });
const str = (p) => (p instanceof URL ? p.href : String(p));

export function readFileSync(file, enc) {
  const p = str(file);
  // Files bundled with the app (e.g. new URL('../data/x.json', import.meta.url)).
  if (/^https?:/.test(p)) {
    const x = new XMLHttpRequest();
    x.open('GET', p, false);
    x.send();
    if (x.status !== 200) throw enoent(p);
    return x.responseText;
  }
  const t = N().readText(p);
  if (t == null) throw enoent(p);
  return enc ? t : t; // text only
}
export function writeFileSync(file, data) {
  if (!N().writeText(str(file), typeof data === 'string' ? data : String(data))) throw new Error(`Couldn't write ${file}`);
}
export function mkdirSync(dir) {
  N().mkdir(str(dir));
}
export function renameSync(a, b) {
  if (!N().rename(str(a), str(b))) throw enoent(a);
}
export function rmSync(p, opts = {}) {
  const ok = N().rm(str(p), !!opts.recursive);
  if (!ok && !opts.force) throw enoent(p);
}
export function existsSync(p) {
  return !!N().exists(str(p));
}
export function readdirSync(p) {
  return JSON.parse(N().readdir(str(p)) || '[]');
}
export function statSync(p) {
  const s = JSON.parse(N().stat(str(p)) || 'null');
  if (!s) throw enoent(p);
  return { ...s, isDirectory: () => s.dir, isFile: () => !s.dir };
}
export default { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, existsSync, readdirSync, statSync };

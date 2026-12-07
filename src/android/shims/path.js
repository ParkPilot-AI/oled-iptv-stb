// node:path for the Android build (POSIX paths only).
const norm = (parts) => {
  const out = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out;
};
export function join(...segs) {
  const s = segs.filter((x) => x != null && x !== '').join('/');
  const abs = s.startsWith('/');
  return (abs ? '/' : '') + norm(s.split('/')).join('/') || (abs ? '/' : '.');
}
export const resolve = (...segs) => join('/', ...segs);
export function dirname(p) {
  const s = String(p).replace(/\/+$/, '');
  const i = s.lastIndexOf('/');
  return i < 0 ? '.' : i === 0 ? '/' : s.slice(0, i);
}
export function basename(p, ext) {
  const b = String(p).replace(/\/+$/, '').split('/').pop() || '';
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
}
export function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
}
export const sep = '/';
export default { join, resolve, dirname, basename, extname, sep };

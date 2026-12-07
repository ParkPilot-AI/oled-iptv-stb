// node:fs/promises for the Android build (see fs.js).
import fs from './fs.js';
const p =
  (fn) =>
  async (...a) =>
    fn(...a);
export const readFile = p(fs.readFileSync);
export const writeFile = p(fs.writeFileSync);
export const mkdir = p(fs.mkdirSync);
export const rename = p(fs.renameSync);
export const rm = p(fs.rmSync);
export const readdir = p(fs.readdirSync);
export const stat = p(fs.statSync);
export const unlink = p((f) => fs.rmSync(f));
export default { readFile, writeFile, mkdir, rename, rm, readdir, stat, unlink };

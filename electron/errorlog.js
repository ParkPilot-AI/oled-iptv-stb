// The device's error log: the last 100 errors from the menus and the player
// overlay (ErrorBoundary / window errors), newest last. Shown in Settings →
// System → Diagnostics; nothing leaves the device.
import path from 'node:path';
import { dataDir, readJson, writeJson } from './store.js';

const file = () => path.join(dataDir(), 'errors.json');
const MAX = 100;
let queue = Promise.resolve();

export function logError({ where, message, stack, extra } = {}, version = '') {
  const entry = {
    at: Date.now(),
    where: String(where || '').slice(0, 80),
    message: String(message || 'Unknown error').slice(0, 500),
    stack: String(stack || '').slice(0, 4000),
    ...(extra ? { extra: String(extra).slice(0, 2000) } : {}),
    version,
  };
  queue = queue
    .then(async () => {
      const list = (await readJson(file(), [])) || [];
      // The same error over and over (e.g. every frame): count it, don't repeat it.
      const last = list[list.length - 1];
      if (last && last.message === entry.message && last.where === entry.where && entry.at - last.at < 60e3) {
        last.count = (last.count || 1) + 1;
        last.at = entry.at;
      } else list.push(entry);
      await writeJson(file(), list.slice(-MAX));
    })
    .catch(() => {});
  return queue;
}

export async function readErrors() {
  await queue;
  return (await readJson(file(), [])) || [];
}

export async function clearErrors() {
  await queue;
  await writeJson(file(), []);
  return [];
}

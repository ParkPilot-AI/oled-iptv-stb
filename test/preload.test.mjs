import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Every event the page listens for must be on preload.cjs's whitelist: api.on() throws
// for anything else, and the uncaught error blanks the whole UI (it did for the
// phone API-keys QR, "Blocked event phonelink:keys").
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const whitelist = (name) =>
  new Set(
    [
      ...read('electron/preload.cjs')
        .match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`))[1]
        .matchAll(/'([^']+)'/g),
    ].map((m) => m[1])
  );

function pageSources(dir = 'src') {
  const out = [];
  for (const f of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) {
      // pageSources returns one string: spreading it pushed every character as an
      // argument, which overflowed the stack and hid real gaps in the whitelists.
      if (f.name !== 'android') out.push(pageSources(p));
    } else if (/\.jsx?$/.test(f.name) && !/mockApi/.test(f.name)) out.push(read(p));
  }
  return out.join('\n');
}

test('every event the page listens for is allowed by the preload bridge', () => {
  const events = whitelist('EVENTS');
  const src = pageSources();
  const used = new Set([...src.matchAll(/api\.on\(\s*'([a-z]+:[a-zA-Z:-]+)'/g)].map((m) => m[1]));
  // PhoneQr's event names (api.on(PHONE_EVENTS[kind], …)).
  const phone = /PHONE_EVENTS = \{([^}]*)\}/.exec(read('src/components/PhoneQr.jsx'))[1];
  for (const m of phone.matchAll(/'([a-z]+:[a-zA-Z:-]+)'/g)) used.add(m[1]);
  assert.ok(used.has('phonelink:keys'));
  assert.deepEqual(
    [...used].filter((e) => !events.has(e)),
    []
  );
});

test('every channel the page invokes is allowed (Android-only ones aside)', () => {
  const invoke = whitelist('INVOKE');
  const used = new Set([...pageSources().matchAll(/invoke\(\s*'([a-z]+:[a-zA-Z:-]+)'/g)].map((m) => m[1]));
  assert.deepEqual(
    [...used].filter((c) => !invoke.has(c) && !c.startsWith('android:')),
    []
  );
});

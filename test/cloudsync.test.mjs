import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newSyncCode,
  cleanSyncCode,
  showSyncCode,
  validSyncCode,
  syncScope,
  toEntries,
  fromEntries,
  localChanges,
  applyRemote,
  snapAfterPush,
  SYNC_DOCS,
} from '../electron/syncmerge.js';

test('sync codes: 25 unambiguous characters, shown in fives, typed loosely', () => {
  const c = newSyncCode();
  assert.match(c, /^[A-HJ-NP-Z2-9]{25}$/);
  assert.equal(validSyncCode(c), true);
  assert.equal(showSyncCode('abcdeFGHJK23456'), 'ABCDE-FGHJK-23456');
  assert.equal(cleanSyncCode(' abcde-fghjk 23456 '), 'ABCDEFGHJK23456');
  assert.equal(validSyncCode('short'), false);
});

test('scope: same playlist and profile → same scope on every device', () => {
  const a = syncScope({ username: 'bob', viewer: 'main' });
  assert.equal(a, syncScope({ username: ' Bob ', viewer: 'MAIN' }));
  assert.notEqual(a, syncScope({ username: 'bob', viewer: 'kids' }));
  assert.notEqual(a, syncScope({ username: 'alice', viewer: 'main' }));
  // The server address doesn't split devices (http/https, ports, backup domains).
  assert.equal(a, syncScope({ server: 'http://provider.tv:8080', username: 'bob', viewer: 'main' }));
  assert.equal(a, syncScope({ server: 'https://backup-provider.net', username: 'bob', viewer: 'main' }));
  assert.equal(a.length, 40);
});

test('documents ↔ entries round trip', () => {
  const favs = { live: [{ id: 1 }, { id: 2 }], movie: [{ id: 9 }], series: [] };
  assert.deepEqual(fromEntries('favorites', toEntries('favorites', favs)), favs);
  const prog = { 'movie:1': { pos: 5, updatedAt: 10 } };
  assert.deepEqual(fromEntries('progress', toEntries('progress', prog)), prog);
  const rem = { list: [{ epgId: 'BBC.uk', start: 5, title: 'x' }] };
  assert.deepEqual(Object.keys(toEntries('reminders', rem)), ['bbc.uk|5']);
  assert.deepEqual(fromEntries('reminders', toEntries('reminders', rem)), rem);
});

test('localChanges: new, changed and deleted; progress keeps its own time', () => {
  const map = { a: { pos: 1, updatedAt: 500 }, b: { pos: 2, updatedAt: 600 } };
  const first = localChanges('progress', map, {}, 1000);
  assert.deepEqual(
    first.map((e) => [e.key, e.at]),
    [
      ['a', 500],
      ['b', 600],
    ]
  );
  const snap = snapAfterPush({}, first);
  assert.deepEqual(localChanges('progress', map, snap, 2000), []);
  const gone = localChanges('progress', { a: map.a }, snap, 2000);
  assert.deepEqual(gone, [{ doc: 'progress', key: 'b', value: null, at: 2000 }]);
  // Favourites have no time of their own: the sync's.
  assert.equal(localChanges('favorites', { 'live:1': { kind: 'live', item: { id: 1 } } }, {}, 3000)[0].at, 3000);
});

test('applyRemote: newer wins, own echoes are no-ops, deletions remove', () => {
  const snap = snapAfterPush({}, [{ doc: 'favorites', key: 'live:1', value: { kind: 'live', item: { id: 1 } }, at: 100 }]);
  const map = { 'live:1': { kind: 'live', item: { id: 1 } } };
  // Our own entry comes back: nothing changes.
  let r = applyRemote('favorites', map, snap, [{ doc: 'favorites', key: 'live:1', value: map['live:1'], at: 100 }]);
  assert.equal(r.changed, false);
  // Another TV removed it later.
  r = applyRemote('favorites', map, snap, [{ doc: 'favorites', key: 'live:1', value: null, at: 200 }]);
  assert.equal(r.changed, true);
  assert.deepEqual(r.map, {});
  // An older remote change loses.
  r = applyRemote('favorites', map, snap, [{ doc: 'favorites', key: 'live:1', value: null, at: 50 }]);
  assert.equal(r.changed, false);
  // Progress: a newer local position beats an older remote one.
  r = applyRemote('progress', { 'movie:1': { pos: 900, updatedAt: 5000 } }, {}, [
    { doc: 'progress', key: 'movie:1', value: { pos: 10, updatedAt: 4000 }, at: 4000 },
  ]);
  assert.equal(r.map['movie:1'].pos, 900);
});

// The database functions, in miniature: newer `at` wins, pull by seq.
function fakeServer() {
  const rows = new Map();
  let seq = 0;
  return {
    push(entries) {
      for (const e of entries) {
        const cur = rows.get(`${e.doc}|${e.key}`);
        if (!cur || cur.at < e.at) rows.set(`${e.doc}|${e.key}`, { ...e, seq: ++seq });
      }
    },
    pull(since) {
      return [...rows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq);
    },
  };
}

function device(server, docs) {
  const d = { docs, snap: {}, seq: 0 };
  d.sync = (now) => {
    const maps = {};
    const push = [];
    for (const doc of SYNC_DOCS) {
      maps[doc] = toEntries(doc, d.docs[doc]);
      push.push(...localChanges(doc, maps[doc], d.snap[doc] || {}, now));
    }
    server.push(push);
    for (const doc of SYNC_DOCS)
      d.snap[doc] = snapAfterPush(
        d.snap[doc] || {},
        push.filter((e) => e.doc === doc)
      );
    const rows = server.pull(d.seq);
    for (const doc of SYNC_DOCS) {
      const r = applyRemote(doc, maps[doc], d.snap[doc] || {}, rows);
      d.snap[doc] = r.snap;
      if (r.changed) d.docs[doc] = fromEntries(doc, r.map, d.docs[doc]);
    }
    if (rows.length) d.seq = rows[rows.length - 1].seq;
  };
  return d;
}

test('two TVs: resume where you stopped, favourites follow, removals stick', () => {
  const server = fakeServer();
  const empty = () => ({ progress: {}, favorites: { live: [], movie: [], series: [] }, reminders: { list: [] } });
  const shield = device(server, empty());
  const laptop = device(server, empty());
  // Watch 40 minutes on the Shield and favourite a channel.
  shield.docs.progress['movie:7'] = { pos: 2400, updatedAt: 1000, item: { kind: 'movie', id: 7 } };
  shield.docs.favorites.live.push({ id: 3, name: 'BBC One' });
  shield.sync(1100);
  laptop.sync(1200);
  assert.equal(laptop.docs.progress['movie:7'].pos, 2400);
  assert.deepEqual(
    laptop.docs.favorites.live.map((f) => f.id),
    [3]
  );
  // Carry on to 50 minutes on the laptop; the Shield picks it up.
  laptop.docs.progress['movie:7'] = { ...laptop.docs.progress['movie:7'], pos: 3000, updatedAt: 2000 };
  laptop.sync(2100);
  shield.sync(2200);
  assert.equal(shield.docs.progress['movie:7'].pos, 3000);
  // Remove the favourite on the laptop: it goes on the Shield too (and stays gone).
  laptop.docs.favorites.live = [];
  laptop.sync(3000);
  shield.sync(3100);
  shield.sync(3200);
  assert.deepEqual(shield.docs.favorites.live, []);
  // A stale position on a third TV that joins later doesn't win.
  const box = device(server, { ...empty(), progress: { 'movie:7': { pos: 60, updatedAt: 500 } } });
  box.sync(4000);
  assert.equal(box.docs.progress['movie:7'].pos, 3000);
  shield.sync(4100);
  assert.equal(shield.docs.progress['movie:7'].pos, 3000);
});

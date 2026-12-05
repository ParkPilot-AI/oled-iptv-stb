import test from 'node:test';
import assert from 'node:assert/strict';
import { quality, baseKey, dedupeSection } from '../src/lib/dedupe.js';

test('quality from the title, then the category', () => {
  assert.equal(quality('Dune (2021) 4K').label, '4K');
  assert.equal(quality('Dune [UHD HDR]').label, '4K HDR');
  assert.equal(quality('UK: BBC One FHD').label, '1080p');
  assert.equal(quality('UK: BBC One HD').label, 'HD');
  assert.equal(quality('UK: BBC One SD').label, 'SD');
  assert.equal(quality('Dune (2021)', '4K Movies').label, '4K');
  assert.equal(quality('Dune (2021)').label, '');
  assert.ok(quality('X 4K HDR').rank > quality('X 4K').rank);
  assert.ok(quality('X').rank > quality('X SD').rank && quality('X').rank < quality('X HD').rank);
  // Words that merely contain the letters don't count.
  assert.equal(quality('Shadow Hunters').label, '');
  assert.equal(quality('Sdarot').label, '');
});

test('the same title in any quality shares a key; real differences do not', () => {
  assert.equal(baseKey('UK: BBC One FHD'), baseKey('UK: BBC ONE HD'));
  assert.equal(baseKey('UK: BBC One SD'), baseKey('UK: BBC One'));
  assert.equal(baseKey('Dune (2021) [4K HEVC]'), baseKey('Dune (2021)'));
  assert.notEqual(baseKey('UK: BBC One +1'), baseKey('UK: BBC One'));
  assert.notEqual(baseKey('EN - Dune (2021)'), baseKey('FR - Dune (2021)'));
  assert.notEqual(baseKey('Dune (2021)'), baseKey('Dune (1984)'));
  assert.notEqual(baseKey('BBC One Scotland HD'), baseKey('BBC One HD'));
});

test('one listing per title: best version, all its categories, the rest as fallbacks', () => {
  const sec = {
    categories: [
      { id: '1', name: 'UK Entertainment' },
      { id: '2', name: 'UK FHD' },
      { id: '3', name: 'Movies' },
      { id: '4', name: '4K Movies' },
    ],
    items: [
      { id: 10, name: 'UK: BBC One HD', cat: '1' },
      { id: 11, name: 'UK: BBC One SD', cat: '1' },
      { id: 12, name: 'UK: BBC One FHD', cat: '2' },
      { id: 13, name: 'UK: BBC Two HD', cat: '1' },
      { id: 20, name: 'Dune (2021)', cat: '3', ext: 'mkv' },
      { id: 21, name: 'Dune (2021)', cat: '4', ext: 'mp4' },
    ],
  };
  const out = dedupeSection(sec);
  assert.deepEqual(
    out.items.map((i) => i.id),
    [12, 13, 21]
  );
  const one = out.items[0];
  assert.equal(one.q, '1080p');
  assert.deepEqual(one._cats.sort(), ['1', '2']);
  assert.deepEqual(
    one.alts.map((a) => a.id),
    [10, 11]
  );
  // The plain "Dune" in the 4K category beats the one in Movies.
  assert.equal(out.items[2].q, '4K');
  assert.deepEqual(out.items[2].alts, [{ id: 20, ext: 'mkv', name: 'Dune (2021)', q: '' }]);
  // Nothing to merge: the section comes back unchanged.
  assert.equal(out.categories, sec.categories);
  assert.equal(dedupeSection({ categories: [], items: [] }).items.length, 0);
});

test('playback quality cap picks the best allowed version', async () => {
  const { pickVersion, capItem, labelRank } = await import('../src/lib/dedupe.js');
  const v = [{ q: '4K HDR' }, { q: '1080p' }, { q: 'HD' }, { q: '' }];
  assert.equal(labelRank('4K HDR'), 4);
  assert.equal(pickVersion(v, 'best'), 0);
  assert.equal(pickVersion(v, '1080p'), 1);
  assert.equal(pickVersion(v, 'HD'), 2);
  assert.equal(pickVersion([{ q: '4K' }], '1080p'), 0); // only a 4K copy: play it
  const item = { id: 1, ext: 'mkv', name: 'Dune 4K', q: '4K', alts: [{ id: 2, ext: 'mp4', name: 'Dune FHD', q: '1080p' }] };
  const c = capItem(item, '1080p');
  assert.equal(c.id, 2);
  assert.equal(c.ext, 'mp4');
  assert.deepEqual(c.alts.map((a) => a.id), [1]);
  assert.equal(capItem(item, 'best'), item);
});

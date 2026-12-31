import test from 'node:test';
import assert from 'node:assert/strict';
import { ukChannel, ukOrder, UK_CHANNELS } from '../electron/ukchannels.js';

test('UK channels get their Sky number and section', () => {
  const n = (name) => ukChannel(name)?.n ?? null;
  assert.equal(n('UK: BBC One HD'), 101);
  assert.equal(n('UK | BBC ONE FHD'), 101);
  assert.equal(n('BBC 2'), 102);
  assert.equal(n('UK: ITV 1'), 103);
  assert.equal(n('UK: ITV'), 103);
  assert.equal(n('Channel 4 HD'), 104);
  assert.equal(n('UK: Channel 5'), 105);
  assert.equal(n('UK: Dave'), 111);
  assert.equal(n('U&Dave'), 111);
  assert.equal(n('UK: Sky Sports Main Event'), 401);
  assert.equal(n('UK: CBeebies'), 608);
  assert.equal(n('UK: Film4'), 313);
  assert.equal(ukChannel('UK: Sky News').section, 'news');
  assert.equal(ukChannel('Discovery').section, 'documentaries');
  // +1 → Sky's 2xx; regions recognised; other countries and unknowns not.
  assert.equal(n('UK: ITV1 +1'), 203);
  assert.deepEqual([ukChannel('BBC One Scotland').n, ukChannel('BBC One Scotland').region], [101, 'scotland']);
  assert.equal(n('US: Discovery'), null);
  assert.equal(n('DE: RTL'), null);
  assert.equal(n('UK: Some Local Channel'), null);
  // Every number in the table is used once.
  const nums = UK_CHANNELS.map((r) => r[0]);
  assert.equal(new Set(nums).size, nums.length);
});

test('ukOrder: mainstream first, best version gets the number, the rest follow', () => {
  const names = [
    'US: Discovery',
    'UK: BBC One SD',
    'UK: Sky Sports Main Event',
    'UK: BBC One HD',
    'Random Channel',
    'UK: BBC One Scotland',
    'UK: BBC Two',
    'BBC One London',
    'UK: Discovery',
  ];
  const items = names.map((name, i) => ({ id: i, name, num: 50 - i, cat: '1' }));
  const out = ukOrder(items, { region: 'scotland' });
  const by = Object.fromEntries(out.map((c) => [c.name, c.num]));
  assert.equal(by['UK: BBC One Scotland'], 101); // your region wins
  assert.equal(by['UK: BBC Two'], 102);
  assert.equal(by['UK: Discovery'], 125);
  assert.equal(by['UK: Sky Sports Main Event'], 401);
  assert.deepEqual([by['UK: BBC One HD'], by['UK: BBC One SD'], by['BBC One London']].sort(), [800, 801, 802]);
  assert.equal(out.find((c) => c.name === 'UK: BBC One HD').num, 800); // HD before SD and other regions
  // Not UK: from 1000, in the provider's order (lower provider number first).
  assert.deepEqual([by['Random Channel'], by['US: Discovery']], [1000, 1001]);
  assert.equal(out[0].providerNum, 50);
  assert.equal(out.find((c) => c.name === 'UK: Sky Sports Main Event').genre, 'sports');
  // A UK-looking name in a US category stays out.
  const us = ukOrder([{ id: 1, name: 'Discovery', num: 1, cat: 'us' }], { catCountry: (it) => (it.cat === 'us' ? 'US' : null) });
  assert.equal(us[0].num, 1000);
  // Numbers are unique.
  assert.equal(new Set(out.map((c) => c.num)).size, out.length);
});

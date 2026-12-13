import test from 'node:test';
import assert from 'node:assert/strict';
import { chanKey, findChannel, findTitle, guideRows, withinMinutes, playingContext, localIso } from '../src/lib/askmatch.js';
import { parseAskReply } from '../electron/aiText.js';
import { parseAsk, PHONE_EVENTS, createPhoneForms } from '../electron/phonelogin.js';

const CH = [
  { id: 1, name: 'UK: BBC One SD', epg: 'bbcone.uk' },
  { id: 2, name: 'UK: BBC One FHD', epg: 'BBCOne.uk' },
  { id: 3, name: 'UK: BBC Two HD', epg: 'bbctwo.uk' },
  { id: 4, name: 'Sky Sports+ HD', epg: 'skysportsplus.uk' },
  { id: 5, name: 'Sky Sports Main Event 4K', epg: 'ssme.uk' },
  { id: 6, name: 'Sky Atlantic HD', epg: '' },
];

test('chanKey strips country prefixes and quality tags', () => {
  assert.equal(chanKey('UK: BBC One FHD'), 'bbcone');
  assert.equal(chanKey('|US| CNN HD'), 'cnn');
  assert.equal(chanKey('Sky Sports+ HD'), 'skysportsplus');
});

test('findChannel: exact (best quality), number words, prefixes', () => {
  assert.equal(findChannel('BBC One', CH).id, 2);
  assert.equal(findChannel('bbc 1', CH).id, 2);
  assert.equal(findChannel('Sky Sports Main Event', CH).id, 5);
  assert.equal(findChannel('sky atlantic', CH).id, 6);
  assert.equal(findChannel('ITV', CH), null);
  assert.equal(findChannel('', CH), null);
});

test('findTitle: by clean title, year and type', () => {
  const cat = {
    vod: {
      items: [
        { kind: 'movie', id: 1, name: 'EN - Heat (1995) [4K]' },
        { kind: 'movie', id: 2, name: 'Heat (1986)' },
      ],
    },
    series: {
      items: [
        { kind: 'series', id: 9, name: '|UK| The Severance', icon: 'x' },
        { kind: 'series', id: 10, name: 'Severance', icon: 'y' },
      ],
    },
  };
  assert.equal(findTitle('Heat', cat, { year: 1995 }).id, 1);
  assert.equal(findTitle('heat', cat, { type: 'movie', year: 1986 }).id, 2);
  assert.ok([9, 10].includes(findTitle('Severance', cat, { type: 'tv' }).id));
  assert.equal(findTitle('Heat', cat, { type: 'tv' }), null);
  assert.equal(findTitle('Nope', cat), null);
});

test('guideRows: channels from the playlist, duplicates folded', () => {
  const progs = [
    { epgId: 'bbcone.uk', start: 1, stop: 2, title: 'Match of the Day' },
    { epgId: 'BBCONE.UK', start: 1, stop: 2, title: 'Match of the Day' },
    { epgId: 'unknown', start: 3, stop: 4, title: 'Elsewhere' },
    { epgId: 'skysportsplus.uk', start: 5, stop: 6, title: 'Football' },
  ];
  const rows = guideRows(progs, CH);
  assert.deepEqual(
    rows.map((r) => [r.title, r.channel.id]),
    [
      ['Match of the Day', 2],
      ['Football', 4],
    ]
  );
});

test('withinMinutes keeps short and unknown lengths', () => {
  const items = [{ duration: 85 * 60 }, { duration: 140 * 60 }, { duration: 0 }];
  assert.equal(withinMinutes(items, 90).length, 2);
  assert.equal(withinMinutes(items, null).length, 3);
});

test('playingContext and localIso', () => {
  assert.equal(playingContext({ item: { kind: 'live', name: 'BBC One' } }), 'Live TV: BBC One');
  assert.match(playingContext({ item: { kind: 'episode', seriesName: 'Slow Horses', season: 2, episode: 3, name: 'Hard Lines' } }), /Slow Horses S2E3/);
  assert.equal(playingContext(null), null);
  assert.equal(localIso(new Date(2026, 11, 12, 21, 5, 30)), '2026-12-12T21:05:00');
});

test('parseAskReply: each intent checked, junk becomes a search', () => {
  assert.deepEqual(parseAskReply('{"intent":"channel","channel":"BBC One"}', 'q'), { intent: 'channel', channel: 'BBC One' });
  assert.deepEqual(parseAskReply('```json\n{"intent":"open","title":"Heat","year":1995,"type":"movie"}\n```', 'q'), {
    intent: 'open',
    title: 'Heat',
    year: 1995,
    type: 'movie',
  });
  const t = parseAskReply(
    '{"intent":"titles","say":"Funny films","titles":[{"title":"Hot Fuzz","year":2007,"type":"movie","reason":"Edgar Wright"}],"maxMinutes":90}',
    'q'
  );
  assert.equal(t.intent, 'titles');
  assert.equal(t.titles[0].title, 'Hot Fuzz');
  assert.equal(t.maxMinutes, 90);
  const g = parseAskReply('{"intent":"guide","keywords":["Football"," Premier League "],"from":"2026-12-12T19:00:00","to":"bad"}', 'q');
  assert.deepEqual(g.keywords, ['football', 'premier league']);
  assert.equal(typeof g.from, 'number');
  assert.equal(g.to, null);
  assert.deepEqual(parseAskReply('{"intent":"player","command":"back","seconds":30}', 'q'), { intent: 'player', command: 'back', seconds: 30, minutes: null });
  assert.deepEqual(parseAskReply('{"intent":"player","command":"format_disk"}', 'make it so'), { intent: 'search', query: 'make it so' });
  assert.deepEqual(parseAskReply('not json at all', 'bbc one'), { intent: 'search', query: 'bbc one' });
  assert.equal(parseAskReply('{"intent":"unknown"}', 'q').intent, 'unknown');
});

test('phone Ask page: parses a request and stays open for the next one', () => {
  assert.deepEqual(parseAsk('q=put+on+%20BBC+One'), { fields: { q: 'put on BBC One' } });
  assert.ok(parseAsk('q=').error);
  assert.equal(PHONE_EVENTS.ask, 'phonelink:ask');
  const f = createPhoneForms();
  const tok = f.start('ask');
  const r1 = f.respond({ method: 'POST', path: `/${tok}`, body: 'q=hello' });
  assert.equal(r1.kind, 'ask');
  assert.deepEqual(r1.fields, { q: 'hello' });
  assert.match(r1.html, /Sent ✓/);
  assert.match(r1.html, /<form/);
  // Same link works again (unlike the one-use playlist form).
  assert.equal(f.respond({ method: 'POST', path: `/${tok}`, body: 'q=again' }).fields.q, 'again');
});

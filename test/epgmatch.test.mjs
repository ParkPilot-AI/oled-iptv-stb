import test from 'node:test';
import assert from 'node:assert/strict';
import { createXmltvParser, createEpgCollector, nowNext } from '../electron/xmltv.js';
import {
  chanKey,
  guideIndex,
  matchChannel,
  candidateFinder,
  bestGuide,
  guideOffset,
  shiftList,
  tidyTitle,
  isLiveTitle,
  programmeTag,
} from '../electron/epgmatch.js';
import { guideMatchPrompt, parseGuideMatch } from '../electron/aiText.js';

const GUIDE = [
  { id: 'BBCOneLondonHD.uk', names: ['BBC One London HD'] },
  { id: 'BBCOneScotHD.uk', names: ['BBC One Scotland HD'] },
  { id: 'BBCOneWest.uk', names: ['BBC One West HD'] },
  { id: 'BBCTwoHD.uk', names: ['BBC Two HD'] },
  { id: 'ITV1London.uk', names: ['ITV1 London HD'] },
  { id: 'ITV1Plus1London.uk', names: ['ITV+1 London'] },
  { id: '5.uk', names: ['5 HD'] },
  { id: 'E4.uk', names: ['E4'] },
  { id: 'E4Extra.uk', names: ['E4 Extra'] },
  { id: 'E4Plus1.uk', names: ['E4 +1'] },
  { id: 'Channel4London.uk', names: ['Channel 4 London HD'] },
  { id: 'SkyNews.uk', names: ['Sky News'] },
  { id: 'CNN.us', names: ['CNN'] },
];

test('chanKey normalises names and guide ids alike', () => {
  assert.equal(chanKey('UK: BBC One HD').key, 'bbc1');
  assert.equal(chanKey('BBCOne.uk').key, 'bbc1');
  assert.equal(chanKey('BBCOne.uk').country, 'GB');
  assert.equal(chanKey('UK | Channel 5 FHD').key, '5');
  assert.equal(chanKey('ITV').key, 'itv1');
});

test('matchChannel: own id, name, region, +1 and country', () => {
  const gi = guideIndex(GUIDE);
  const m = (name, epg = '', extra = {}) => matchChannel({ id: 7, name, epg }, gi, extra);
  assert.equal(m('Anything', 'skynews.uk'), 'skynews.uk');
  assert.equal(m('UK: BBC One HD'), 'bbconelondonhd.uk');
  assert.equal(m('UK: BBC One HD', '', { region: 'west' }), 'bbconewest.uk');
  assert.equal(m('UK: BBC One Scotland'), 'bbconescothd.uk');
  assert.equal(m('UK: BBC TWO'), 'bbctwohd.uk');
  assert.equal(m('UK: ITV 1 HD'), 'itv1london.uk');
  assert.equal(m('UK: ITV +1'), 'itv1plus1london.uk');
  assert.equal(m('UK: Channel 5'), '5.uk');
  assert.equal(m('UK: E4'), 'e4.uk');
  assert.equal(m('UK: E4 +1'), 'e4plus1.uk');
  assert.equal(m('UK: Channel 4'), 'channel4london.uk');
  assert.equal(m('US: Sky News'), null); // different country
  assert.equal(m('Dave'), null);
  assert.equal(m('Dave', '', { ai: { 7: 'e4.uk' } }), 'e4.uk');
  assert.equal(m('UK: BBC One', '', { overrides: { 7: 'BBCTwoHD.uk' } }), 'bbctwohd.uk');
  assert.equal(m('UK: BBC One', '', { overrides: { 7: 'gone.uk' } }), 'bbconelondonhd.uk');
});

test('candidateFinder ranks likely guide channels', () => {
  const find = candidateFinder(GUIDE);
  const r = find('UK: E4 HD', 3);
  assert.equal(r[0].id, 'e4.uk');
  assert.ok(find('BBC One Wales', 5).some((c) => c.id.startsWith('bbcone')));
  assert.deepEqual(find('zzzz', 5), []);
});

test('parser reads the channel list and categories', () => {
  const chans = [];
  const progs = [];
  const p = createXmltvParser(
    (x) => progs.push(x),
    (c) => chans.push(c)
  );
  const xml = `<tv><channel id="a.uk"><display-name>A &amp; B</display-name><display-name>AB</display-name></channel><channel id="c.uk"><display-name>C</display-name></channel>
<programme start="20261213120000 +0000" stop="20261213130000 +0000" channel="a.uk"><title>News</title><category>News</category><category>Current affairs</category></programme></tv>`;
  for (let i = 0; i < xml.length; i += 17) p.push(xml.slice(i, i + 17)); // chunked
  p.end();
  assert.deepEqual(chans, [
    { id: 'a.uk', names: ['A & B', 'AB'] },
    { id: 'c.uk', names: ['C'] },
  ]);
  assert.equal(progs.length, 1);
  assert.deepEqual(progs[0].categories, ['News', 'Current affairs']);
});

test('collector keeps tag and live flag; nowNext exposes them', () => {
  const c = createEpgCollector({ from: 0, to: 1e15, wanted: null });
  c.onProgramme({ channel: 'X', start: 1000, stop: 5000, title: 'Match', desc: '', tag: 'sport', live: true });
  c.onProgramme({ channel: 'X', start: 5000, stop: 9000, title: 'After', desc: '' });
  const { index } = c.finish();
  const r = nowNext(index.x, 2000);
  assert.deepEqual(r.now, { start: 1000, stop: 5000, title: 'Match', desc: '', tag: 'sport', live: true });
  assert.deepEqual(r.next, { start: 5000, stop: 9000, title: 'After', desc: '' });
});

const H = 3600e3;
test('bestGuide prefers an accurate source with near-full coverage', () => {
  const now = 0;
  const full = [[0, 12 * H, 'a', '']];
  const most = [[0, 10 * H, 'a', '']];
  const little = [[0, 2 * H, 'a', '']];
  assert.equal(
    bestGuide(
      [
        { key: 'p', list: full },
        { key: 's1:x', list: most, preferred: true },
      ],
      now
    ),
    's1:x'
  );
  assert.equal(
    bestGuide(
      [
        { key: 'p', list: full },
        { key: 's1:x', list: little, preferred: true },
      ],
      now
    ),
    'p'
  );
  assert.equal(bestGuide([{ key: null }, { key: 's2:y', list: little }], now), 's2:y');
  assert.equal(bestGuide([{ key: null }], now), null);
});

test('guideOffset spots a guide an hour out, and only then', () => {
  const ref = ['News', 'Quiz Night', 'Drama One', 'Film Club', 'Late Show'].map((t, i) => [i * H, (i + 1) * H, t, '']);
  const late = ref.map((p) => [p[0] + H, p[1] + H, p[2], '']);
  assert.equal(guideOffset(late, ref), H);
  assert.equal(guideOffset(ref, ref), null);
  const nudged = ref.map((p) => [p[0] + 5 * 60e3, p[1], p[2], '']);
  assert.equal(guideOffset(nudged, ref), null); // a few minutes is normal
  assert.equal(guideOffset(late.slice(0, 2), ref), null); // too little evidence
  assert.deepEqual(shiftList(late, H)[0].slice(0, 2), [0, H]);
});

test('titles are tidied and tagged without inventing anything', () => {
  assert.equal(tidyTitle('LIVE: EPL: Arsenal v Chelsea (HD) [S]'), 'EPL: Arsenal v Chelsea');
  assert.equal(tidyTitle('New: Silent Witness'), 'Silent Witness');
  assert.equal(tidyTitle('The News (2026)'), 'The News (2026)');
  assert.ok(isLiveTitle('LIVE: Darts'));
  assert.ok(!isLiveTitle('Live at the Apollo'));
  assert.equal(programmeTag(['Movie', 'Drama']), 'film');
  assert.equal(programmeTag(['Sports']), 'sport');
  assert.equal(programmeTag([], 'Premier League: Arsenal v Chelsea'), 'sport');
  assert.equal(programmeTag(['Children']), 'kids');
  assert.equal(programmeTag([], 'BBC News at Six'), 'news');
  assert.equal(programmeTag([], 'Gardeners World'), '');
});

test('AI guide matching only accepts offered candidates', () => {
  const batch = [
    { id: 11, name: 'UK: Dave', cands: [{ id: 'udave.uk', name: 'U&Dave' }] },
    { id: 12, name: 'UK: Gold', cands: [{ id: 'ugold.uk', name: 'U&Gold' }] },
    { id: 13, name: 'Weird', cands: [{ id: 'a.uk', name: 'A' }] },
  ];
  assert.match(guideMatchPrompt(batch), /1\. UK: Dave\n {3}- udave\.uk — U&Dave/);
  assert.deepEqual(parseGuideMatch('{"1":"UDave.uk","2":"invented.uk","3":null}', batch), { 11: 'udave.uk', 12: null, 13: null });
  assert.deepEqual(parseGuideMatch('nonsense', batch), {});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJson, looksEnglish, applyNameReply, applyEnglishNames, cleanSuggestions, claude } from '../electron/aiText.js';
import { matchMixed } from '../src/lib/discover.js';
import { pickPlot } from '../src/lib/english.js';

test('model replies: JSON found inside prose or code fences', () => {
  assert.deepEqual(parseJson('Here you go:\n```json\n[{"title":"Heat"}]\n```'), [{ title: 'Heat' }]);
  assert.deepEqual(parseJson('{"0": "Amélie"} trailing words } ]'), { 0: 'Amélie' });
  assert.equal(parseJson('no json here'), null);
});

test('English check for descriptions', () => {
  assert.equal(looksEnglish('A young man returns to his home town after the death of his father and finds that the farm is in ruin.'), true);
  assert.equal(looksEnglish('Un jeune homme revient dans sa ville natale après la mort de son père et découvre la ferme en ruine.'), false);
  assert.equal(looksEnglish('Ein junger Mann kehrt nach dem Tod seines Vaters in seine Heimatstadt zurück.'), false);
  assert.equal(looksEnglish('Heat'), true);
});

test('name batches: only changed names, by index, kept sane', () => {
  const batch = ["FR - Le Fabuleux Destin d'Amélie Poulain (2001)", 'EN - Heat (1995)', '|DE| Das Leben der Anderen 4K'];
  const map = applyNameReply(batch, '{"0": "FR - Amélie (2001)", "2": "|DE| The Lives of Others 4K", "7": "junk", "1": "EN - Heat (1995)"}');
  assert.deepEqual(map, { [batch[0]]: 'FR - Amélie (2001)', [batch[2]]: '|DE| The Lives of Others 4K' });
  assert.equal(applyNameReply(batch, 'sorry'), null);
  assert.deepEqual(applyNameReply(batch, '{}'), {});
});

test('catalogue: English names applied to films and series, original kept', () => {
  const cat = {
    live: { items: [{ kind: 'live', id: 1, name: 'TF1' }] },
    vod: {
      items: [
        { kind: 'movie', id: 2, name: 'Das Boot' },
        { kind: 'movie', id: 3, name: 'Le Samouraï' },
      ],
    },
    series: { items: [{ kind: 'series', id: 4, name: 'La Casa de Papel' }] },
  };
  const out = applyEnglishNames(cat, { 'Le Samouraï': 'The Samurai', 'La Casa de Papel': 'Money Heist', TF1: 'nope' });
  assert.equal(out.live.items[0].name, 'TF1'); // channels untouched
  assert.equal(out.vod.items[0].name, 'Das Boot');
  assert.deepEqual(out.vod.items[1], { kind: 'movie', id: 3, name: 'The Samurai', origName: 'Le Samouraï' });
  assert.equal(out.series.items[0].name, 'Money Heist');
  assert.equal(applyEnglishNames(cat, null), cat);
});

test('suggestions cleaned: types, years, duplicates', () => {
  assert.deepEqual(
    cleanSuggestions([
      { title: ' Heat ', year: 1995, type: 'movie' },
      { title: 'heat', year: '1995', type: 'movie' },
      { title: 'Sherlock', type: 'series', year: 'x' },
      { year: 2000 },
      null,
    ]),
    [
      { title: 'Heat', year: '1995', type: 'movie', reason: '' },
      { title: 'Sherlock', year: '', type: 'tv', reason: '' },
    ]
  );
  assert.deepEqual(cleanSuggestions('nope'), []);
});

test('AI results matched to the catalogue (with or without a TMDB id)', () => {
  const catalog = {
    vod: {
      items: [
        { kind: 'movie', id: 1, name: 'EN - Heat (1995)', year: '1995' },
        { kind: 'movie', id: 2, name: 'Heat (2013)', tmdbId: 99 },
      ],
    },
    series: { items: [{ kind: 'series', id: 3, name: 'Sherlock' }] },
  };
  const out = matchMixed(
    [
      { id: null, title: 'Heat', year: '1995', kind: 'movie', reason: 'Because you liked Ronin' },
      { id: 19995, title: 'Sherlock', year: '2010', kind: 'tv' },
      { id: null, title: 'Not There', year: '', kind: 'movie' },
    ],
    catalog
  );
  assert.deepEqual(
    out.map((x) => [x.kind, x.id, x.reason]),
    [
      ['movie', 1, 'Because you liked Ronin'],
      ['series', 3, undefined],
    ]
  );
  assert.deepEqual(matchMixed([{ id: null, title: 'Sherlock', kind: 'tv' }], catalog, { exclude: ['series:3'] }), []);
});

test('descriptions: TMDB en-GB first when English is wanted', () => {
  assert.equal(pickPlot('Résumé du film', 'The film', true), 'The film');
  assert.equal(pickPlot('Résumé du film', 'The film', false), 'Résumé du film');
  assert.equal(pickPlot('', 'The film', false), 'The film');
  assert.equal(pickPlot('Plot', '', true), 'Plot');
});

test('Messages API request (fake server)', async (t) => {
  const http = await import('node:http');
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const j = JSON.parse(body);
      seen.push({ key: req.headers['x-api-key'], version: req.headers['anthropic-version'], model: j.model, prompt: j.messages[0].content });
      const names = JSON.parse(j.messages[0].content);
      const reply = Object.fromEntries(
        Object.entries(names)
          .filter(([, n]) => /^FR/.test(n))
          .map(([i, n]) => [i, n.replace('Les Intouchables', 'The Intouchables')])
      );
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
    });
  });
  await new Promise((r) => srv.listen(0, r));
  t.after(() => srv.close());
  const api = `http://127.0.0.1:${srv.address().port}/v1/messages`;
  const text = await claude({ api, key: 'sk-ant-x', system: 's', prompt: '{"0":"FR - Les Intouchables"}' });
  assert.deepEqual(JSON.parse(text), { 0: 'FR - The Intouchables' });
  assert.equal(seen[0].key, 'sk-ant-x');
  assert.equal(seen[0].version, '2023-06-01');
  assert.equal(seen[0].model, 'claude-haiku-5-5');
});

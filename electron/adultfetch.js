// Adult films and series that panels leave out of their full lists (pure apart
// from the fetcher it's given; used by the catalogue worker, tested on its own).
import { apiUrl } from './xtream.js';
import { ADULT_CAT_RE } from './artmatch.js';

/** Adult categories with no titles in the full list: fetch them one by one (3 at a time, ≤80). */
export async function fillAdultCategories(creds, sec, action, norm, fetcher) {
  const have = new Set(sec.items.map((it) => it.cat));
  const empty = sec.categories.filter((c) => (c.adult || ADULT_CAT_RE.test(c.name)) && !have.has(c.id)).slice(0, 80);
  const seen = new Set(sec.items.map((it) => it.id));
  let added = 0;
  for (let i = 0; i < empty.length; i += 3) {
    const lists = await Promise.all(
      empty.slice(i, i + 3).map((c) =>
        fetcher(apiUrl(creds, action, { category_id: c.id }), { timeoutMs: 60000 })
          .then((l) => norm(l).map((it) => ({ ...it, cat: it.cat || c.id })))
          .catch(() => [])
      )
    );
    for (const it of lists.flat()) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      sec.items.push(it);
      added++;
    }
  }
  return added;
}

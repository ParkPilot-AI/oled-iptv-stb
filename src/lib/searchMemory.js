// What the Search page starts with (kept outside the page so it can load on demand).
export const searchMemory = { q: '', chip: null };

/** Start the next search with this text (another app asked ONYX to search for a title). */
export function presetSearch(q) {
  searchMemory.q = String(q || '');
  searchMemory.chip = null;
}

// Your region first: provider categories for your country ("UK | Entertainment",
// "GB: Sports", "[UK] Kids") go to the front of the category list, from the
// device's language setting (en-GB → GB). Pure apart from localeCountry().

// Codes providers use → ISO country code.
const ALIAS = {
  UK: 'GB',
  ENG: 'GB',
  EN: 'GB',
  USA: 'US',
  CAN: 'CA',
  AUS: 'AU',
  IRL: 'IE',
  NZL: 'NZ',
  DEU: 'DE',
  GER: 'DE',
  FRA: 'FR',
  ESP: 'ES',
  ITA: 'IT',
  NLD: 'NL',
  POR: 'PT',
  TUR: 'TR',
  IND: 'IN',
  PAK: 'PK',
};

/** The device's country (e.g. 'GB'), from its language list; null if none says. */
export function localeCountry(langs = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : []) {
  for (const l of langs || []) {
    const m = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(String(l || ''));
    if (m) return m[1].toUpperCase();
  }
  return null;
}

/** A category name's country prefix ('UK | Sports' → 'GB'), or null. */
export function catCountry(name) {
  const m = /^\s*[[(]?\s*([A-Za-z]{2,3})\s*[\])]?\s*(?:[|:\-–]|\s(?=\S))/.exec(String(name || ''));
  if (!m) return null;
  const code = m[1].toUpperCase();
  // Only all-caps prefixes count: "My Channels" isn't the country "MY".
  if (m[1] !== code) return null;
  return ALIAS[code] || (code.length === 2 ? code : null);
}

/** Categories with the home country's first (otherwise in the provider's order). */
export function orderCats(cats, country) {
  if (!country || !cats?.length) return cats;
  const home = [];
  const rest = [];
  for (const c of cats) (catCountry(c.name) === country ? home : rest).push(c);
  return home.length ? [...home, ...rest] : cats;
}

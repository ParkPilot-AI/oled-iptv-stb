// Button mapping (Settings → General → Button mapping): which remote button does
// which function. Pure helpers, used by src/components/ButtonMapping.jsx.

// The ONYX remote's default mapping (keep in step with electron/store.js):
// Volume + sends '=', Volume − '-', ≡ 'c', Home 'Escape' (Back is BrowserBack, Info 'i').
export const DEFAULT_KEYS = Object.freeze({ '=': 'AudioVolumeUp', '-': 'AudioVolumeDown', c: 'ContextMenu', Escape: 'BrowserHome' });

/** Function → [label, the key name it becomes]. */
export const FUNCTIONS = [
  ['Up', 'ArrowUp'],
  ['Down', 'ArrowDown'],
  ['Left', 'ArrowLeft'],
  ['Right', 'ArrowRight'],
  ['OK', 'Enter'],
  ['Back', 'BrowserBack'],
  ['Home', 'BrowserHome'],
  ['i (Info)', 'Info'],
  ['≡ (Menu)', 'ContextMenu'],
  ['Play / Pause', 'MediaPlayPause'],
  ['Stop', 'MediaStop'],
  ['Volume +', 'AudioVolumeUp'],
  ['Volume −', 'AudioVolumeDown'],
  ['Mute', 'AudioVolumeMute'],
  ['Channel +', 'ChannelUp'],
  ['Channel −', 'ChannelDown'],
  ['Guide', 'Guide'],
  ['Subtitles', 'Subtitle'],
  ['Audio track', 'AudioTrack'],
];

export const usableKey = (k) => !!k && k !== 'Unidentified' && k !== 'Dead' && k !== 'Process';

/** Buttons mapped to a key name: "code 115", "F13"… */
export function mappedTo(keyName, learned = {}, learnedKeys = {}) {
  const out = [];
  for (const [code, k] of Object.entries(learned || {})) if (k === keyName) out.push(`code ${code}`);
  for (const [key, k] of Object.entries(learnedKeys || {})) if (k === keyName) out.push(key);
  return out;
}

/** The settings patch that maps a captured press to `keyName` (one button → one function). */
export function mappingPatch(press, keyName, learned = {}, learnedKeys = {}) {
  if (press.code != null) return { remoteLearned: { ...learned, [press.code]: keyName } };
  if (usableKey(press.key)) return { remoteLearnedKeys: { ...learnedKeys, [press.key]: keyName } };
  return null;
}


// Translation cache, persisted to chrome.storage.local under a single key.
// Mirrors the Zotero version's exact + superset lookups, minus the per-paper
// files — there is no "paper" on the open web, so one global store keyed by
// (targetLang + source text) is the natural analog.

const STORAGE_KEY = 'vibeCache';
const SUPERSET_SLACK = 1000; // max extra chars a cached passage may exceed the selection by
const SAVE_DEBOUNCE_MS = 1200;

let _index = null; // { hash: { s, t, l } }  s=source, t=translation, l=lang
let _loaded = false;
let _saveTimer = null;
let _dirty = false;

// cyrb53 — fast, low-collision string hash, keeps the stored index compact.
function hashKey(lang, text) {
  const str = lang + '' + text;
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export async function loadCache() {
  if (_loaded) return;
  _loaded = true;
  try {
    const got = await chrome.storage.local.get(STORAGE_KEY);
    _index = got[STORAGE_KEY] || {};
  } catch (e) {
    _index = {};
  }
}

export function lookupExact(lang, text) {
  const e = _index && _index[hashKey(lang, text)];
  return e ? e.t : null;
}

// Shortest cached source (same lang) that CONTAINS `text` — lets a sub-selection
// of an already-translated passage show a result instantly, then refine.
export function lookupSuperset(lang, text) {
  if (!_index) return null;
  let best = null,
    bestLen = Infinity;
  for (const k in _index) {
    const v = _index[k];
    if (!v || v.l !== lang || !v.s) continue;
    if (v.s.length > text.length && v.s.length < bestLen && v.s.indexOf(text) !== -1) {
      best = v;
      bestLen = v.s.length;
    }
  }
  return best && bestLen <= text.length + SUPERSET_SLACK ? best.t : null;
}

export function record(lang, text, t) {
  if (!_index) _index = {};
  _index[hashKey(lang, text)] = { s: text, t, l: lang };
  scheduleSave();
}

function scheduleSave() {
  _dirty = true;
  if (_saveTimer) return;
  _saveTimer = setTimeout(flush, SAVE_DEBOUNCE_MS);
}

async function flush() {
  _saveTimer = null;
  if (!_dirty) return;
  _dirty = false;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: _index });
  } catch (e) {
    _dirty = true; // retry on the next record
  }
}

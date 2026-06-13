// Shared defaults + prompt construction. Imported by the service worker and the
// options page (both ES-module contexts). Content scripts do not use this file.

export const DEFAULT_TARGET = '繁體中文（台灣）';

// Human-readable target strings — fed straight into the prompt, so no language
// codes to map (the Zotero version did the same with its targetLang pref).
export const TARGET_OPTIONS = [
  '繁體中文（台灣）',
  '简体中文',
  'English',
  '日本語',
  '한국어',
];

export const DEFAULT_TEMPERATURE = 0.3;
export const DEFAULT_AUTO = true;

// Translation backend. 'auto' uses Gemini Nano on Chrome, local Ollama elsewhere
// (Arc/Edge/Brave have no Gemini Nano).
export const DEFAULT_BACKEND = 'auto';
export const BACKEND_OPTIONS = [
  { value: 'auto', label: '自動（Chrome→Gemini Nano，其它→Ollama）' },
  { value: 'nano', label: 'Gemini Nano（僅 Google Chrome）' },
  { value: 'ollama', label: '本機 Ollama（任何瀏覽器）' },
];
export const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434/v1/chat/completions';
export const DEFAULT_OLLAMA_MODEL = 'qwen2.5:3b';

// ${target} is interpolated with the chosen target language at call time.
// Ported from zotero-vibe-reading's prefs.js prompt, split into a system role.
export const DEFAULT_SYSTEM_PROMPT =
  "You are an expert translator. Translate the user's text into natural, fluent ${target}.\n\n" +
  "Rules:\n" +
  "1. Write idiomatic, readable output — prioritise natural phrasing and flow over literal word-for-word translation, while keeping the meaning precise. Avoid translationese.\n" +
  "2. Keep ALL named entities in their original English: product / system / tool / framework / hardware / API names, acronyms, algorithm and model names, and author names — including names that look like ordinary words (e.g. TrustZone, OP-TEE, QEMU, KVM, GICv3). Do NOT translate or transliterate them.\n" +
  "3. DO translate general technical vocabulary naturally (e.g. binary translation → 二進位轉譯, cryptographic operations → 加密運算).\n" +
  "4. When the target is Traditional Chinese, use Taiwan characters and terminology only — never Simplified.\n" +
  "5. Output ONLY the translation — no explanations, notes, quotes, or the original text.";

export function buildSystemPrompt(target, template) {
  const t = template && template.trim() ? template : DEFAULT_SYSTEM_PROMPT;
  return t.split('${target}').join(target || DEFAULT_TARGET);
}

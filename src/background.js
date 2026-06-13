// Service worker: translates via Chrome's Gemini Nano (Prompt API) when present,
// and falls back to a local Ollama otherwise — so it also works on Chromium
// browsers without Gemini Nano (Arc / Edge / Brave). Streams results back to the
// content script over a long-lived Port.

import { loadCache, lookupExact, lookupSuperset, record } from './lib/cache.js';
import {
  buildSystemPrompt,
  DEFAULT_TARGET,
  DEFAULT_TEMPERATURE,
  DEFAULT_BACKEND,
  DEFAULT_OLLAMA_ENDPOINT,
  DEFAULT_OLLAMA_MODEL,
} from './lib/prompt.js';

const MENU_ID = 'vibe-translate-selection';
const TOP_K = 3;
const AVAIL_TIMEOUT_MS = 5000; // bound LanguageModel.availability()
const MODEL_IDLE_MS = 15000; // max time create() may stall with no download progress

async function getSettings() {
  const d = await chrome.storage.local.get([
    'targetLang',
    'temperature',
    'systemPrompt',
    'backend',
    'ollamaEndpoint',
    'ollamaModel',
  ]);
  const temp = parseFloat(d.temperature);
  return {
    target: d.targetLang || DEFAULT_TARGET,
    temperature: isNaN(temp) ? DEFAULT_TEMPERATURE : temp,
    systemPrompt: d.systemPrompt || '',
    backend: d.backend || DEFAULT_BACKEND,
    ollamaEndpoint: d.ollamaEndpoint || DEFAULT_OLLAMA_ENDPOINT,
    ollamaModel: d.ollamaModel || DEFAULT_OLLAMA_MODEL,
  };
}

function withTimeout(promise, ms) {
  let to;
  const timeout = new Promise((_, reject) => {
    to = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(to));
}

// ─── Backend resolution ───────────────────────────────────────────────────────
let _autoBackend = null; // cached 'auto' result for this SW lifetime
async function resolveBackend() {
  const { backend } = await getSettings();
  if (backend === 'nano' || backend === 'ollama') return backend;
  if (_autoBackend) return _autoBackend;
  let b = 'ollama'; // default when Gemini Nano isn't usable (Arc/Edge/Brave)
  if (typeof LanguageModel !== 'undefined') {
    try {
      const a = await withTimeout(LanguageModel.availability(), 3000);
      if (a && a !== 'unavailable') b = 'nano';
    } catch (e) {
      b = 'ollama';
    }
  }
  _autoBackend = b;
  return b;
}

// ─── Gemini Nano (Prompt API) ─────────────────────────────────────────────────
// create() guarded by an idle watchdog: rejects only if it neither resolves nor
// reports download progress within MODEL_IDLE_MS (re-armed by progress events,
// so Chrome's real first-run download isn't cut off; a stalled fork is bounded).
function createSession(systemPrompt, temperature, onStatus) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(v);
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => finish(reject, new Error('模型載入停滯（' + Math.round(MODEL_IDLE_MS / 1000) + ' 秒無進度）。可改用本機 Ollama。')),
        MODEL_IDLE_MS
      );
    };
    arm();
    LanguageModel.create({
      initialPrompts: [{ role: 'system', content: systemPrompt }],
      temperature,
      topK: TOP_K,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          arm();
          if (onStatus) onStatus(`下載模型 ${Math.round(e.loaded * 100)}%（僅首次）…`);
        });
      },
    }).then((s) => finish(resolve, s), (e) => finish(reject, e));
  });
}

async function nanoStream(text, onDelta, onStatus) {
  if (typeof LanguageModel === 'undefined') {
    throw new Error('此瀏覽器無內建 AI（Gemini Nano 僅支援 Google Chrome 138+）。可在設定頁改用本機 Ollama。');
  }
  let avail;
  try {
    avail = await withTimeout(LanguageModel.availability(), AVAIL_TIMEOUT_MS);
  } catch (e) {
    throw new Error('AI 偵測逾時：此瀏覽器宣告了 Gemini Nano 介面卻無法使用（Arc／Edge／Brave）。請改用 Google Chrome，或在設定頁改用本機 Ollama。');
  }
  if (avail === 'unavailable') {
    throw new Error('Gemini Nano 不可用。請到 chrome://components 更新模型，或改用本機 Ollama。');
  }
  const { target, temperature, systemPrompt } = await getSettings();
  const session = await createSession(buildSystemPrompt(target, systemPrompt), temperature, onStatus);
  try {
    let acc = '';
    for await (const chunk of session.promptStreaming(text)) {
      acc += chunk;
      if (onDelta) onDelta(acc);
    }
    return acc.trim();
  } finally {
    try {
      session.destroy();
    } catch (e) {}
  }
}

// ─── Local Ollama (OpenAI-compatible streaming) ───────────────────────────────
async function ollamaStream(text, onDelta, onStatus) {
  const { ollamaEndpoint, ollamaModel, target, temperature, systemPrompt } = await getSettings();
  if (onStatus) onStatus('連線本機 Ollama…');
  const body = JSON.stringify({
    model: ollamaModel,
    messages: [
      { role: 'system', content: buildSystemPrompt(target, systemPrompt) },
      { role: 'user', content: text },
    ],
    temperature,
    stream: true,
  });

  let resp;
  try {
    resp = await fetch(ollamaEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  } catch (e) {
    throw new Error('連不到本機 Ollama（' + ollamaEndpoint + '）。請確認 Ollama 正在執行（ollama serve）。');
  }
  if (resp.status === 403) {
    throw new Error('Ollama 拒絕擴充功能來源（CORS）。請設定 OLLAMA_ORIGINS=chrome-extension://* 後重啟 Ollama。');
  }
  if (!resp.ok) throw new Error('Ollama HTTP ' + resp.status);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let acc = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep last (maybe partial) line
    for (const line of lines) {
      const s = line.trim();
      if (s.indexOf('data:') !== 0) continue;
      const payload = s.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        const ch = obj.choices && obj.choices[0];
        const delta = ch && ch.delta && ch.delta.content;
        if (delta) {
          acc += delta;
          if (onDelta) onDelta(acc);
        }
      } catch (e) {
        /* partial JSON across chunks — ignore */
      }
    }
  }
  if (!acc) throw new Error('Ollama 空回應（模型可能不存在：' + ollamaModel + '）。');
  return acc.trim();
}

// ─── Dispatch ─────────────────────────────────────────────────────────────────
async function streamTranslate(text, onDelta, onStatus) {
  // E2E seam (dev only): deterministic fake stream when __vibeMock is set, so the
  // pipeline can be verified in headless Chromium. Never set in normal use.
  const { __vibeMock } = await chrome.storage.local.get('__vibeMock');
  if (__vibeMock) {
    const fake = '【測試】' + text.slice(0, 40) + ' → 這是模擬翻譯結果。';
    let acc = '';
    for (const ch of fake) {
      acc += ch;
      if (onDelta) onDelta(acc);
      await new Promise((r) => setTimeout(r, 6));
    }
    return acc.trim();
  }
  const backend = await resolveBackend();
  return backend === 'ollama' ? ollamaStream(text, onDelta, onStatus) : nanoStream(text, onDelta, onStatus);
}

// ─── Port: content script ⇄ service worker ────────────────────────────────────
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'vibe-translate') return;
  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.type !== 'translate') return;
    const id = msg.id;
    const text = (msg.text || '').trim();
    const reply = (m) => {
      try {
        port.postMessage({ id, ...m });
      } catch (e) {}
    };

    if (!text) {
      reply({ type: 'error', message: '沒有選取文字。' });
      return;
    }

    try {
      await loadCache();
      const { target } = await getSettings();

      const exact = lookupExact(target, text);
      if (exact != null) {
        reply({ type: 'cached', text: exact });
        return;
      }

      const sup = lookupSuperset(target, text);
      if (sup != null) reply({ type: 'cached', text: sup }); // instant preview, then refine below

      const full = await streamTranslate(
        text,
        (acc) => reply({ type: 'delta', text: acc }),
        (status) => reply({ type: 'status', text: status })
      );
      record(target, text, full);
      reply({ type: 'done', text: full });
    } catch (e) {
      reply({ type: 'error', message: String((e && e.message) || e) });
    }
  });
});

// ─── Right-click "translate selection" (manual trigger) ───────────────────────
function setupMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: '用「氛圍翻譯」翻譯選取文字',
      contexts: ['selection'],
    });
  });
}
chrome.runtime.onInstalled.addListener(setupMenu);
chrome.runtime.onStartup.addListener(setupMenu);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  const text = (info.selectionText || '').trim();
  if (!text) return;
  // Callback form so a missing content script (tab opened before the extension
  // loaded, or a restricted page) surfaces as lastError, not an uncaught reject.
  chrome.tabs.sendMessage(tab.id, { type: 'vibe-translate-selection', text }, () => {
    void chrome.runtime.lastError;
  });
});

// Toolbar icon → open settings. tabs.create is more portable than
// openOptionsPage, which throws "Could not create an options page" on Arc.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') }).catch(() => {});
});

// ─── Options page: backend health + live test ─────────────────────────────────
async function backendHealth() {
  const backend = await resolveBackend();
  if (backend === 'ollama') {
    const { ollamaEndpoint, ollamaModel } = await getSettings();
    const base = ollamaEndpoint.replace(/\/v1\/.*$/, '').replace(/\/+$/, '');
    try {
      const r = await fetch(base + '/api/version');
      if (r.status === 403) return { backend, ok: false, detail: 'Ollama CORS：設定 OLLAMA_ORIGINS=chrome-extension://* 後重啟' };
      if (!r.ok) return { backend, ok: false, detail: 'Ollama HTTP ' + r.status };
      const v = await r.json().catch(() => ({}));
      return { backend, ok: true, detail: '本機 Ollama ✓（' + ollamaModel + (v.version ? '，v' + v.version : '') + '）' };
    } catch (e) {
      return { backend, ok: false, detail: '連不到 Ollama（' + base + '，請先 ollama serve）' };
    }
  }
  if (typeof LanguageModel === 'undefined') {
    return { backend, ok: false, detail: '無內建 AI（Gemini Nano 僅支援 Google Chrome 138+）' };
  }
  let a;
  try {
    a = await withTimeout(LanguageModel.availability(), AVAIL_TIMEOUT_MS);
  } catch (e) {
    a = 'timeout';
  }
  if (a === 'available') return { backend, ok: true, detail: 'Gemini Nano ✓ 就緒' };
  if (a === 'downloadable' || a === 'downloading') return { backend, ok: true, detail: 'Gemini Nano：首次使用需下載模型' };
  return {
    backend,
    ok: false,
    detail: a === 'timeout' ? 'Gemini Nano 偵測逾時（此瀏覽器可能不支援，建議改用 Ollama）' : 'Gemini Nano 不可用',
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'vibe-status') {
    backendHealth().then(
      (r) => sendResponse(r),
      (e) => sendResponse({ ok: false, detail: String((e && e.message) || e) })
    );
    return true;
  }
  if (msg && msg.type === 'vibe-test') {
    (async () => {
      try {
        const full = await streamTranslate(
          msg.text || 'Hello, world. This is a connection test of TrustZone.',
          null,
          null
        );
        sendResponse({ ok: true, text: full });
      } catch (e) {
        sendResponse({ ok: false, message: String((e && e.message) || e) });
      }
    })();
    return true;
  }
});

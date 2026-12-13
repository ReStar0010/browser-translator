'use strict';
// Content script: detect a text selection, show the Zotero-style floating panel
// (in a Shadow DOM so the page's CSS can't reach it), and stream the translation
// from the service worker into it.

(() => {
  if (window.__vibeTranslateInjected) return;
  window.__vibeTranslateInjected = true;

  const HOST_ID = '__vibe_translate_host__';
  const MIN_LEN = 2;

  let host = null;
  let shadow = null;
  let panel = null; // { root, transEl, statusEl }
  let port = null;
  let reqId = 0;
  let lastText = '';
  let autoTranslate = true;
  let pendingTimer = null;

  // ── Settings (read once, keep live) ──
  chrome.storage.local.get(['autoTranslate'], (d) => {
    autoTranslate = d.autoTranslate !== false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.autoTranslate) {
      autoTranslate = changes.autoTranslate.newValue !== false;
    }
  });

  // ── Port to the service worker ──
  function getPort() {
    if (port) return port;
    port = chrome.runtime.connect({ name: 'vibe-translate' });
    port.onMessage.addListener((msg) => {
      if (!panel || msg.id !== reqId) return; // ignore stale / superseded responses
      clearTimeout(pendingTimer); // any response → not hung
      switch (msg.type) {
        case 'status':
          setStatus(msg.text);
          break;
        case 'cached':
        case 'delta':
        case 'done':
          setText(msg.text);
          setStatus('');
          break;
        case 'error':
          setError(msg.message);
          break;
      }
    });
    port.onDisconnect.addListener(() => {
      port = null;
    });
    return port;
  }

  function translate(text) {
    if (!text || text.length < MIN_LEN) return;
    ensurePanel();
    panel.root.style.display = 'flex';
    reqId++;
    setText('翻譯中…');
    setStatus('');
    const myId = reqId;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      if (myId === reqId && panel) setError('逾時：翻譯沒有回應（此瀏覽器可能不支援 Gemini Nano，請改用 Google Chrome）。');
    }, 40000);
    try {
      getPort().postMessage({ type: 'translate', id: reqId, text });
    } catch (e) {
      setError('無法連線到背景程式，請重新整理頁面後再試。');
    }
  }

  // ── Render helpers ──
  function setText(s) {
    if (!panel) return;
    panel.transEl.textContent = s;
    panel.transEl.style.color = '#F5F5F5';
  }
  function setStatus(s) {
    if (panel) panel.statusEl.textContent = s || '';
  }
  function setError(msg) {
    if (!panel) return;
    panel.transEl.textContent = '翻譯失敗：' + msg;
    panel.transEl.style.color = '#ff8a80';
    setStatus('');
  }

  // ── Selection → translate ──
  function onMouseUp(e) {
    if (host && e && host.contains(e.target)) return; // ignore interactions inside our panel
    setTimeout(() => {
      if (!autoTranslate) return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const text = String(sel.toString()).trim();
      if (text.length < MIN_LEN) return;
      if (!/[A-Za-zÀ-ɏ]/.test(text)) return; // need some latin letters (skip pure CJK/punct)
      if (text === lastText && panel && panel.root.style.display !== 'none') return;
      lastText = text;
      translate(text);
    }, 10);
  }
  document.addEventListener('mouseup', onMouseUp, true);

  // ── Context-menu manual trigger (works even when auto-translate is off) ──
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'vibe-translate-selection') {
      const text = String(msg.text || '').trim();
      lastText = text;
      translate(text);
    }
  });

  // ── Panel (Shadow DOM, ported from the Zotero version's ensurePanel) ──
  function ensurePanel() {
    if (panel) return panel;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = PANEL_HTML;
    (document.body || document.documentElement).appendChild(host);

    const q = (s) => shadow.querySelector(s);
    const root = q('.vibe-root');
    panel = { root, transEl: q('.vibe-trans'), statusEl: q('.vibe-status') };

    q('.vibe-close').addEventListener('click', () => {
      root.style.display = 'none';
    });
    const copyBtn = q('.vibe-copy');
    let copying = false;
    let copyResetTimer;
    copyBtn.addEventListener('click', async () => {
      if (copying) return;
      clearTimeout(copyResetTimer);
      copying = true;
      copyBtn.textContent = '複製中…';
      try {
        await navigator.clipboard.writeText(panel.transEl.textContent || '');
        copyBtn.textContent = '已複製';
        copyResetTimer = setTimeout(() => {
          copyBtn.textContent = '複製';
        }, 1200);
      } catch (e) {
        copyBtn.textContent = '複製失敗，點此重試';
      } finally {
        copying = false;
      }
    });

    makeDraggable(q('.vibe-header'), q('.vibe-tools'));
    return panel;
  }

  // Drag the panel by its header; clamp to the viewport. `host` is the positioned
  // element, so we move that (the panel fills it).
  function makeDraggable(handle, tools) {
    let dragging = false,
      sx = 0,
      sy = 0,
      bl = 0,
      bt = 0;
    const onMove = (e) => {
      if (!dragging) return;
      const vw = window.innerWidth,
        vh = window.innerHeight;
      const rw = host.offsetWidth,
        rh = host.offsetHeight;
      const nx = Math.max(0, Math.min(bl + (e.clientX - sx), vw - rw));
      const ny = Math.max(0, Math.min(bt + (e.clientY - sy), vh - rh));
      host.style.left = nx + 'px';
      host.style.top = ny + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      if (e.preventDefault) e.preventDefault();
    };
    const onUp = () => {
      dragging = false;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
    };
    handle.addEventListener('pointerdown', (e) => {
      if (tools.contains(e.target)) return; // don't start a drag from the buttons
      const r = host.getBoundingClientRect();
      bl = r.left;
      bt = r.top;
      sx = e.clientX;
      sy = e.clientY;
      host.style.left = bl + 'px';
      host.style.top = bt + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      dragging = true;
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
      if (e.preventDefault) e.preventDefault();
    });
  }

  const PANEL_HTML = `
<style>
  :host { all: initial; }
  .vibe-root {
    width: 380px; max-width: 90vw; max-height: 62vh;
    display: flex; flex-direction: column;
    background: rgba(30,31,34,0.97); color: #ECECEC;
    border: 1px solid rgba(255,255,255,0.09); border-radius: 12px;
    box-shadow: 0 14px 36px rgba(0,0,0,0.42);
    font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, 'PingFang TC', 'Microsoft JhengHei', sans-serif;
    overflow: hidden;
  }
  .vibe-header {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.07);
    cursor: move; user-select: none; touch-action: none;
  }
  .vibe-title { font-size: 11px; letter-spacing: 0.08em; opacity: 0.5; }
  .vibe-tools { display: flex; gap: 12px; align-items: center; }
  .vibe-copy { cursor: pointer; opacity: 0.55; font-size: 11px; }
  .vibe-close { cursor: pointer; opacity: 0.45; font-size: 12px; }
  .vibe-scroll { padding: 12px 14px; overflow: auto; flex: 1 1 auto; }
  .vibe-trans {
    font-size: 15px; line-height: 1.85; color: #F5F5F5;
    white-space: pre-wrap; word-break: break-word;
  }
  .vibe-status { font-size: 11px; opacity: 0.5; margin-top: 8px; min-height: 1em; }
</style>
<div class="vibe-root">
  <div class="vibe-header">
    <span class="vibe-title">氛圍翻譯</span>
    <span class="vibe-tools">
      <span class="vibe-copy" title="複製譯文">複製</span>
      <span class="vibe-close" title="關閉（下次選字會再開）">✕</span>
    </span>
  </div>
  <div class="vibe-scroll">
    <div class="vibe-trans"></div>
    <div class="vibe-status"></div>
  </div>
</div>`;
})();

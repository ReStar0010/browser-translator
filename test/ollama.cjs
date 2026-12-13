/* Verify the Ollama backend (the path Arc/Edge/Brave use) end-to-end in Chromium.
 * Stands up a fake OpenAI-compatible streaming server, points the extension at
 * it, and asserts the panel streams the server's tokens. Run: node test/ollama.cjs
 */
'use strict';
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const os = require('os');
const fs = require('fs');
const { chromium } = require('./_pw.cjs');

const EXT = path.resolve(__dirname, '..');
const PARA = 'The TrustZone architecture enables a trusted execution environment for secure code.';
// Multiple paragraphs and a distinct ending expose partial copies and lost line breaks.
const TOKENS = [
  'TrustZone 架構將系統分成安全世界與一般世界，讓敏感程式和資料在隔離的環境中執行。\n\n',
  '一般世界的程式透過受控介面提出請求，由安全世界驗證後再處理。此架構可保護金鑰、身分驗證資料與開機流程。\n\n',
  '兩個世界仍需明確管理共享記憶體，並檢查每一筆跨界請求的來源與參數。譯文結尾：隔離邊界必須保持完整。',
];
const EXPECTED = TOKENS.join('');
let exit = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { exit = 1; console.log('  ✗ ' + m); };

// Fake Ollama: GET /api/version → JSON; POST /v1/chat/completions → SSE tokens.
function serveOllama() {
  const srv = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/api/version')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: 'fake-0.1' }));
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      let i = 0;
      const iv = setInterval(() => {
        if (i < TOKENS.length) {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: TOKENS[i++] } }] }) + '\n\n');
        } else {
          res.write('data: [DONE]\n\n');
          clearInterval(iv);
          res.end();
        }
      }, 25);
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

function servePage() {
  const html = `<!DOCTYPE html><meta charset="utf-8"><body style="font:16px system-ui;margin:60px">
<p id="para">${PARA}</p></body>`;
  const srv = http.createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

async function settle(page, expected) {
  await page.waitForFunction(
    (exp) => {
      const h = document.getElementById('__vibe_translate_host__');
      const t = h && h.shadowRoot && h.shadowRoot.querySelector('.vibe-trans');
      if (!t) return false;
      const x = t.textContent || '';
      return x === exp || x.startsWith('翻譯失敗');
    },
    expected,
    { timeout: 12000, polling: 50 }
  );
  return page.evaluate(() => {
    const h = document.getElementById('__vibe_translate_host__');
    return h.shadowRoot.querySelector('.vibe-trans').textContent;
  });
}

const readCache = (sw) => sw.evaluate(async () => (await chrome.storage.local.get('vibeCache')).vibeCache || {});
async function waitCache(sw, pred, ms = 3000) {
  const t0 = Date.now();
  let c = await readCache(sw);
  while (Date.now() - t0 < ms && !pred(c)) {
    await new Promise((r) => setTimeout(r, 150));
    c = await readCache(sw);
  }
  return c;
}

(async () => {
  const ollama = await serveOllama();
  const pageSrv = await servePage();
  const ollamaUrl = `http://127.0.0.1:${ollama.address().port}/v1/chat/completions`;
  const pageUrl = `http://127.0.0.1:${pageSrv.address().port}/`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-ollama-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--no-default-browser-check'],
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });

    const extId = new URL(sw.url()).host;
    await sw.evaluate(
      (ep) => chrome.storage.local.set({ backend: 'ollama', ollamaEndpoint: ep, autoTranslate: true }).then(() => chrome.storage.local.remove('__vibeMock')),
      ollamaUrl
    );
    ok('extension pointed at fake Ollama, backend=ollama');

    const page = ctx.pages()[0] || (await ctx.newPage());
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(pageUrl).origin });
    await page.goto(pageUrl, { waitUntil: 'load' });
    await page.waitForTimeout(600);

    await page.evaluate(() => {
      const p = document.getElementById('para');
      const r = document.createRange();
      r.selectNodeContents(p);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const got = await settle(page, EXPECTED);
    if (got === EXPECTED) ok('panel streamed Ollama tokens: "' + got + '"');
    else bad('panel text: ' + JSON.stringify(got));

    // Seed the real clipboard so a skipped write cannot pass with stale text.
    await page.bringToFront();
    await page.evaluate(() => navigator.clipboard.writeText('Clipboard before copying'));
    const copy = page.getByTitle('複製譯文', { exact: true });
    await copy.click();
    await page.getByText('已複製', { exact: true }).waitFor({ timeout: 3000 });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.strictEqual(copied, EXPECTED, 'Chromium clipboard must contain the full translation');
    ok('Chromium clipboard contains the full Ollama translation');

    const cache = await waitCache(sw, (c) => Object.values(c).some((e) => e.s === PARA && e.t === EXPECTED));
    if (Object.values(cache).some((e) => e.s === PARA && e.t === EXPECTED)) ok('Ollama translation cached');
    else bad('not cached: ' + JSON.stringify(cache));

    // Options badge reflects Ollama health (what the user actually sees).
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/src/options/options.html`, { waitUntil: 'load' });
    await opt
      .waitForFunction(
        () => {
          const b = document.getElementById('badge');
          return b && b.textContent && b.textContent !== '偵測中…';
        },
        { timeout: 8000 }
      )
      .catch(() => {});
    const badge = await opt.evaluate(() => (document.getElementById('badge') || {}).textContent || '');
    if (/Ollama\s*✓/.test(badge)) ok('options badge: ' + badge);
    else bad('badge unexpected: ' + JSON.stringify(badge));
  } catch (e) {
    bad('exception: ' + String((e && e.message) || e));
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    ollama.close();
    pageSrv.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(exit ? '\nOLLAMA TEST: FAILED' : '\nOLLAMA TEST: PASSED');
  process.exit(exit);
})();

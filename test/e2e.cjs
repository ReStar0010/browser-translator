/* End-to-end verification of the extension in Chromium.
 *
 * Gemini Nano can't run here, so the SW's `__vibeMock` seam provides a
 * deterministic fake stream. This exercises the full real pipeline:
 * content-script selection → Port → service worker → streaming deltas →
 * Shadow-DOM panel → chrome.storage cache. Run: node test/e2e.cjs
 */
'use strict';
const path = require('path');
const http = require('http');
const os = require('os');
const fs = require('fs');

const { chromium } = require('./_pw.cjs');

const EXT = path.resolve(__dirname, '..');
const OUT = path.resolve(__dirname);
const PARA = 'The TrustZone architecture enables a trusted execution environment for secure code.';
const SUB = 'trusted execution environment';

// Must match the SW's __vibeMock seam exactly.
const FAKE = (s) => '【測試】' + s.slice(0, 40) + ' → 這是模擬翻譯結果。';
const FULL_FAKE = FAKE(PARA);
const SUB_FAKE = FAKE(SUB);

const pass = [];
const fail = [];
const ok = (m) => { pass.push(m); console.log('  ✓ ' + m); };
const bad = (m) => { fail.push(m); console.log('  ✗ ' + m); };

function serve() {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head>
<body style="font-family:system-ui;max-width:680px;margin:60px auto;line-height:1.7">
<h1>Vibe Translate — E2E fixture</h1>
<p id="para">${PARA}</p>
</body></html>`;
  const srv = http.createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

// Runs in the page: set a selection over the given text and fire mouseup.
function selectAndUp(arg) {
  const p = document.getElementById('para');
  const tn = p.firstChild;
  const r = document.createRange();
  if (arg.sub) {
    const i = tn.textContent.indexOf(arg.sub);
    r.setStart(tn, i);
    r.setEnd(tn, i + arg.sub.length);
  } else {
    r.selectNodeContents(p);
  }
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

function readPanel() {
  const h = document.getElementById('__vibe_translate_host__');
  if (!h || !h.shadowRoot) return null;
  const t = h.shadowRoot.querySelector('.vibe-trans');
  return t ? t.textContent : null;
}

// Wait until the panel settles on exactly `expected` (or surfaces an error).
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
    { timeout: 9000, polling: 50 }
  );
  return page.evaluate(readPanel);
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
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-e2e-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--no-default-browser-check'],
    });

    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = new URL(sw.url()).host;
    ok('service worker registered (extId ' + extId + ')');

    await sw.evaluate(() => chrome.storage.local.set({ __vibeMock: true, autoTranslate: true }));
    ok('mock seam enabled via chrome.storage');

    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(600); // let the content script inject (document_idle)

    // ── 1) Full selection → streaming panel settles on the complete translation ──
    await page.evaluate(selectAndUp, { sub: null });
    const full = await settle(page, FULL_FAKE);
    if (full === FULL_FAKE) ok('full selection streamed to completion: "' + full + '"');
    else bad('full-selection text: ' + JSON.stringify(full));
    await page.screenshot({ path: path.join(OUT, 'screenshot-panel.png') });
    ok('saved screenshot-panel.png');

    // ── 2) Cache persisted the full entry (after the debounced flush) ──
    const c1 = await waitCache(sw, (c) => Object.values(c).some((e) => e.s === PARA));
    if (Object.values(c1).some((e) => e.s === PARA && e.t === FULL_FAKE)) ok('full translation persisted to cache');
    else bad('full entry missing from cache: ' + JSON.stringify(c1));

    // ── 3) Sub-span: superset preview (parent), then refines to the sub's own result ──
    await page.evaluate(selectAndUp, { sub: SUB });
    const sub = await settle(page, SUB_FAKE);
    if (sub === SUB_FAKE) ok('sub-span refined to its own translation: "' + sub + '"');
    else bad('sub-span text: ' + JSON.stringify(sub));

    const c2 = await waitCache(sw, (c) => Object.keys(c).length >= 2);
    if (Object.keys(c2).length >= 2) ok('cache holds >=2 entries (' + Object.keys(c2).length + ')');
    else bad('expected >=2 cache entries, got ' + Object.keys(c2).length);

    // ── 4) Re-select full → exact cache hit, fast ──
    const t0 = Date.now();
    await page.evaluate(selectAndUp, { sub: null });
    const again = await settle(page, FULL_FAKE);
    const dt = Date.now() - t0;
    if (again === FULL_FAKE) ok('re-select full → identical text (exact cache hit, ' + dt + 'ms)');
    else bad('re-select mismatch: ' + JSON.stringify(again));

    // ── 5) Options page renders ──
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/src/options/options.html`, { waitUntil: 'load' });
    await opt.waitForTimeout(400);
    const heading = await opt.evaluate(() => (document.querySelector('h1') || {}).textContent || '');
    if (heading.includes('氛圍翻譯')) ok('options page renders ("' + heading.trim() + '")');
    else bad('options heading: ' + JSON.stringify(heading));
    await opt.screenshot({ path: path.join(OUT, 'screenshot-options.png') });
    ok('saved screenshot-options.png');
  } catch (e) {
    bad('exception: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    srv.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }

  console.log('\n' + '='.repeat(56));
  console.log(`E2E: ${pass.length} passed, ${fail.length} failed`);
  console.log('='.repeat(56));
  process.exit(fail.length ? 1 : 0);
})();

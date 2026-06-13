/* Reproduce the Arc failure mode in Chromium: a LanguageModel that exposes the
 * interface but whose create() never resolves (no model to fetch). Verifies the
 * SW watchdog turns the hang into a clear panel error instead of a stuck
 * "翻譯中…". Run: node test/hang.cjs
 */
'use strict';
const path = require('path');
const http = require('http');
const os = require('os');
const fs = require('fs');
const { chromium } = require('./_pw.cjs');

const EXT = path.resolve(__dirname, '..');
const PARA = 'The TrustZone architecture enables a trusted execution environment for secure code.';
let exit = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { exit = 1; console.log('  ✗ ' + m); };

function serve() {
  const html = `<!DOCTYPE html><meta charset="utf-8"><body style="font:16px system-ui;margin:60px">
<p id="para">${PARA}</p></body>`;
  const srv = http.createServer((_, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

(async () => {
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-hang-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--no-default-browser-check'],
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });

    // Arc-like: API present, availability resolves, but create() never settles.
    await sw.evaluate(() => {
      globalThis.LanguageModel = {
        availability: async () => 'downloadable',
        create: () => new Promise(() => {}), // never resolves, never reports progress
      };
      return chrome.storage.local.set({ autoTranslate: true }).then(() => chrome.storage.local.remove('__vibeMock'));
    });
    ok('injected hanging LanguageModel (mock seam off)');

    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(url, { waitUntil: 'load' });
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
    ok('selection fired; panel should show 翻譯中…, then time out (~15s)');

    const t0 = Date.now();
    await page.waitForFunction(
      () => {
        const h = document.getElementById('__vibe_translate_host__');
        const t = h && h.shadowRoot && h.shadowRoot.querySelector('.vibe-trans');
        return t && /翻譯失敗/.test(t.textContent || '');
      },
      { timeout: 22000, polling: 200 }
    );
    const dt = Date.now() - t0;
    const msg = await page.evaluate(() => {
      const h = document.getElementById('__vibe_translate_host__');
      return h.shadowRoot.querySelector('.vibe-trans').textContent;
    });
    if (/停滯|逾時/.test(msg)) ok(`panel surfaced a timeout error in ${(dt / 1000).toFixed(1)}s: "${msg}"`);
    else bad('panel error not the watchdog message: ' + JSON.stringify(msg));
  } catch (e) {
    bad('exception (panel likely stuck): ' + String((e && e.message) || e).split('\n')[0]);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    srv.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(exit ? '\nHANG TEST: FAILED' : '\nHANG TEST: PASSED (no infinite hang)');
  process.exit(exit);
})();

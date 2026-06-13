'use strict';
// Resolve Playwright from (1) a PLAYWRIGHT_PKG override, (2) a local install
// (`npm install`), or (3) a sibling `playwright-cli` checkout. Lets the suites
// run both in a fresh clone and against an existing Playwright build.
const path = require('path');
const candidates = [
  process.env.PLAYWRIGHT_PKG,
  'playwright',
  path.resolve(__dirname, '../../playwright-cli/node_modules/playwright'),
].filter(Boolean);

let pw = null;
for (const c of candidates) {
  try {
    pw = require(c);
    break;
  } catch (e) {
    /* try next */
  }
}
if (!pw) {
  throw new Error('Playwright not found. Run `npm install`, or set PLAYWRIGHT_PKG to a Playwright install.');
}
module.exports = pw;

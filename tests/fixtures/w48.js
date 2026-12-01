// The 24 Nov 2026 weekly edition (method v0.1), exactly as published in e/2026-11-24/data.js. Tests of the index
// arithmetic and the headline gates are pinned to it, so a new weekly edition (build/weekly_edition.js) never changes
// what they check.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

module.exports = function w48() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', '..', 'e', '2026-11-24', 'data.js'), 'utf8'), ctx, { timeout: 1000 });
  return ctx.window.ACSI_DATA;
};

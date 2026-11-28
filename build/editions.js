// Writes e/editions.json: for every published weekly edition (e/<date>/data.js), the held inputs the live
// calculator needs to score the days that edition was current. The homepage passes these to headline.js, so a past
// day is priced with the loans and GPU rents of its own edition, never a later one.
//
// Run after publishing an edition (after e/<date>/data.js exists):  node build/editions.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { computeIndex } = require('../api/_acsi');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'e');

function editionData(date) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(DIR, date, 'data.js'), 'utf8'), ctx, { timeout: 1000 });
  return ctx.window.ACSI_DATA;
}

function build() {
  const dates = fs.readdirSync(DIR)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(path.join(DIR, d, 'data.js')))
    .sort();
  const editions = dates.map((date) => {
    const I = computeIndex(editionData(date));
    if (I.asOf !== date) throw new Error(`e/${date}/data.js is the ${I.asOf} edition`);
    return {
      asOf: I.asOf, method: I.method, A: I.A, G: I.G, dead: I.dead, loanDate: I.loanDate,
      fin: I.fin.map((r) => ({ id: r.id, score: r.score, open: r.open })),
      inputs: I.inputs.map((r) => ({ id: r.id, side: r.side, raw: r.raw, calm: r.calm, distress: r.distress,
        window_days: r.window_days, obs_date: r.obs_date })),
    };
  });
  return { generated_by: 'build/editions.js', editions };
}

if (require.main === module) {
  const out = build();
  fs.writeFileSync(path.join(DIR, 'editions.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(`e/editions.json: ${out.editions.length} edition(s), ${out.editions.map((e) => e.asOf).join(', ')}`);
}

module.exports = { build };

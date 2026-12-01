// Writes e/editions.json: for every published weekly edition (e/<date>/data.js), the held inputs the live
// calculator needs to score the days that edition was current. The homepage passes these to headline.js, so a past
// day is priced with the loans and GPU rents of its own edition, never a later one.
//
// Run after publishing an edition (after e/<date>/data.js exists):  node build/editions.js
// build/weekly_edition.js runs it after each automatic edition.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { computeIndex } = require('../api/_acsi');

const ROOT = path.join(__dirname, '..');

function editionData(dir, date) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(dir, date, 'data.js'), 'utf8'), ctx, { timeout: 1000 });
  return ctx.window.ACSI_DATA;
}

function build(root = ROOT) {
  const dir = path.join(root, 'e');
  const dates = fs.readdirSync(dir)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(path.join(dir, d, 'data.js')))
    .sort();
  const editions = dates.map((date) => {
    const I = computeIndex(editionData(dir, date));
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

function write(root = ROOT) {
  const out = build(root);
  fs.writeFileSync(path.join(root, 'e', 'editions.json'), JSON.stringify(out, null, 1) + '\n');
  return out;
}

if (require.main === module) {
  const out = write();
  console.log(`e/editions.json: ${out.editions.length} edition(s), ${out.editions.map((e) => e.asOf).join(', ')}`);
}

module.exports = { build, write };

// The automatic weekly edition (build/weekly_edition.js): method v0.2 frozen at a Friday close, fail-closed, never
// rewriting a published edition. Runs against a scratch copy of the site so the real files are untouched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const api = require('../api/_acsi');
const W48 = require('./fixtures/w48');
const { publish, lastFriday, Unpublishable } = require('../build/weekly_edition');

const REPO = path.join(__dirname, '..');
const weekdays = (from, to) => {
  const out = [];
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
};
const cds = (over = {}) => ({
  decoder_version: 'dtcc-attested-v3',
  source_quality: { status: 'complete', calculation_eligible: true, reasons: [], available_dates: weekdays('2026-11-20', '2026-12-04'), missing_dates: [] },
  intraday: [],
  entities: [
    { id: 'ORCL', series: [{ date: '2026-11-24', bp: 365, trades: 23 }, { date: '2026-11-25', bp: 373, trades: 11 },
      { date: '2026-11-30', bp: 361, trades: 9 }, { date: '2026-12-04', bp: 352, trades: 7 }] },
    { id: 'CRWV', series: [{ date: '2026-11-23', bp: 1139, trades: 4 }, { date: '2026-11-24', bp: 1373, trades: 1 },
      { date: '2026-12-03', bp: 1290, trades: 2 }] },
  ],
  ...over,
});

// A scratch site in the state right after the 24 Nov edition, whatever editions the real site has published since.
const csv = (rows) => {
  const keys = Object.keys(rows[0]), q = (v) => (/[",\r\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  return [keys.join(','), ...rows.map((r) => keys.map((k) => q(r[k] ?? '')).join(','))].join('\r\n') + '\r\n';
};
function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acsi-edition-'));
  for (const f of ['index.html', 'headline.js', 'gpu-monitor.js', 'gpu-monitor.css']) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  fs.cpSync(path.join(REPO, 'build'), path.join(root, 'build'), { recursive: true });
  fs.cpSync(path.join(REPO, 'e', '2026-11-24'), path.join(root, 'e', '2026-11-24'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'e', '2026-11-24', 'data.js'), path.join(root, 'data.js'));
  const D = W48(), inputs = path.join(root, 'build', 'inputs.json');
  fs.writeFileSync(inputs, JSON.stringify({ ...JSON.parse(fs.readFileSync(inputs, 'utf8')), rows: D.inputs }, null, 1));
  fs.writeFileSync(path.join(root, 'build', 'edition.csv'), csv(D.edition));
  fs.writeFileSync(path.join(root, 'build', 'loan_prints.csv'), csv(D.loan_prints));
  require('../build/editions').write(root);
  return root;
}
const readData = (file) => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx); return JSON.parse(JSON.stringify(ctx.window.ACSI_DATA)); };

// 4 Dec close: CoreWeave 1,290 bp (3 Dec), Oracle 352 bp (4 Dec), loans 90c, H100 $3.10, B200 +29.5%.
const F1 = (1290 - 500) / 5, F2 = ((352 - 100) / 900) * 100, F3 = ((98 - 90) / 18) * 100, A = ((3.56 - 3.1) / 1.5) * 100 / 2;
const G = (F1 + F2 + F3) / 3 - A;

test('v0.1 editions stop scores at 100; v0.2 editions do not', () => {
  const D = W48();
  assert.equal(api.computeIndex(D).fin.find((r) => r.id === 'F1').score, 100);
  D.edition[0].method = 'v0.2';
  assert.ok(Math.abs(api.computeIndex(D).fin.find((r) => r.id === 'F1').score - 138.16) < 1e-9);
});

test('the edition is the v0.2 headline frozen at the Friday close', async () => {
  const root = scratch();
  const dry = await publish({ root, date: '2026-12-04', cds: cds(), dryRun: true });
  assert.equal(dry.status, 'dry-run');
  assert.ok(Math.abs(dry.gap - G) < 1e-9, `gap ${dry.gap} vs ${G}`);
  assert.deepEqual(dry.cds.CRWV, { date: '2026-12-03', bp: 1290, trades: 2 });
  assert.deepEqual(dry.cds.ORCL, { date: '2026-12-04', bp: 352, trades: 7 });
  // CoreWeave's latest session (3 Dec) had 2 trades and its last 3-trade session (23 Nov) is 11 days old: the gap is
  // published, the proposed v0.3 spread is withheld for this edition.
  assert.equal(dry.spread, null);
  assert.ok(!fs.existsSync(path.join(root, 'e', '2026-12-04')));

  const out = await publish({ root, date: '2026-12-04', cds: cds() });
  assert.equal(out.status, 'published');
  const D = readData(path.join(root, 'data.js'));
  assert.deepEqual(D.edition[0], { as_of: '2026-12-04', method: 'v0.2', label: 'Weekly edition', dead_band: '15', treasury_note: '' });
  const f1 = D.inputs.find((r) => r.id === 'F1');
  assert.equal(f1.instrument, 'CoreWeave 5-year credit default swap');
  assert.equal(f1.raw, 1290); assert.equal(f1.obs_date, '2026-12-03'); assert.equal(f1.window_days, 10); assert.equal(f1.grade, 'A');
  assert.equal(f1.price, undefined);
  assert.equal(f1.spread_level, null);
  assert.equal(D.inputs.find((r) => r.id === 'F2').spread_level, null);
  assert.equal(api.computeIndex(D).S, null);
  assert.equal(D.borrowers.find((b) => b.id === 'crwv32').in_index, '');
  assert.ok(Math.abs(api.computeIndex(D).G - G) < 1e-9);

  for (const f of ['data.js', 'index.html', 'headline.js', 'gpu-monitor.js', 'gpu-monitor.css']) assert.ok(fs.existsSync(path.join(root, 'e', '2026-12-04', f)), f);
  const page = fs.readFileSync(path.join(root, 'e', '2026-12-04', 'index.html'), 'utf8');
  assert.ok(page.includes('<link rel="canonical" href="https://aistress.si/e/2026-12-04/">'));
  assert.equal(fs.readFileSync(path.join(root, 'e', '2026-12-04', 'data.js'), 'utf8'), fs.readFileSync(path.join(root, 'data.js'), 'utf8'));
  // The original edition is untouched; the register lists both.
  assert.equal(fs.readFileSync(path.join(root, 'e', '2026-11-24', 'data.js'), 'utf8'), fs.readFileSync(path.join(REPO, 'e', '2026-11-24', 'data.js'), 'utf8'));
  const reg = JSON.parse(fs.readFileSync(path.join(root, 'e', 'editions.json'), 'utf8'));
  assert.deepEqual(reg.editions.map((e) => [e.asOf, e.method]), [['2026-11-24', 'v0.1'], ['2026-12-04', 'v0.2']]);

  // A published edition is never rewritten.
  const before = fs.readFileSync(path.join(root, 'data.js'), 'utf8');
  assert.deepEqual(await publish({ root, date: '2026-12-04', cds: cds({ entities: [] }) }), { status: 'exists', date: '2026-12-04' });
  assert.equal(fs.readFileSync(path.join(root, 'data.js'), 'utf8'), before);
});

test('it fails closed and writes nothing', async () => {
  const root = scratch();
  const before = fs.readFileSync(path.join(root, 'build', 'inputs.json'), 'utf8');
  const refuse = async (date, c, match) => {
    await assert.rejects(publish({ root, date, cds: c }), (e) => e instanceof Unpublishable && match.test(e.message));
  };
  // Friday's end-of-day file not out, or only provisional intraday slices.
  const sq = cds().source_quality;
  await refuse('2026-12-04', cds({ source_quality: { ...sq, available_dates: weekdays('2026-11-20', '2026-12-03') } }), /end-of-day file/);
  await refuse('2026-12-04', cds({ intraday: [{ date: '2026-12-04', files: 3 }] }), /end-of-day file/);
  // A source problem that can reach the inputs.
  await refuse('2026-12-04', cds({ source_quality: { ...sq, status: 'invalid', calculation_eligible: false, reasons: ['invalid_source_file'] } }), /source_incomplete/);
  // CoreWeave's last trade more than 10 days before the close.
  const stale = cds(); stale.entities[1].series = stale.entities[1].series.slice(0, 2);
  stale.source_quality.available_dates = weekdays('2026-11-20', '2026-12-11');
  await refuse('2026-12-11', stale, /stale_cds|held_inputs_expired/);
  // Hand-entered GPU rents of 24 Nov are outside their 14-day window by the 11 Dec close.
  const later = cds(); later.source_quality.available_dates = weekdays('2026-11-20', '2026-12-11');
  later.entities[1].series.push({ date: '2026-12-10', bp: 1300, trades: 3 });
  await refuse('2026-12-11', later, /held_inputs_expired/);
  await assert.rejects(publish({ root, date: '2026-12-03', cds: cds() }), /not a Friday/);
  assert.equal(fs.readFileSync(path.join(root, 'build', 'inputs.json'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(root, 'e', '2026-12-04')) && !fs.existsSync(path.join(root, 'e', '2026-12-11')));
});

test('the default close is the most recent Friday before today', () => {
  assert.equal(lastFriday(new Date('2026-12-05T14:17:00Z')), '2026-12-04');
  assert.equal(lastFriday(new Date('2026-12-07T14:17:00Z')), '2026-12-04');
  assert.equal(lastFriday(new Date('2026-12-04T23:00:00Z')), '2026-11-27');
});

test('the curated inputs file keeps its format when rewritten', () => {
  const text = fs.readFileSync(path.join(REPO, 'build', 'inputs.json'), 'utf8');
  assert.equal(JSON.stringify(JSON.parse(text), null, 1), text);
});

test('an edition records the sessions that set the proposed spread, at least three trades each', async () => {
  const root = scratch();
  const data = cds();
  data.entities[1].series[2] = { date: '2026-12-03', bp: 1290, trades: 3 };
  const out = await publish({ root, date: '2026-12-04', cds: data });
  assert.equal(out.status, 'published');
  assert.deepEqual(out.spread, { bp: (1290 + 352) / 2, CRWV: { date: '2026-12-03', bp: 1290, trades: 3 }, ORCL: { date: '2026-12-04', bp: 352, trades: 7 } });
  const D = readData(path.join(root, 'data.js'));
  assert.deepEqual(D.inputs.find((r) => r.id === 'F1').spread_level, { bp: 1290, date: '2026-12-03', trades: 3 });
  assert.deepEqual(D.inputs.find((r) => r.id === 'F2').spread_level, { bp: 352, date: '2026-12-04', trades: 7 });
  assert.equal(api.computeIndex(D).S, (1290 + 352) / 2);
  assert.equal(readData(path.join(root, 'e', '2026-12-04', 'data.js')).inputs[0].spread_level.bp, 1290);
});

test('a Friday with no trades for either name cannot carry an 11-day-old session into the spread', async () => {
  const root = scratch();
  const data = cds();
  data.entities[0].series = data.entities[0].series.filter((p) => p.date !== '2026-12-04');  // Oracle's last session: 30 Nov
  const out = await publish({ root, date: '2026-12-04', cds: data });
  assert.equal(out.status, 'published');
  assert.equal(out.spread, null);
  const D = readData(path.join(root, 'data.js'));
  assert.equal(D.inputs.find((r) => r.id === 'F1').spread_level, null);
  assert.equal(api.computeIndex(D).S, null);
});

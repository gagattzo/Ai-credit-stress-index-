// Publishes the weekly edition automatically: method v0.2, for every edition after the 24 Nov 2026 one.
//
// An edition is the v0.2 headline frozen at a Friday close. F1 (CoreWeave) and F2 (Oracle) are five-year CDS levels from
// DTCC's public tape: the latest completed session on or before the Friday, at most 10 days old, exactly as the live
// headline reads them. F3 (data-center loans) and A1/A2 (GPU rents) are the curated, dated inputs in build/, used only
// within their windows. No score has a ceiling; the floor is zero.
//
// It fails closed. Nothing is written, and the exit code is 1, when DTCC has not yet published the Friday's end-of-day
// file, a source check that can reach the inputs fails, a CDS level is more than 10 days old, a hand-entered input is
// outside its window, or the edition arithmetic disagrees with the headline calculation. A published edition is never
// overwritten: if e/<date>/ exists, the script exits 0 and changes nothing.
//
//   node build/weekly_edition.js                      # the most recent Friday before today (UTC)
//   node build/weekly_edition.js --date 2026-12-04    # a given Friday close
//   node build/weekly_edition.js --cds cds.json --dry-run
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { computeIndex } = require('../api/_acsi');
const { liveIndex, availability, CDS_CARRY_DAYS } = require('../headline');
const editions = require('./editions');

const REPO = path.join(__dirname, '..');
const METHOD = 'v0.2';
const LABEL = 'Weekly edition';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SITE = 'https://aistress.si';

class Unpublishable extends Error {
  constructor(reasons) { super('Edition not published: ' + reasons.join(' | ')); this.reasons = reasons; }
}

// The most recent Friday strictly before `now` (UTC): a Friday's own session is not complete on the Friday.
function lastFriday(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function readData(file) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx, { timeout: 1000 });
  return ctx.window.ACSI_DATA;
}

async function fetchCds() {
  const handler = require('../api/cds');
  let body = null;
  const res = { setHeader() {}, status() { return this; }, send(b) { body = typeof b === 'string' ? JSON.parse(b) : b; } };
  await handler({}, res);
  if (!body) throw new Error('The CDS source returned nothing.');
  return body;
}

const fmtDay = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };

const SPEC = {
  F1: { name: 'Neocloud credit (CoreWeave)', instrument: 'CoreWeave 5-year credit default swap',
    note: "Median of the day's eligible on-the-run 5-year trades, latest completed session on or before the edition date and at most 10 days old. An unsigned upfront takes its side of the coupon from CoreWeave's latest dated public CDS mark. Replaces the v0.1 cash-bond spread." },
  F2: { name: 'Levered hyperscaler', instrument: 'Oracle 5-year credit default swap',
    note: "Median of the day's eligible on-the-run 5-year trades, latest completed session on or before the edition date and at most 10 days old." },
};

// spread: the session that sets this name in the proposed v0.3 spread (at least MIN_SPREAD_TRADES eligible trades, within
// the carry window), or null when none qualifies and the spread is withheld for this edition. The gap input is p.
function cdsInput(prev, p, decoder, spread) {
  const s = SPEC[prev.id], trades = Number(p.trades) || 0;
  return {
    id: prev.id, side: 'financing', order: prev.order, name: s.name, instrument: s.instrument,
    raw: p.bp, unit: 'bp',
    shown: Math.round(p.bp).toLocaleString('en-US') + ' bp (' + trades + (trades === 1 ? ' trade, ' : ' trades, ') + fmtDay(p.date) + ')',
    obs_date: p.date, calm: prev.calm, distress: prev.distress, fresh_days: 7, window_days: CDS_CARRY_DAYS, grade: 'A',
    source: 'DTCC public trade data, SEC dissemination (' + fmtDay(p.date) + ')',
    url: 'https://pddata.dtcc.com/ppd/secdashboard',
    note: s.note + ' Decoder ' + decoder + '.',
    spread_level: spread ? { bp: spread.bp, date: spread.date, trades: Number(spread.trades) } : null,
  };
}

function readEditionCsv(file) {
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const [head, row] = text.trim().split(/\r?\n/);
  if (/"/.test(head + row)) throw new Error('build/edition.csv has quoted fields; edit it by hand.');
  const keys = head.split(','), vals = row.split(',');
  return { keys, eol, rec: Object.fromEntries(keys.map((k, i) => [k, vals[i] ?? ''])) };
}

// Relative files the page loads (data.js is written separately).
function pageAssets(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:src|href)="([^"#?]+)"/g)) {
    const u = m[1];
    if (/^(?:[a-z]+:|\/)/i.test(u) || u === 'data.js') continue;
    out.add(u);
  }
  return [...out];
}

function freezePage(html, date) {
  const url = SITE + '/e/' + date + '/';
  const swaps = [['<meta property="og:url" content="' + SITE + '/">', '<meta property="og:url" content="' + url + '">'],
    ['<link rel="canonical" href="' + SITE + '/">', '<link rel="canonical" href="' + url + '">']];
  for (const [a, b] of swaps) {
    if (!html.includes(a)) throw new Error('index.html no longer contains ' + a);
    html = html.replace(a, b);
  }
  return html;
}

async function publish({ root = REPO, date, cds, dryRun = false }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Bad edition date: ' + date);
  if (new Date(date + 'T00:00:00Z').getUTCDay() !== 5) throw new Error(date + ' is not a Friday.');
  const dir = path.join(root, 'e', date);
  if (fs.existsSync(dir)) return { status: 'exists', date };

  const D = readData(path.join(root, 'data.js'));
  const held = computeIndex(D);
  if (held.asOf >= date) throw new Error('The current edition (' + held.asOf + ') is not older than ' + date + '.');
  const reg = JSON.parse(fs.readFileSync(path.join(root, 'e', 'editions.json'), 'utf8'));
  held.editions = (reg.editions || []).filter((e) => e.asOf < held.asOf);
  if (!cds || !Array.isArray(cds.entities)) throw new Unpublishable(['The CDS source is unavailable.']);

  // The Friday must be a published end-of-day file, not provisional intraday slices and not a file still to come.
  const sq = cds.source_quality || {};
  const intraday = new Set((cds.intraday || []).map((x) => x && x.date));
  if (!(sq.available_dates || []).includes(date) || intraday.has(date)) {
    throw new Unpublishable(["DTCC has not published the end-of-day file for " + date + " yet."]);
  }
  const at = new Date(date + 'T23:59:59Z');
  const q = availability(held, cds, at);
  if (!q.calculation_eligible) throw new Unpublishable(q.reasons.map((r) => r.code + ': ' + r.message));
  const L = liveIndex(held, cds, at);
  if (!L) throw new Unpublishable(['There is no v0.2 reading at the ' + date + ' close.']);

  const decoder = cds.decoder_version || 'unknown';
  const swapIn = (r) => (r.id === 'F1' ? cdsInput(r, L.c, decoder, L.S === null ? null : L.sC) : r.id === 'F2' ? cdsInput(r, L.o, decoder, L.S === null ? null : L.sO) : r);
  const ed = readEditionCsv(path.join(root, 'build', 'edition.csv'));
  const edition = Object.assign({}, ed.rec, { as_of: date, method: METHOD, label: LABEL, treasury_note: '' });

  // The edition's own arithmetic must give the headline's number at the close.
  const next = JSON.parse(JSON.stringify(D));
  next.inputs = next.inputs.map(swapIn);
  next.edition = [edition];
  const I = computeIndex(next);
  if (I.G === null || I.F === null || I.A === null) throw new Unpublishable(['The edition has insufficient inputs.']);
  if (Math.abs(I.G - L.G) > 1e-9 || Math.abs(I.F - L.F) > 1e-9) {
    throw new Error('Edition arithmetic (G ' + I.G + ') disagrees with the v0.2 headline (G ' + L.G + ') at ' + date + '.');
  }
  const summary = {
    status: dryRun ? 'dry-run' : 'published', date, method: METHOD, decoder,
    financing: I.F, gpu: I.A, gap: I.G,
    cds: { CRWV: { date: L.c.date, bp: L.c.bp, trades: L.c.trades }, ORCL: { date: L.o.date, bp: L.o.bp, trades: L.o.trades } },
    spread: L.S === null ? null : { bp: L.S, CRWV: { date: L.sC.date, bp: L.sC.bp, trades: Number(L.sC.trades) }, ORCL: { date: L.sO.date, bp: L.sO.bp, trades: Number(L.sO.trades) } },
    notes: (q.notes || []).map((n) => n.code),
  };
  if (dryRun) return summary;

  // Curated sources first, then the canonical generator, so build/make_data.py stays the one writer of data.js.
  const inputsFile = path.join(root, 'build', 'inputs.json');
  const src = JSON.parse(fs.readFileSync(inputsFile, 'utf8'));
  src.rows = src.rows.map(swapIn);
  fs.writeFileSync(inputsFile, JSON.stringify(src, null, 1));
  fs.writeFileSync(path.join(root, 'build', 'edition.csv'),
    ed.keys.join(',') + ed.eol + ed.keys.map((k) => edition[k] ?? '').join(',') + ed.eol);
  execFileSync('python3', [path.join(root, 'build', 'make_data.py')], { cwd: root, stdio: 'pipe' });

  const written = readData(path.join(root, 'data.js'));
  const W = computeIndex(written);
  if ((W.S === null) !== (L.S === null) || (W.S !== null && Math.abs(W.S - L.S) > 1e-9)) {
    throw new Error('data.js does not hold the proposed spread of the ' + date + ' close (' + W.S + ' vs ' + L.S + ').');
  }
  if (W.asOf !== date || W.method !== METHOD || Math.abs(W.G - I.G) > 1e-9) {
    throw new Error('data.js does not hold the ' + date + ' edition after the build.');
  }

  // The frozen edition page: data, page and every local file it loads, as of publication.
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const assets = pageAssets(html);
  for (const a of assets) if (!fs.existsSync(path.join(root, a))) throw new Error('index.html loads a missing file: ' + a);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(root, 'data.js'), path.join(dir, 'data.js'));
  fs.writeFileSync(path.join(dir, 'index.html'), freezePage(html, date));
  for (const a of assets) {
    fs.mkdirSync(path.dirname(path.join(dir, a)), { recursive: true });
    fs.copyFileSync(path.join(root, a), path.join(dir, a));
  }
  editions.write(root);
  return summary;
}

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const USAGE = 'usage: node build/weekly_edition.js [--date YYYY-MM-DD] [--cds file.json] [--dry-run]';
    if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); return; }
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--date' || args[i] === '--cds') { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(args[i] + ' needs a value. ' + USAGE); i += 1; }
      else if (args[i] !== '--dry-run') throw new Error('Unknown argument ' + args[i] + '. ' + USAGE);
    }
    const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
    const date = opt('--date') || lastFriday();
    const cds = opt('--cds') ? JSON.parse(fs.readFileSync(opt('--cds'), 'utf8')) : await fetchCds();
    let out;
    try { out = await publish({ date, cds, dryRun: args.includes('--dry-run') }); }
    catch (e) {
      if (!(e instanceof Unpublishable)) throw e;
      console.error(e.message);
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Weekly edition ' + date + ' not published\n\n' + e.reasons.map((r) => '- ' + r).join('\n') + '\n');
      process.exit(1);
    }
    console.log(JSON.stringify(out, null, 1));
    if (process.env.GITHUB_STEP_SUMMARY && out.status !== 'exists') {
      const one = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Weekly edition ' + date + ' (' + METHOD + ')\n\nGap ' + one(out.gap) + ' · financing ' + out.financing.toFixed(1) + ' · GPU ' + out.gpu.toFixed(1) + '\n');
    }
  })().catch((e) => { console.error(e.stack || String(e)); process.exit(1); });
}

module.exports = { publish, lastFriday, Unpublishable, cdsInput, freezePage, pageAssets };

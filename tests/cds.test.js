// Tests for /api/cds trade rules. The lab runs the same rules in Python (acsi-lab harness/dtcc.py, tests/test_dtcc.py);
// the parity test at the bottom compares the two on real DTCC files when ACSI_LAB_DIR points at a built lab checkout.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { levelsForDay, ledger, slim, parseCSV, unzipFirst, SIGN_ATTESTATIONS } = require('../api/cds')._test;
// The synthetic trade-rule cases run without public marks (quotes and previous levels must not decide a sign); the
// full-history comparison below uses the published marks, as the lab does. tests/cds-attested-side.test.js covers marks.
const NO_MARKS = { ...SIGN_ATTESTATIONS, marks: [] };

const DAY = '2026-11-24';
const row = (kw = {}) => Object.assign({
  'Action type': 'NEWT', 'Dissemination Identifier': '1', 'Original Dissemination Identifier': '',
  'Execution Timestamp': `${DAY}T15:00:00Z`, 'Expiration Date': '2031-12-20', // on-the-run 5Y after 20 Sep 2026
  'Underlying Asset Name': 'ORACLE CORPORATION', 'UPI Underlier Name': '', 'Underlier ID-Leg 1': '6EC42L',
  'Fixed rate-Leg 1': '0.01', 'Spread-Leg 1': '', 'Notional amount-Leg 1': '10000000', 'Other payment amount': '',
  'Other payment type': 'UFRO', 'Event type': 'TRAD', 'Notional currency-Leg 1': 'USD', 'Other payment currency': 'USD',
  'UPI FISN': 'NA/CDS Corp SN Sr', 'Package indicator': 'FALSE', 'Non-standardized term indicator': 'FALSE',
  'Post-priced swap indicator': 'false',
}, kw);
const CRWV = { 'Underlying Asset Name': 'COREWEAVE, INC.', 'Underlier ID-Leg 1': '239FAV', 'Fixed rate-Leg 1': '0.05' };
const lv = (rows, id = 'ORCL', prev = null) => levelsForDay(rows, DAY, prev, false, NO_MARKS)[id];
const prevOf = (id, bp1) => ({ [id]: { bp1 } });

test('a quoted spread prices as reported', () => {
  assert.equal(lv([row({ 'Spread-Leg 1': '0.0365' })]).bp1, 365);
});

for (const [field, value] of [
  ['Notional amount-Leg 1', '500,000'], ['Notional currency-Leg 1', 'EUR'], ['Other payment currency', 'CHF'],
  ['Event type', 'NOVA'], ['Package indicator', 'TRUE'], ['Non-standardized term indicator', 'TRUE'],
  ['Post-priced swap indicator', 'true'], ['UPI FISN', 'NA/CDS Corp SN'], ['UPI FISN', 'NA/Cr Sw SN CDS Corp Ph'],
]) {
  test(`only standard USD senior trades of $1M or more price: ${field} = ${value} does not`, () => {
    assert.equal(lv([row({ 'Spread-Leg 1': '0.0365', [field]: value })]), null);
  });
}

test('a blank Event type (older files) is a trade', () => {
  assert.equal(lv([row({ 'Spread-Leg 1': '0.0365', 'Event type': '' })]).bp1, 365);
});

test('a $1 quote cannot flip the sign of an upfront', () => {
  const up = row(Object.assign({}, CRWV, { 'Dissemination Identifier': '2', 'Other payment amount': '2309720' }));
  const bad = row(Object.assign({}, CRWV, { 'Dissemination Identifier': '3', 'Spread-Leg 1': '0.0050', 'Notional amount-Leg 1': '1' }));
  const l = lv([up, bad], 'CRWV', prevOf('CRWV', 1138.6));
  assert.equal(l, null);
});

test('an eligible quote does not resolve an ambiguous upfront', () => {
  const up = row(Object.assign({}, CRWV, { 'Dissemination Identifier': '2', 'Other payment amount': '2309720' }));
  const bad = row(Object.assign({}, CRWV, { 'Dissemination Identifier': '3', 'Spread-Leg 1': '0.0050' }));
  const l = lv([up, bad], 'CRWV', prevOf('CRWV', 1138.6));
  assert.equal(l.upfront_implied_bp, null); assert.equal(l.bp1, 50); assert.equal(l.ambiguous, 1);
});

test('two feasible readings are excluded regardless of the reference', () => {
  const rows = [row({ 'Dissemination Identifier': '2', 'Other payment amount': '220000' })];
  const wide = lv(rows, 'ORCL', prevOf('ORCL', 150)), tight = lv(rows, 'ORCL', prevOf('ORCL', 60));
  assert.equal(wide, null); assert.equal(tight, null);
});

test('a small upfront with no reference is dropped; a non-standard coupon is not converted', () => {
  assert.equal(lv([row({ 'Dissemination Identifier': '2', 'Other payment amount': '50000' })]), null);
  assert.equal(lv([row({ 'Fixed rate-Leg 1': '0.03', 'Other payment amount': '1030000' })], 'ORCL', prevOf('ORCL', 365)), null);
});

test('a blank upfront is missing, not zero; an unwind is not an upfront', () => {
  assert.equal(lv([row()], 'ORCL', prevOf('ORCL', 365)), null);
  assert.equal(lv([row({ 'Other payment type': 'UWIN', 'Other payment amount': '1030000' })], 'ORCL', prevOf('ORCL', 365)), null);
});

const META = { 'Underlying Asset Name': 'META PLATFORMS, INC.', 'Underlier ID-Leg 1': 'UZEAAG' };
test('basket legs sharing one upfront across names do not price', () => {
  const o = row({ 'Dissemination Identifier': '2', 'Other payment amount': '197460', 'Execution Timestamp': `${DAY}T15:00:00Z` });
  const m = row(Object.assign({}, META, { 'Dissemination Identifier': '3', 'Other payment amount': '197460', 'Execution Timestamp': `${DAY}T15:01:00Z` }));
  const real = row({ 'Dissemination Identifier': '4', 'Spread-Leg 1': '.0208' });
  const out = levelsForDay([o, m, real], DAY, { ORCL: { bp1: 208 }, META: { bp1: 90 } }, false);
  assert.equal(out.ORCL.trades, 1); assert.equal(out.ORCL.basket_legs, 1); assert.equal(out.META, null);
});

test('the same upfront minutes apart, or twice on one name, is not a basket', () => {
  const apart = [row({ 'Dissemination Identifier': '2', 'Other payment amount': '197460' }),
    row(Object.assign({}, META, { 'Dissemination Identifier': '3', 'Other payment amount': '197460', 'Execution Timestamp': `${DAY}T15:10:00Z` }))];
  const same = [row({ 'Dissemination Identifier': '2', 'Other payment amount': '197460' }),
    row({ 'Dissemination Identifier': '3', 'Other payment amount': '197460', 'Execution Timestamp': `${DAY}T15:00:30Z` })];
  const a = levelsForDay(apart, DAY, { ORCL: { bp1: 150 }, META: { bp1: 150 } }, false);
  assert.equal(a._quality.ORCL.basket_legs, 0); assert.equal(a._quality.META.basket_legs, 0);
  assert.equal(a._quality.ORCL.ambiguous, 1); assert.equal(a._quality.META.ambiguous, 1);
  const b = levelsForDay(same, DAY, { ORCL: { bp1: 150 } }, false);
  assert.equal(b._quality.ORCL.basket_legs, 0); assert.equal(b._quality.ORCL.ambiguous, 2);
});

const file = (date, rows) => ({ date, slim: slim(rows) });
const day = (byDay, d, prev = null) => levelsForDay(byDay.get(d) || [], d, prev, true).ORCL;

test('a cancellation in a later file removes the trade', () => {
  const cancel = row({ 'Action type': 'EROR', 'Dissemination Identifier': '9', 'Original Dissemination Identifier': '1' });
  const byDay = ledger([file(DAY, [row({ 'Spread-Leg 1': '0.0365' })]), file('2026-11-25', [cancel])]);
  assert.equal(day(byDay, DAY), null);
});

test('a correction in a later file replaces the trade', () => {
  const fix = row({ 'Action type': 'CORR', 'Dissemination Identifier': '9', 'Original Dissemination Identifier': '1', 'Spread-Leg 1': '0.0365' });
  const byDay = ledger([file(DAY, [row({ 'Spread-Leg 1': '0.0300' })]), file('2026-11-25', [fix])]);
  const l = day(byDay, DAY);
  assert.equal(l.bp1, 365); assert.equal(l.trades, 1);
});

test('a late report is priced on its execution day; weekends are not trading days', () => {
  const byDay = ledger([file('2026-11-25', [row({ 'Spread-Leg 1': '0.0365' })])]);
  assert.equal(byDay.get(DAY).length, 1); assert.ok(!byDay.has('2026-11-25'));
  assert.equal(ledger([file('2026-11-30', [row({ 'Spread-Leg 1': '0.0365', 'Execution Timestamp': '2026-11-28T15:00:00Z' })])]).size, 0);
});

// Site vs lab on the lab's full history: every DTCC file the lab used (listed in its cds_source_quality.json), every
// priced entity-day and every daily diagnostic. The source files are not in the public repositories, so this runs
// locally:   ACSI_LAB_DIR=/path/to/acsi-lab node --test tests/cds.test.js   (after `python harness/dtcc.py` there).
// CI runs the same comparison on the shared synthetic corpus (tests/cds-parity-corpus.test.js). With ACSI_LAB_DIR set,
// this test fails instead of passing on an empty or incomplete history: it needs every file the lab used, at least
// ACSI_PARITY_MIN_FILES of them (default 200), tables bound to their recorded hashes and the same decoder version.
// Memory: files are read twice. Pass 1 keeps only identifiers and lineage links; pass 2 keeps full rows only for
// lineages that touch a tracked name, which is everything the ledger's output depends on.
const LAB = process.env.ACSI_LAB_DIR;
test('site and lab agree on every entity-day of the full history', { skip: !LAB }, () => {
  const { DECODER_VERSION, entityOf, ATTESTATIONS_SHA256 } = require('../api/cds')._test;
  const canon = path.join(LAB, 'data/canonical'), raw = path.join(LAB, 'data/raw/dtcc');
  const qdoc = JSON.parse(fs.readFileSync(path.join(canon, 'cds_source_quality.json'), 'utf8'));
  assert.equal(qdoc.decoder_version, DECODER_VERSION, 'lab tables were built by another decoder version');
  assert.equal(qdoc.sign_attestations && qdoc.sign_attestations.sha256, ATTESTATIONS_SHA256, 'lab tables were built with other public marks');
  const dailyBytes = fs.readFileSync(path.join(canon, 'cds_daily.csv'));
  assert.equal(require('crypto').createHash('sha256').update(dailyBytes).digest('hex'), qdoc.canonical_sha256['cds_daily.csv'], 'cds_daily.csv does not match its recorded hash');
  const used = [...(qdoc.source_quality.available_dates || [])].sort();
  const minFiles = Number(process.env.ACSI_PARITY_MIN_FILES || 200);
  assert.ok(used.length >= minFiles, `only ${used.length} source files (need ${minFiles})`);
  const missing = used.filter((d) => !fs.existsSync(path.join(raw, `${d}.zip`)));
  assert.deepEqual(missing, [], 'source files the lab used are missing here');
  const lines = dailyBytes.toString('utf8').trim().split(/\r?\n/);
  const head = lines.shift().split(',');
  const lab = new Map(lines.map((l) => { const v = l.split(','), o = {}; head.forEach((h, i) => { o[h] = v[i]; }); return [o.date + '|' + o.entity, o]; }));
  assert.ok(lab.size > 0, 'the lab priced no entity-day');
  assert.ok([...lab.values()].every((o) => o.date >= used[0] && o.date <= used[used.length - 1]), 'priced days outside the files used');
  const rowsOf = (d) => parseCSV(unzipFirst(fs.readFileSync(path.join(raw, `${d}.zip`))).toString('utf8'));
  const ACTIONS = new Set(['NEWT', 'CORR', 'EROR', 'MODI', 'TERM']);
  const up = new Map(), tracked = new Set();
  const find = (x) => { let r = x; while (up.get(r) !== r) r = up.get(r); while (up.get(x) !== r) { const n = up.get(x); up.set(x, r); x = n; } return r; };
  const add = (x) => { if (!up.has(x)) up.set(x, x); };
  for (const d of used) {
    for (const r of rowsOf(d)) {
      const act = String(r['Action type'] || '').trim().toUpperCase(), id = String(r['Dissemination Identifier'] || '').trim();
      if (!ACTIONS.has(act) || !id) continue;
      add(id);
      const parent = String(r['Original Dissemination Identifier'] || '').trim();
      if (act !== 'NEWT' && parent) { add(parent); up.set(find(id), find(parent)); }
      if (entityOf(r)) tracked.add(id);
    }
  }
  const roots = new Set([...tracked].map(find));
  const files = used.map((d) => ({ date: d, slim: slim(rowsOf(d).filter((r) => {
    const act = String(r['Action type'] || '').trim().toUpperCase(), id = String(r['Dissemination Identifier'] || '').trim();
    return entityOf(r) || (ACTIONS.has(act) && id && roots.has(find(id)));
  })) }));
  const byDay = ledger(files);
  assert.deepEqual(byDay.quality.input_impact, qdoc.source_quality.lifecycle.input_impact, 'quarantine input impact');
  let prev = null, n = 0, diag = 0;
  for (const d of [...byDay.keys()].filter((x) => x >= used[0]).sort()) {
    const out = levelsForDay(byDay.get(d), d, prev, true);
    for (const id of ['ORCL', 'CRWV', 'META']) {
      const s = out[id], l = lab.get(d + '|' + id), where = `${d} ${id}`;
      assert.equal(!!s, !!l, `${where}: site ${s && s.bp1} lab ${l && l.official_bp}`);
      const wq = qdoc.pricing_quality[d] && qdoc.pricing_quality[d][id];
      if (wq) {
        for (const k of ['accepted_trades', 'ambiguous', 'model_domain_errors', 'invalid_quotes', 'basket_legs', 'sign_attested']) assert.equal(out._quality[id][k], wq[k], `${where}: ${k}`);
        assert.deepEqual([...out._quality[id].reasons].sort(), [...wq.reasons].sort(), `${where}: reasons`);
        diag += 1;
      }
      if (!s) continue;
      // 0.1 bp: Python rounds halves to even, JavaScript rounds them up.
      assert.ok(Math.abs(s.bp1 - Number(l.official_bp)) <= 0.1 + 1e-9, `${where}: site ${s.bp1} lab ${l.official_bp}`);
      assert.equal(s.trades, Number(l.official_trades), where);
      assert.equal(s.basket_legs, Number(l.n_basket_legs), where); assert.equal(s.ambiguous, Number(l.n_ambiguous), where);
      assert.equal(s.invalid_quotes, Number(l.n_invalid_quotes), where);
      assert.equal(s.sign_attested, Number(l.n_sign_attested), where);
      n += 1;
    }
    prev = Object.assign({}, prev || {}, ...['ORCL', 'CRWV', 'META'].filter((id) => out[id]).map((id) => ({ [id]: out[id] })));
  }
  assert.ok(n > 0 && n === lab.size, `compared ${n} of ${lab.size} priced entity-days`);
  assert.ok(diag >= lab.size, `compared diagnostics on ${diag} entity-days`);
});

// Synthetic integrity cases: sign direction is evidence, never a fitted floor/reference.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { levelsForDay, upfrontSolution, spreadFromUpfront, resolveUpfront, legs, quotedOf, quoteStatus, QUOTE_FLOOR, SIGN_ATTESTATIONS } = require('../api/cds')._test;
const { lastIMM } = require('../api/cds').model;
const DAY = '2026-11-24';
const row = (kw = {}) => ({
  'Action type': 'NEWT', 'Dissemination Identifier': '1', 'Original Dissemination Identifier': '',
  'Execution Timestamp': `${DAY}T15:00:00Z`, 'Expiration Date': '2031-12-20',
  'Underlying Asset Name': 'COREWEAVE, INC.', 'UPI Underlier Name': '', 'Underlier ID-Leg 1': '239FAV',
  'Fixed rate-Leg 1': '.05', 'Spread-Leg 1': '', 'Notional amount-Leg 1': '10000000', 'Other payment amount': '',
  'Other payment type': 'UFRO', 'Event type': 'TRAD', 'Notional currency-Leg 1': 'USD', 'Other payment currency': 'USD',
  'UPI FISN': 'NA/CDS Corp SN Sr', 'Package indicator': 'FALSE', 'Non-standardized term indicator': 'FALSE',
  'Post-priced swap indicator': 'false', ...kw,
});
// These strict-resolver cases run without public marks: quotes and previous levels must not decide a sign.
// tests/cds-attested-side.test.js covers the marks.
const NO_MARKS = { ...SIGN_ATTESTATIONS, marks: [] };
const classify = (rows, prev = null) => levelsForDay(rows, DAY, prev, false, NO_MARKS);

test('inversion recovers supported roots including both boundaries', () => {
  for (const hazard of [0, .001, .02, .3, 3]) {
    const c = .05, t = 5.06, accr = .02, L = legs(hazard, t);
    const solved = upfrontSolution(L.prot - c * L.rpv - c * accr, c, t, accr);
    assert.equal(solved.error, null);
    assert.ok(Math.abs(solved.spread - L.prot / L.rpv) < 1e-10);
  }
});
test('solver validates input and cannot saturate outside its bracket', () => {
  assert.equal(upfrontSolution(-.5, .05, 5.06, .02).error, 'no_nonnegative_hazard_root');
  assert.equal(upfrontSolution(.7, .05, 5.06, .02).error, 'outside_model_domain');
  assert.equal(spreadFromUpfront(.7, .05, 5.06, .02), null);
  for (const args of [[NaN, .05, 5, 0], [.1, 0, 5, 0], [.1, .05, 0, 0], [.1, .05, 5, -.1]]) {
    assert.equal(upfrontSolution(...args).error, 'invalid_model_input');
  }
});
test('a feasible sub-100bp candidate is not discarded or overridden by a reference', () => {
  const hi = upfrontSolution(.2, .05, 5.06, .02), lo = upfrontSolution(-.2, .05, 5.06, .02);
  assert.ok(lo.spread > 0 && lo.spread < .01);
  for (const ref of [null, .005, .12]) assert.deepEqual(resolveUpfront(hi, lo, .05, ref, .2), { s: null, by: 'ambiguous' });
});
test('a numerical failure does not prove the other sign', () => {
  const root = { spread: .05, error: null };
  assert.deepEqual(resolveUpfront(root, { spread: null, error: 'outside_model_domain' }), { s: null, by: 'model_domain_error' });
  assert.deepEqual(resolveUpfront(root, null), { s: null, by: 'model_domain_error' });
  assert.deepEqual(resolveUpfront(root, { spread: null, error: 'no_nonnegative_hazard_root' }), { s: .05, by: 'trade' });
});
test('an ambiguous day has an interval and count even though its price is null', () => {
  const out = classify([row({ 'Other payment amount': '2000000' })], { CRWV: { bp1: 1300 } });
  assert.equal(out.CRWV, null);
  const q = out._quality.CRWV;
  assert.equal(q.accepted_trades, 0); assert.equal(q.ambiguous, 1);
  assert.ok(q.candidate_interval_bp.low < 100 && q.candidate_interval_bp.high > 100);
  assert.deepEqual(q.reasons, ['ambiguous_upfront_sign', 'no_accepted_price', 'no_public_mark']);
});
test('a quote cannot resolve the unsigned upfront of another trade', () => {
  const out = classify([row({ 'Other payment amount': '2000000' }), row({ 'Dissemination Identifier': '2', 'Spread-Leg 1': '.005' })]);
  assert.equal(out.CRWV.bp1, 50); assert.equal(out.CRWV.trades, 1); assert.equal(out.CRWV.sign_from_reference, 0);
  assert.equal(out._quality.CRWV.ambiguous, 1);
});
test('zero upfront and a uniquely feasible sign remain accepted', () => {
  for (const amount of ['0', '3000000']) {
    const out = classify([row({ 'Other payment amount': amount })]);
    assert.equal(out.CRWV.trades, 1); assert.equal(out._quality.CRWV.ambiguous, 0);
  }
});
test('a domain failure is counted even without a daily level', () => {
  const out = classify([row({ 'Other payment amount': '7000000' })]);
  assert.equal(out.CRWV, null); assert.equal(out._quality.CRWV.model_domain_errors, 1);
  assert.ok(out._quality.CRWV.reasons.includes('outside_model_domain'));
});
test('a reported quote under 10 bp is a reporting error; there is no ceiling', () => {
  // acsi-lab research/findings/2026-11-28-decoder-choices-evidence.md: 34 eligible quotes in a year fell under 10 bp,
  // all 0.81-9.0 bp on high-yield names. None was above 5,000 bp.
  assert.deepEqual(quoteStatus('.0001'), { q: null, reason: 'quote_below_10bp' });
  assert.equal(quotedOf('.001'), .001); assert.equal(quotedOf('10'), .001); // 10 bp itself is kept
  assert.equal(quotedOf('365'), .0365); assert.equal(quotedOf('.45'), .45); assert.equal(quotedOf('60000'), 6);
  const low = classify([row({ 'Spread-Leg 1': '.00045' })]);
  assert.equal(low.CRWV, null); assert.equal(low._quality.CRWV.invalid_quotes, 1);
  assert.ok(low._quality.CRWV.reasons.includes('quote_below_10bp'));
  for (const value of ['2', 'NaN', 'Infinity', '-1']) {
    const out = classify([row({ 'Spread-Leg 1': value, 'Other payment amount': '3000000' })]);
    assert.equal(out.CRWV, null); assert.equal(out._quality.CRWV.invalid_quotes, 1);
    assert.ok(out._quality.CRWV.reasons.includes('invalid_or_unresolved_quote_units'));
  }
});
test('the quote rule never rules out an upfront low root under 10 bp', () => {
  const DAY_MS = 86400000, exec = Date.parse(`${DAY}T15:00:00Z`), exp = Date.parse('2031-12-20T00:00:00Z');
  const T = (exp - exec - DAY_MS) / (365.25 * DAY_MS), accr = (exec + DAY_MS - lastIMM(exec)) / (360 * DAY_MS);
  let amount = null;
  for (let a = 2200000; a < 2500000 && amount === null; a += 500) {
    const lo = upfrontSolution(-a / 1e7, .05, T, accr).spread;
    if (lo !== null && lo > 0 && lo < QUOTE_FLOOR) amount = a;
  }
  assert.ok(amount !== null);
  const up = row({ 'Dissemination Identifier': '2', 'Other payment amount': String(amount) });
  const junk = row({ 'Dissemination Identifier': '3', 'Spread-Leg 1': '.00045' });
  for (const rows of [[up], [up, junk]]) {
    const out = classify(rows);
    assert.equal(out.CRWV, null); assert.equal(out._quality.CRWV.ambiguous, 1);
    assert.ok(out._quality.CRWV.candidate_interval_bp.low < 10);
  }
});

test('an off-tenor, unsupported coupon or loan match cannot quarantine a valid quote', () => {
  const quote = row({ 'Spread-Leg 1': '.0208', 'Other payment amount': '197460' });
  for (const change of [{ 'Expiration Date': '2030-12-20' }, { 'Fixed rate-Leg 1': '.03' }, { 'Underlier ID-Leg 1': 'LX123456' }]) {
    const unrelated = row({ 'Dissemination Identifier': '2', 'Underlying Asset Name': 'ORACLE CORPORATION', 'Underlier ID-Leg 1': '6EC42L', 'Other payment amount': '197460', ...change });
    const out = classify([quote, unrelated]);
    assert.equal(out.CRWV.bp1, 208); assert.equal(out._quality.CRWV.basket_legs, 0);
  }
});

test('the context tape never displays one arbitrarily selected upfront sign', () => {
  const { terms } = require('../api/tape')._test;
  const trade = { fixedRateLeg1: '.05', spreadLeg1: '', notionalAmountLeg1: '10000000', otherPaymentAmount: '2309720',
    otherPaymentType: 'UFRO', executionTimestamp: '2026-09-15T15:00:00Z', expirationDate: '2031-12-20' };
  // 15 Sep 2026: CoreWeave's latest public mark (28 Jul) is over 21 days old, so neither reading is shown.
  const out = terms(trade, { key: 'CRWV' });
  assert.equal(out.pricing_status, 'ambiguous_upfront_sign');
  assert.equal(out.implied_spread_bp, undefined); assert.ok(out.pricing_reasons.includes('public_mark_stale'));
  assert.ok(out.candidate_interval_bp.low < 100 && out.candidate_interval_bp.high > 1000);
  // 24 Nov 2026: the 6 Nov public mark (1,155 bp) puts it above the coupon, the same rule as the decoder.
  const marked = terms({ ...trade, executionTimestamp: `${DAY}T15:00:00Z` }, { key: 'CRWV' });
  assert.equal(marked.pricing_status, 'upfront_implied_attested_side'); assert.equal(marked.sign_mark_date, '2026-11-06');
  assert.ok(marked.implied_spread_bp > 1000);
  assert.equal(terms({ ...trade, otherPaymentAmount: '' }, { key: 'CRWV' }).implied_spread_bp, undefined);
  const unsupported = terms({ ...trade, otherPaymentAmount: '7000000' }, { key: 'CRWV' });
  assert.equal(unsupported.pricing_status, 'model_domain_error'); assert.equal(unsupported.implied_spread_bp, undefined);
  const unique = terms({ ...trade, otherPaymentAmount: '3000000' }, { key: 'CRWV' });
  assert.equal(unique.pricing_status, 'upfront_implied'); assert.ok(unique.implied_spread_bp > 0);
});

test('synthetic inversion matrix matches Python', { skip: !process.env.ACSI_LAB_DIR }, () => {
  const { spawnSync } = require('node:child_process');
  const vectors = [];
  for (const c of [.01, .05]) for (const t of [.25, 5.06]) for (const accr of [0, .18]) for (const p of [-.7, -.3, -.2, -.02, 0, .02, .2, .3, .7]) vectors.push([p, c, t, accr]);
  const script = 'import json,sys;sys.path.insert(0,sys.argv[1]+"/harness");import dtcc;print(json.dumps([dtcc.upfront_solution(*x) for x in json.load(sys.stdin)]))';
  const run = spawnSync('python', ['-c', script, process.env.ACSI_LAB_DIR], { input: JSON.stringify(vectors), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const python = JSON.parse(run.stdout);
  vectors.forEach((v, i) => {
    const js = upfrontSolution(...v), py = python[i];
    assert.equal(js.error, py.error, JSON.stringify(v));
    if (js.spread !== null) assert.ok(Math.abs(js.spread - py.spread) < 1e-12, JSON.stringify(v));
    else assert.equal(py.spread, null);
  });
});

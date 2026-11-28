// The side of the coupon for a two-reading unsigned upfront comes only from a dated public mark (attestedSide), as in
// acsi-lab tests/test_dtcc_attested_side.py. The mark never sets the level, never decides near the coupon, never
// comes from the future and lapses after max_age_days.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { levelsForDay, upfrontSolution, validateAttestations, SIGN_ATTESTATIONS, ATTESTATIONS_SHA256 } = require('../api/cds')._test;
const { lastIMM } = require('../api/cds').model;
const DAY = '2026-11-24';
const row = (kw = {}) => ({
  'Action type': 'NEWT', 'Dissemination Identifier': '2', 'Original Dissemination Identifier': '',
  'Execution Timestamp': `${DAY}T15:00:00Z`, 'Expiration Date': '2031-12-20',
  'Underlying Asset Name': 'COREWEAVE, INC.', 'UPI Underlier Name': '', 'Underlier ID-Leg 1': '239FAV',
  'Fixed rate-Leg 1': '0.05', 'Spread-Leg 1': '', 'Notional amount-Leg 1': '10000000', 'Other payment amount': '2309720',
  'Other payment type': 'UFRO', 'Event type': 'TRAD', 'Notional currency-Leg 1': 'USD', 'Other payment currency': 'USD',
  'UPI FISN': 'NA/CDS Corp SN Sr', 'Package indicator': 'FALSE', 'Non-standardized term indicator': 'FALSE',
  'Post-priced swap indicator': 'false', ...kw,
});
const marks = (...items) => validateAttestations({ ...SIGN_ATTESTATIONS,
  marks: items.map(([entity, date, reported_bp]) => ({ entity, date, reported_bp, reported_by: 'test', url: 'https://example.org/' })) });
const NO_MARKS = marks();
const WIDE = marks(['CRWV', '2026-11-06', 1155]);
const decode = (rows, att) => levelsForDay(rows, DAY, null, false, att);
const readings = (amount) => {
  const D = 86400000, ex = Date.parse(`${DAY}T15:00:00Z`), exp = Date.parse('2031-12-20T00:00:00Z');
  const T = (exp - ex - D) / (365.25 * D), accr = (ex + D - lastIMM(ex)) / (360 * D);
  return [1, -1].map((s) => upfrontSolution(s * amount, 0.05, T, accr).spread);
};

test('a wide recent mark keeps the reading above the coupon, a tight one the reading below', () => {
  const [hi, lo] = readings(0.230972);
  const a = decode([row()], WIDE);
  assert.equal(a.CRWV.bp1, Math.round(hi * 100000) / 10);
  assert.equal(a.CRWV.sign_attested, 1); assert.equal(a.CRWV.sign_mark_date, '2026-11-06'); assert.equal(a.CRWV.ambiguous, 0);
  assert.ok(!a._quality.CRWV.reasons.includes('ambiguous_upfront_sign'));
  const b = decode([row()], marks(['CRWV', '2026-11-20', 200]));
  assert.equal(b.CRWV.bp1, Math.round(lo * 100000) / 10);
  assert.ok(lo < 0.005 && hi > 0.05);
});

test('the mark decides the side but never the level', () => {
  assert.equal(decode([row()], marks(['CRWV', '2026-11-20', 800])).CRWV.bp1, decode([row()], marks(['CRWV', '2026-11-20', 5000])).CRWV.bp1);
});

test('no decision without a recent decisive mark of the same name', () => {
  for (const [att, reason] of [
    [NO_MARKS, 'no_public_mark'],
    [marks(['CRWV', '2026-11-02', 1155]), 'public_mark_stale'],
    [marks(['CRWV', '2026-11-20', 700]), 'public_mark_near_coupon'],
    [marks(['CRWV', '2026-11-20', 340]), 'public_mark_near_coupon'],
    [marks(['CRWV', '2026-11-25', 1314]), 'no_public_mark'],
    [marks(['CRWV', '2026-11-06', 1155], ['CRWV', '2026-11-20', 600]), 'public_mark_near_coupon'],
    [marks(['ORCL', '2026-11-20', 1155]), 'no_public_mark'],
  ]) {
    const out = decode([row()], att);
    assert.equal(out.CRWV, null, reason);
    const q = out._quality.CRWV;
    assert.equal(q.ambiguous, 1); assert.equal(q.sign_attested, 0);
    for (const r of ['ambiguous_upfront_sign', reason, 'no_accepted_price']) assert.ok(q.reasons.includes(r), `${reason}: ${q.reasons}`);
  }
  assert.equal(decode([row()], marks(['CRWV', '2026-11-03', 1155])).CRWV.sign_attested, 1); // exactly 21 days still decides
});

test('readings under 2x apart stay ambiguous even with a wide mark', () => {
  const [hi, lo] = readings(0.02);
  assert.ok(hi < 2 * lo);
  const out = decode([row({ 'Other payment amount': '200000' })], WIDE);
  assert.equal(out.CRWV, null); assert.ok(out._quality.CRWV.reasons.includes('readings_near_coupon'));
});

test('one feasible root and quotes are untouched by marks', () => {
  const rows = [row({ 'Other payment amount': '3000000' }), row({ 'Dissemination Identifier': '3', 'Spread-Leg 1': '0.1200', 'Other payment amount': '' })];
  for (const att of [NO_MARKS, WIDE, marks(['CRWV', '2026-11-20', 200])]) {
    const out = decode(rows, att);
    assert.equal(out.CRWV.trades, 2); assert.equal(out.CRWV.sign_attested, 0); assert.equal(out.CRWV.sign_mark_date, null);
  }
});

test('the published marks file is the lab file, valid, and has one mark per name and day', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'api', '_sign_attestations.json'), 'utf8'));
  validateAttestations(doc);
  assert.equal(doc.max_age_days, 21); assert.equal(doc.decisive_factor, 1.5); assert.equal(doc.min_reading_ratio, 2);
  const keys = doc.marks.map((m) => `${m.entity} ${m.date}`);
  assert.equal(new Set(keys).size, keys.length); assert.deepEqual(keys, [...keys].sort());
  assert.match(ATTESTATIONS_SHA256, /^[0-9a-f]{64}$/);
  const lab = process.env.ACSI_LAB_DIR && path.join(process.env.ACSI_LAB_DIR, 'harness', 'sign_attestations.json');
  if (lab && fs.existsSync(lab)) assert.ok(fs.readFileSync(lab).equals(fs.readFileSync(path.join(__dirname, '..', 'api', '_sign_attestations.json'))), 'copy differs from the lab');
});

test('a malformed marks file is rejected', () => {
  const base = JSON.parse(JSON.stringify(SIGN_ATTESTATIONS));
  const m = (kw) => ({ entity: 'CRWV', date: '2026-11-20', reported_bp: 1, reported_by: 'x', url: 'https://e/', ...kw });
  for (const bad of [{ schema: 'other' }, { max_age_days: 0 }, { decisive_factor: 1 }, { min_reading_ratio: true },
    { marks: [m({ entity: 'XXXX' })] }, { marks: [m({ date: '2026-11-31' })] }, { marks: [m({ reported_bp: 0 })] },
    { marks: [m({ url: 'http://e/' })] }, { marks: [m({}), m({})] }]) {
    assert.throws(() => validateAttestations({ ...base, ...bad }), Error, JSON.stringify(bad));
  }
});

test('/api/cds lists every mark, so the homepage can link the one behind each level', async () => {
  const original = global.fetch;
  try {
    global.fetch = async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
    let body = null;
    await require('../api/cds')({}, { setHeader() {}, status() { return this; }, send(s) { body = JSON.parse(s); } });
    const a = body.sign_attestations;
    assert.ok(Array.isArray(a.marks)); assert.equal(a.marks.length, a.marks_count); assert.equal(a.marks.length, SIGN_ATTESTATIONS.marks.length);
    for (const m of a.marks) assert.ok(m.entity && m.date && m.reported_bp > 0 && /^https:\/\//.test(m.url) && m.reported_by);
    assert.equal(a.sha256, ATTESTATIONS_SHA256);
  } finally { global.fetch = original; }
});

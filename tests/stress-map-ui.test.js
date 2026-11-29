'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePayload, appearance, privateNotice } = require('../assets/stress-map.js');

const row = (overrides = {}) => ({
  id: 'synthetic-a', display_name: 'Synthetic borrower A', segment_id: 'research', status: 'fresh',
  spread_bp: 240, change_5d_bp: 12, observation_date: '2026-11-27', comparison_start_date: '2026-11-19',
  bonds_count: 1, eligible_trades: 3,
  window: { start: '2026-11-19', end: '2026-11-27', trading_days: 5 },
  evidence_window: { start: '2026-11-27', end: '2026-11-27', trading_days: 1 },
  history: [{ date: '2026-11-27', kind: 'observed', spread_bp: 240 }],
  instruments: [{ id: 'synthetic-bond', description: 'Synthetic bond', status: 'eligible', spread_bp: 240, observation_date: '2026-11-27' }],
  ...overrides
});
const payload = (overrides = {}) => ({
  module_status: 'ok', observation_date: '2026-11-27', coverage: { total: 1, priced: 1, comparable: 1 },
  segments: [{ id: 'research', label: 'Research borrowers' }], borrowers: [row()], ...overrides
});
const view = (r, mode = 'change', overrides = {}) => {
  const doc = normalizePayload(payload({ borrowers: [r], ...overrides }));
  return appearance(doc.borrowers[0], mode, doc);
};

test('publication withholding removes every numeric mark from tiles, histories and instruments', () => {
  const sentinel = 987654321;
  const source = payload({ module_status: 'publication_withheld', borrowers: [row({
    spread_bp: sentinel, change_5d_bp: sentinel, last_observed_spread_bp: sentinel,
    withheld_reason: `Do not expose ${sentinel}`, collection_status: 'fresh',
    history: [{ date: '2026-11-27', kind: 'observed', spread_bp: sentinel }],
    instruments: [{ id: 'bond', status: 'eligible', spread_bp: sentinel, status_note: `Secret ${sentinel}` }]
  })] });
  const doc = normalizePayload(source);
  assert.equal(JSON.stringify(doc).includes(String(sentinel)), false);
  assert.deepEqual(doc.coverage, { total: 1, priced: 0, comparable: 0 });
  assert.equal(doc.borrowers[0].history[0].kind, 'missing');
  for (const mode of ['change', 'level']) {
    const tile = appearance(doc.borrowers[0], mode, doc);
    assert.equal(tile.main, '—'); assert.equal(tile.colour, false); assert.equal(tile.sub, 'Traded');
  }
  assert.equal(source.borrowers[0].spread_bp, sentinel, 'normalization must not mutate its input');
});

test('a row-level withholding decision suppresses its nested history and instrument marks', () => {
  const doc = normalizePayload(payload({ borrowers: [row({ status: 'withheld' })] }));
  assert.equal(doc.borrowers[0].spread_bp, null);
  assert.equal(doc.borrowers[0].change_5d_bp, null);
  assert.equal(doc.borrowers[0].history[0].spread_bp, null);
  assert.equal(doc.borrowers[0].instruments[0].spread_bp, null);
  assert.equal(appearance(doc.borrowers[0], 'level', doc).colour, false);
});

test('private research and illustrative data are rejected unless explicitly enabled', () => {
  assert.throws(() => normalizePayload(payload({ private_research: true })), /Private research/);
  assert.throws(() => normalizePayload(payload({ private_candidate: true })), /Private research/);
  assert.throws(() => normalizePayload(payload({ illustrative: true })), /Illustrative/);
  const privateDoc = normalizePayload(payload({ private_research: true, source_provenance_unverified: true }), { allowPrivateResearch: true });
  assert.equal(privateDoc.private_research, true);
  assert.equal(privateDoc.source_provenance_unverified, true);
  assert.equal(privateDoc.borrowers[0].spread_bp, 240);
  assert.equal(normalizePayload(payload({ illustrative: true }), { allowIllustrative: true }).illustrative, true);
  assert.throws(() => normalizePayload(payload({ illustrative: true, private_research: true }), { allowIllustrative: true }), /Private research/);
});

test('fresh zero is a valid unchanged price, not missing or tightening', () => {
  const doc = normalizePayload(payload({ borrowers: [row({ change_5d_bp: 0, spread_bp: 0 })] }));
  assert.equal(doc.coverage.comparable, 1);
  assert.equal(appearance(doc.borrowers[0], 'change', doc).main, '0 bp');
  assert.equal(appearance(doc.borrowers[0], 'change', doc).sub, '→ Unchanged');
  assert.equal(appearance(doc.borrowers[0], 'change', doc).background, '#1D1D21');
  assert.equal(appearance(doc.borrowers[0], 'level', doc).main, '0 bp');
});

test('tightening remains a negative change while current level has its own sequential ramp', () => {
  const r = row({ change_5d_bp: -12, spread_bp: 1240 });
  assert.equal(view(r).main, '−12 bp');
  assert.equal(view(r).sub, '↓ Tightening');
  assert.equal(view(r).background, '#1C3A32');
  assert.equal(view(r, 'level').main, '1,240 bp');
  assert.equal(view(r, 'level').background, '#843532');
});

test('carried values never acquire a change or financial colour; composites retain provenance', () => {
  const source = row({ status: 'carried', spread_bp: 999, change_5d_bp: 999, last_observed_spread_bp: 220,
    last_observed_date: '2026-11-24', level_kind: 'carried_composite', source_dates: ['2026-11-24', '2026-11-27'] });
  const doc = normalizePayload(payload({ borrowers: [source] }));
  assert.equal(doc.borrowers[0].spread_bp, null); assert.equal(doc.borrowers[0].change_5d_bp, null);
  assert.deepEqual(doc.borrowers[0].source_dates, ['2026-11-24', '2026-11-27']);
  assert.equal(appearance(doc.borrowers[0], 'level', doc).main, '220 bp');
  assert.equal(appearance(doc.borrowers[0], 'level', doc).sub, 'Carried composite');
  assert.equal(appearance(doc.borrowers[0], 'level', doc).colour, false);
  assert.equal(appearance(doc.borrowers[0], 'change', doc).main, '—');
  assert.deepEqual(doc.coverage, { total: 1, priced: 0, comparable: 0 });
});

test('feed failure downgrades available current observations to carried and drops comparison coverage', () => {
  const doc = normalizePayload(payload({ module_status: 'feed_unavailable' }));
  assert.equal(doc.borrowers[0].status, 'carried');
  assert.equal(doc.borrowers[0].last_observed_spread_bp, 240);
  assert.equal(doc.borrowers[0].last_observed_date, '2026-11-27');
  assert.equal(doc.borrowers[0].change_5d_bp, null);
  assert.equal(doc.coverage.priced, 0); assert.equal(doc.coverage.comparable, 0);
  assert.equal(appearance(doc.borrowers[0], 'level', doc).colour, false);
});

test('fixed display bands do not rescale to visible borrowers; boundaries and overflow are stable', () => {
  const target = row({ change_5d_bp: 25 });
  const one = normalizePayload(payload({ borrowers: [target] }));
  const many = normalizePayload(payload({ borrowers: [target, row({ id: 'extreme', change_5d_bp: 10000 })] }));
  assert.equal(appearance(one.borrowers[0], 'change', one).background, '#442121');
  assert.equal(appearance(one.borrowers[0], 'change', one).background, appearance(many.borrowers[0], 'change', many).background);
  assert.equal(view(row({ change_5d_bp: 25.1 })).background, '#622A29');
  assert.equal(view(row({ change_5d_bp: 10000 })).background, '#AA403C');
  assert.equal(view(row({ change_5d_bp: 10000 })).main, '+10,000 bp');
  const invalid = normalizePayload(payload({ legend: { change_edges_bp: [100, 50, 25, 10] } }));
  assert.deepEqual(invalid.legend.change_edges_bp, [10, 25, 50, 100]);
});

test('one-day evidence count window remains separate from the five-session price comparison', () => {
  const doc = normalizePayload(payload({ source_methodology_url: 'https://example.com/source-method', borrowers: [row()] }));
  assert.equal(doc.borrowers[0].window.trading_days, 5);
  assert.equal(doc.borrowers[0].window.start, '2026-11-19');
  assert.equal(doc.borrowers[0].evidence_window.trading_days, 1);
  assert.equal(doc.borrowers[0].evidence_window.start, '2026-11-27');
  assert.equal(doc.borrowers[0].eligible_trades, 3);
  assert.equal(doc.source_url, 'https://example.com/source-method');
});

test('missing or invalid observations cannot silently become zeros or comparable marks', () => {
  assert.throws(() => normalizePayload(null), /Invalid/);
  assert.throws(() => normalizePayload({ borrowers: [], module_status: 'unknown' }), /Invalid module/);
  for (const value of [null, undefined, NaN, Infinity, '240']) {
    const doc = normalizePayload(payload({ borrowers: [row({ spread_bp: value })] }));
    assert.equal(doc.borrowers[0].status, 'withheld');
    assert.equal(doc.coverage.priced, 0);
    assert.equal(appearance(doc.borrowers[0], 'level', doc).main, '—');
  }
  const noComparison = normalizePayload(payload({ borrowers: [row({ change_5d_bp: null })] }));
  assert.equal(noComparison.borrowers[0].status, 'insufficient_history');
  assert.equal(noComparison.coverage.priced, 1); assert.equal(noComparison.coverage.comparable, 0);
  const missing = normalizePayload(payload({ borrowers: [row({ status: 'no_eligible_price' })] }));
  assert.equal(missing.borrowers[0].spread_bp, null);
  assert.equal(appearance(missing.borrowers[0], 'change', missing).colour, false);
  const invalidDate = normalizePayload(payload({ borrowers: [row({ observation_date: '2026-02-30' })] }));
  assert.equal(invalidDate.borrowers[0].status, 'withheld');
});


test('private replay disclosure follows the explicit provenance flag without claiming verification', () => {
  const unverified = normalizePayload(payload({ private_research: true, source_provenance_unverified: true }), { allowPrivateResearch: true });
  assert.match(privateNotice(unverified), /source provenance is unverified/);
  const noFlag = normalizePayload(payload({ private_research: true, source_provenance_unverified: false }), { allowPrivateResearch: true });
  assert.equal(privateNotice(noFlag), 'Replayed snapshot; collection is not live.');
  assert.doesNotMatch(privateNotice(noFlag), /verified/);
});

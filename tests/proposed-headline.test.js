// The proposed v0.3 headline (2 Dec 2026): the equal-weighted CoreWeave and Oracle 5-year CDS spread in bp, published
// next to the v0.2 gap for four weekly editions before it replaces it. It never changes the gap or the weekly edition.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require('../headline');
const api = require('../api/_acsi');
const { snapshot } = require('../api/index')._test;

const load = (date) => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'e', date, 'data.js'), 'utf8'), ctx);
  return JSON.parse(JSON.stringify(ctx.window.ACSI_DATA));
};
const quality = { status: 'complete', calculation_eligible: true, available_dates: ['2026-11-30', '2026-12-01'],
  missing_dates: [], invalid_dates: [], error_dates: [] };
const cds = { decoder_version: 'dtcc-attested-v3', source_quality: quality, entities: [
  { id: 'CRWV', series: [{ date: '2026-12-01', bp: 1224, trades: 4, sign_attested: 1 }] },
  { id: 'ORCL', series: [{ date: '2026-12-01', bp: 365, trades: 2 }] }] };
const now = new Date('2026-12-02T12:00:00Z');

test('each v0.2 edition carries the proposed spread; the v0.1 edition, priced from a bond, does not', () => {
  assert.equal(api.computeIndex(load('2026-11-27')).S, (1373 + 373) / 2);
  assert.equal(api.computeIndex(load('2026-11-24')).S, null);
});

test('the live reading carries the spread of the same CDS levels it prices, and the gap is unchanged by it', () => {
  const I = api.computeIndex(load('2026-11-27'));
  const L = core.liveIndex(I, cds, now);
  assert.ok(L, 'live reading available');
  assert.equal(L.S, (1224 + 365) / 2);
  assert.equal(L.spreadText, '795');
  const F1 = (1224 - 500) / 5, F2 = (365 - 100) / 9, F3 = (98 - 90) / 18 * 100;
  assert.ok(Math.abs(L.G - ((F1 + F2 + F3) / 3 - I.A)) < 1e-9);
});

test('the research API publishes the proposed headline next to the official gap and states the gap\'s limits', () => {
  const I = api.computeIndex(load('2026-11-27'));
  const r = snapshot(I, cds, now);
  assert.equal(r.weekly_edition.gap, I.G);
  assert.equal(r.proposed_headline.status, 'proposed');
  assert.equal(r.proposed_headline.unit, 'bp');
  assert.equal(r.proposed_headline.current.spread_bp, 794.5);
  assert.deepEqual(r.proposed_headline.current.components_bp, { CRWV: 1224, ORCL: 365 });
  assert.equal(r.proposed_headline.weekly_edition.spread_bp, 873);
  assert.deepEqual(r.proposed_headline.side_by_side_editions, ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
  assert.ok(r.limitations.some((l) => /no economic unit/.test(l)));
  assert.ok(r.limitations.some((l) => /collapse together/.test(l)));
});

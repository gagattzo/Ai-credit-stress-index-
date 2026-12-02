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

test('each edition carries the proposed spread from sessions of at least three trades; the v0.1 edition does not', () => {
  assert.equal(core.MIN_SPREAD_TRADES, 3);
  // The 27 Nov edition, published before the rule: its CoreWeave input was a one-trade session (24 Nov, 1,373 bp), so
  // the spread takes the qualifying sessions recorded for it: CoreWeave 1,139 bp (23 Nov, 4 trades), Oracle 373 bp (25 Nov, 11).
  const D27 = load('2026-11-27');
  assert.match(D27.inputs.find((r) => r.id === 'F1').shown, /\(1 trade, 24 Nov\)/);
  const cur = api.computeIndex(D27);
  assert.equal(cur.S, (1139 + 373) / 2);
  assert.deepEqual(cur.spreadLevels, { CRWV: { bp: 1139, date: '2026-11-23', trades: 4 }, ORCL: { bp: 373, date: '2026-11-25', trades: 11 } });
  assert.deepEqual(core.editionSpread(D27).levels, cur.spreadLevels);  // browser and server share the rule
  // Another edition published before the rule, with no recorded sessions: a one-trade input does not count.
  const other = structuredClone(D27); other.edition[0].as_of = '2026-11-20';
  assert.equal(api.computeIndex(other).S, null);
  // An edition that records its sessions uses them, and a withheld one says so.
  const rec = structuredClone(D27);
  rec.inputs.find((r) => r.id === 'F1').spread_level = { bp: 1200, date: '2026-11-26', trades: 3 };
  rec.inputs.find((r) => r.id === 'F2').spread_level = { bp: 370, date: '2026-11-26', trades: 5 };
  assert.equal(api.computeIndex(rec).S, 785);
  rec.inputs.find((r) => r.id === 'F1').spread_level = null;
  assert.equal(api.computeIndex(rec).S, null);
  assert.equal(api.computeIndex(load('2026-11-24')).S, null);
});

test('the live spread skips thin sessions, is withheld without a qualifying one, and leaves the gap alone', () => {
  const I = api.computeIndex(load('2026-11-27'));
  // Oracle traded twice on 1 Dec: too thin, and it has no earlier session here, so the spread is withheld.
  const thin = core.liveIndex(I, cds, now);
  assert.ok(thin, 'the gap reading is still available');
  assert.equal(thin.S, null);
  assert.equal(thin.spreadText, '—');
  assert.equal(thin.spread_sources, null);
  const F1 = (1224 - 500) / 5, F2 = (365 - 100) / 9, F3 = (98 - 90) / 18 * 100;
  assert.ok(Math.abs(thin.G - ((F1 + F2 + F3) / 3 - I.A)) < 1e-9);
  // With an earlier qualifying Oracle session the spread uses it, and the gap still uses the latest session.
  const more = structuredClone(cds);
  more.entities[1].series.unshift({ date: '2026-11-30', bp: 361, trades: 9 });
  const L = core.liveIndex(I, more, now);
  assert.equal(L.S, (1224 + 361) / 2);
  assert.equal(L.spreadText, '793');
  assert.deepEqual(L.spread_sources, { ORCL: { date: '2026-11-30', bp: 361, trades: 9 }, CRWV: { date: '2026-12-01', bp: 1224, trades: 4 } });
  assert.ok(Math.abs(L.G - thin.G) < 1e-9);
  // A qualifying session older than the 10-day carry no longer counts.
  assert.equal(core.liveIndex(I, more, new Date('2026-12-11T12:00:00Z')), null);
});

test('the research API publishes the proposed headline, its rule and sources next to the official gap', () => {
  const I = api.computeIndex(load('2026-11-27'));
  const more = structuredClone(cds);
  more.entities[1].series.unshift({ date: '2026-11-30', bp: 361, trades: 9 });
  const r = snapshot(I, more, now);
  assert.equal(r.weekly_edition.gap, I.G);
  assert.equal(r.proposed_headline.status, 'proposed');
  assert.equal(r.proposed_headline.unit, 'bp');
  assert.equal(r.proposed_headline.min_trades_per_session, 3);
  assert.match(r.proposed_headline.definition, /at least 3 eligible trades/);
  assert.equal(r.proposed_headline.current.spread_bp, 792.5);
  assert.deepEqual(r.proposed_headline.current.components_bp, { CRWV: 1224, ORCL: 361 });
  assert.equal(r.proposed_headline.current.withheld_reason, null);
  assert.equal(r.proposed_headline.weekly_edition.spread_bp, 756);
  assert.deepEqual(r.proposed_headline.side_by_side_editions, ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
  const withheld = snapshot(I, cds, now).proposed_headline.current;
  assert.equal(withheld.spread_bp, null);
  assert.match(withheld.withheld_reason, /at least 3 eligible trades/);
  assert.ok(r.limitations.some((l) => /no economic unit/.test(l)));
  assert.ok(r.limitations.some((l) => /collapse together/.test(l)));
  assert.ok(r.limitations.some((l) => /withheld when the gap is not/.test(l)));
});

test('a qualifying session older than 10 days on the reading date withholds the spread, even without trades that day', () => {
  const I = api.computeIndex(load('2026-11-27'));
  const data = { decoder_version: 'dtcc-attested-v3', source_quality: quality, entities: [
    // Friday 4 Dec: neither name trades. CoreWeave's last 3-trade session (23 Nov) is 11 days old; its 3 Dec session had 2.
    { id: 'CRWV', series: [{ date: '2026-11-23', bp: 1139, trades: 4 }, { date: '2026-12-03', bp: 1290, trades: 2 }] },
    { id: 'ORCL', series: [{ date: '2026-11-30', bp: 361, trades: 9 }, { date: '2026-12-03', bp: 352, trades: 7 }] }] };
  const fri = core.liveIndex(I, data, new Date('2026-12-04T23:59:59Z'));
  assert.ok(fri, 'the gap is still published');
  assert.equal(fri.date, '2026-12-03');
  assert.equal(fri.S, null);
  assert.equal(fri.spread_sources, null);
  // On Thursday the same session was 10 days old, and it still counted.
  const thu = core.liveIndex(I, data, new Date('2026-12-03T23:59:59Z'));
  assert.equal(thu.S, (1139 + 352) / 2);
});

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildStressMap, sessions, expectedSession, publicAuthorized } = require('../lib/stress-map');
const calendar = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/bond_calendar.json')));
const now = new Date('2026-11-29T00:00:00Z');
const dates = sessions(calendar, '2026-11-19', '2026-11-27');
function fixture() {
  const universe = [{ id: 'A1', issuer_group: 'Alpha', description: 'Alpha 2030', maturity: '2030-01-01' },
    { id: 'A2', issuer_group: 'Alpha', description: 'Alpha 2031', maturity: '2031-01-01' },
    { id: 'B1', issuer_group: 'Beta', description: 'Beta 2032', maturity: '2032-01-01' }];
  const manifest = { method_version: 'bond-research-v1', as_of: '2026-11-27', expected_session: '2026-11-27',
    basket_size: 3, issuer_count: 2, collection_status: 'complete', collection_verification_status: 'verified_snapshot',
    public_market_data_authorized: true, publication_authorization_status: 'recorded_authorization',
    publication_authorization_sha256: 'a'.repeat(64), publication_authorization_valid_from: '2026-01-01',
    publication_authorization_valid_through: '2026-12-31', publication_blockers: [] };
  const daily = dates.map(date => ({ date, method_version: 'bond-research-v1', status: 'complete_research' }));
  const inputs = dates.flatMap((date, i) => universe.map((b, j) => ({ date, method_version: 'bond-research-v1',
    id: b.id, issuer_group: b.issuer_group, status: 'active', source_date: date, stale_sessions: 0,
    eligible_prints: 3 + j, spread_bp: [100, 200, -50][j] + i * 10,
    publication_eligible: true, market_data_withheld: false, fixed_weight: j < 2 ? .25 : .5 })));
  return { manifest, universe, inputs, daily, calendar, defaultEvents: { events: [] } };
}
const build = (f, o = {}) => buildStressMap(f, { now, ...o });
const at = (f, id, date = '2026-11-27') => f.inputs.find(r => r.id === id && r.date === date);
const alpha = p => p.borrowers[0];
const carry = (f, id, source = '2026-11-25') => {
  const r = at(f, id), origin = at(f, id, source);
  Object.assign(r, { status: 'carried', source_date: source, stale_sessions: dates.indexOf(r.date) - dates.indexOf(source), spread_bp: origin.spread_bp, eligible_prints: origin.eligible_prints });
};

test('five sessions crosses Thanksgiving, not five rows or calendar days', () => {
  assert.deepEqual(dates, ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27']);
  const p = build(fixture());
  assert.equal(alpha(p).spread_bp, 200);
  assert.equal(alpha(p).change_5d_bp, 50);
  assert.equal(alpha(p).comparison_start_date, '2026-11-19');
  assert.equal(alpha(p).status, 'fresh');
  assert.equal(p.coverage.comparable, 2);
});
test('unchanged zero and negative spreads remain legitimate numbers', () => {
  const f = fixture(); for (const r of f.inputs) if (r.id === 'B1') r.spread_bp = -10;
  const b = build(f).borrowers[1]; assert.equal(b.spread_bp, -10); assert.equal(b.change_5d_bp, 0);
});
test('partial missing group never redistributes issue weight', () => {
  const f = fixture(); f.inputs = f.inputs.filter(r => !(r.id === 'A2' && r.date === '2026-11-27'));
  const p = build(f); assert.equal(alpha(p).spread_bp, null); assert.equal(alpha(p).change_5d_bp, null);
  assert.equal(alpha(p).status, 'no_eligible_price'); assert.equal(p.coverage.priced, 1);
});
test('partially carried group is a neutral composite with constituent source dates', () => {
  const f = fixture(); carry(f, 'A2'); const b = alpha(build(f));
  assert.equal(b.status, 'carried'); assert.equal(b.spread_bp, null); assert.equal(b.change_5d_bp, null);
  assert.equal(b.last_observed_spread_bp, 195); assert.equal(b.level_kind, 'carried_composite');
  assert.deepEqual(b.source_dates, ['2026-11-25', '2026-11-27']);
  assert.equal(b.eligible_trades, 3); assert.equal(b.history.at(-1).kind, 'carried');
});
test('missing exact comparison session cannot shorten the five-day window', () => {
  const f = fixture(); f.inputs = f.inputs.filter(r => r.date !== '2026-11-19');
  const b = alpha(build(f)); assert.equal(b.status, 'insufficient_history'); assert.equal(b.spread_bp, 200);
  assert.equal(b.change_5d_bp, null);
});
test('carried comparison endpoint cannot create an apparent five-day change', () => {
  const f = fixture(); at(f, 'A2', '2026-11-19').status = 'missing';
  assert.equal(alpha(build(f)).status, 'insufficient_history');
});
test('history gaps stay missing, including a missing daily row', () => {
  const f = fixture(); f.daily = f.daily.filter(r => r.date !== '2026-11-23');
  const point = alpha(build(f)).history.find(r => r.date === '2026-11-23');
  assert.deepEqual(point, { date: '2026-11-23', kind: 'missing', spread_bp: null });
});
test('Treasury and global default gates cover levels, changes, instruments and history', () => {
  for (const calculation_status of ['missing_treasury', 'default_rule_pending', 'unexpected_source_status']) {
    const f = fixture(); Object.assign(f.daily.at(-1), { status: 'private_replay', calculation_status });
    const p = build(f);
    for (const b of p.borrowers) {
      assert.equal(b.spread_bp, null); assert.equal(b.last_observed_spread_bp, null); assert.equal(b.change_5d_bp, null);
      assert.equal(b.history.at(-1).spread_bp, null); assert.ok(b.instruments.every(i => i.spread_bp === null));
      assert.ok(b.instruments.every(i => i.status === 'withheld'));
    }
  }
});
test('any declared event keeps the current global freeze; future events do not backdate', () => {
  const f = fixture(); f.defaultEvents.events.push({ issuer_group: 'Unrelated legacy registry entry', default_date: '2026-11-27' });
  assert.ok(build(f).borrowers.every(b => b.status === 'withheld'));
  f.defaultEvents.events[0].default_date = '2026-12-01'; assert.equal(alpha(build(f)).status, 'fresh');
});
test('publication withheld removes every numeric mark, including history and instruments', () => {
  const f = fixture(); f.manifest.public_market_data_authorized = false;
  for (const r of f.inputs) r.spread_bp = 123456.789;
  const p = build(f); assert.equal(p.module_status, 'publication_withheld');
  assert.equal(p.coverage.priced, 0); assert.equal(p.coverage.comparable, 0);
  assert.ok(p.borrowers.every(b => b.status === 'withheld'));
  assert.ok(!JSON.stringify(p).includes('123456')); assert.equal(alpha(p).collection_status, 'fresh');
});
test('each source date and both comparison endpoints need authorization', () => {
  const f = fixture(); f.manifest.publication_authorization_valid_from = '2026-11-27';
  assert.equal(alpha(build(f)).status, 'insufficient_history');
  carry(f, 'A2'); const b = alpha(build(f)); assert.equal(b.status, 'withheld');
  assert.equal(b.last_observed_spread_bp, null); assert.equal(b.instruments[1].spread_bp, null);
});
test('per-row publication flags cannot be bypassed by a licensed manifest', () => {
  for (const patch of [{ publication_eligible: false }, { market_data_withheld: true }]) {
    const f = fixture(); Object.assign(at(f, 'A1'), patch);
    assert.equal(alpha(build(f)).status, 'withheld'); assert.equal(alpha(build(f)).spread_bp, null);
  }
});
test('private data requires explicit local opt-in and cannot enter public adapter', () => {
  const f = fixture(); f.manifest.private_candidate = true;
  assert.throws(() => build(f), /private_public_boundary/);
  const p = build(f, { privateResearch: true }); assert.equal(p.private_research, true); assert.equal(alpha(p).spread_bp, 200);
  const publicF = fixture(); assert.throws(() => build(publicF, { privateResearch: true }), /private_public_boundary/);
});
test('authorized private unverified replay remains prominently retrospective', () => {
  const f = fixture(); Object.assign(f.manifest, { private_candidate: true, collection_verification_status: 'unverified',
    collection_status: 'unverified', status: 'private_replay', public_market_data_authorized: false });
  for (const r of f.inputs) { delete r.publication_eligible; r.market_data_withheld = true; }
  const p = build(f, { privateResearch: true }); assert.equal(alpha(p).spread_bp, 200);
  assert.equal(p.source_provenance_unverified, true); assert.match(p.publication_message, /unverified/);
  assert.equal(p.settlement_eligible, false); assert.equal(p.perp_eligible, false);
});
test('duplicates, mismatched method/membership and nonfinite values fail closed', () => {
  for (const mutate of [f => f.inputs.push({...f.inputs[0]}), f => f.inputs[0].issuer_group = 'Other',
    f => f.inputs[0].method_version = 'legacy', f => f.inputs[0].spread_bp = Infinity,
    f => f.inputs[0].fixed_weight = .99, f => f.manifest.basket_size = 99,
    f => f.inputs[0].source_date = '2026-12-01']) {
    const f = fixture(); mutate(f); assert.throws(() => build(f));
  }
});
test('fewer than three eligible prints cannot become a valid group price', () => {
  const f = fixture(); at(f, 'A1').eligible_prints = 2; assert.equal(alpha(build(f)).spread_bp, null);
});
test('clock freshness never changes observation date or turns carry into zero', () => {
  const f = fixture(); const p = build(f, { now: new Date('2026-12-01T00:30:00Z') });
  assert.equal(p.observation_date, '2026-11-27'); assert.equal(p.expected_session, '2026-11-30');
  assert.equal(p.module_status, 'feed_unavailable'); assert.equal(alpha(p).status, 'carried');
  assert.equal(alpha(p).change_5d_bp, null); assert.equal(alpha(p).spread_bp, null);
});
test('public observations cannot publish the same session before the 18:00 New York cutoff', () => {
  const f = fixture();
  assert.throws(() => build(f, { now: new Date('2026-11-27T20:00:00Z') }), /as_of_after_expected_session/);
  assert.throws(() => build(f, { asOf: '2026-11-27', now: new Date('2026-11-27T20:00:00Z') }), /as_of_after_expected_session/);
  assert.equal(alpha(build(f, { now: new Date('2026-11-27T23:00:00Z') })).status, 'fresh');
});
test('future next-weekday public observations fail closed even with valid input rows', () => {
  const f = fixture(); f.manifest.as_of = '2026-11-30';
  f.daily.push({...f.daily.at(-1),date:'2026-11-30'});
  f.inputs.push(...f.inputs.filter(r=>r.date==='2026-11-27').map(r=>({...r,date:'2026-11-30',source_date:'2026-11-30'})));
  assert.throws(() => build(f), /as_of_after_expected_session/);
});
test('explicit private retrospective snapshots keep their selected historical clock', () => {
  const f = fixture(); f.manifest.private_candidate = true;
  const p = build(f, { privateResearch: true, asOf: '2026-11-25', now: new Date('2026-11-25T20:00:00Z') });
  assert.equal(p.historical_snapshot, true); assert.equal(p.observation_date, '2026-11-25');
  assert.equal(alpha(p).spread_bp, 190);
  assert.throws(() => build(f, { privateResearch: true, now: new Date('2026-11-27T20:00:00Z') }), /as_of_after_expected_session/);
});
test('five-session carry cap includes age since each original source', () => {
  const f = fixture(); carry(f, 'A2', '2026-11-19');
  const p = build(f, { now: new Date('2026-12-01T00:30:00Z') });
  assert.equal(alpha(p).status, 'no_eligible_price'); assert.equal(alpha(p).last_observed_spread_bp, null);
  assert.equal(alpha(p).instruments[1].spread_bp, null);
  const fourPlusThree = fixture(); carry(fourPlusThree, 'A2', '2026-11-20');
  const extended = build(fourPlusThree, { now: new Date('2026-12-03T00:30:00Z') });
  assert.equal(alpha(extended).status, 'no_eligible_price');
  assert.equal(alpha(extended).instruments[1].spread_bp, null);
});
test('date validation and expected close respect the verified calendar', () => {
  assert.equal(expectedSession(calendar, new Date('2026-11-27T20:00:00Z')), '2026-11-25');
  assert.equal(expectedSession(calendar, now), '2026-11-27');
  assert.throws(() => sessions(calendar, '2028-01-01', '2028-01-02'));
  assert.equal(publicAuthorized({...fixture().manifest, publication_authorization_valid_from:'2026-02-31'}, '2026-11-27'), false);
});
test('actual repository public data yields 19 real groups and no public prices', () => {
  const read = p => JSON.parse(fs.readFileSync(path.join(__dirname, '..', p)));
  const p = build({manifest:read('data/acsi_bond_manifest.json'), universe:read('config/bond_universe.json'),
    inputs:read('data/acsi_bond_inputs_daily.json'), daily:read('data/acsi_bond_spreads_daily.json'), calendar,
    defaultEvents:read('config/default_events.json')});
  assert.equal(p.borrowers.length, 19); assert.equal(p.coverage.total, 19);
  assert.equal(p.module_status, 'publication_withheld'); assert.equal(p.collection_status, 'unavailable');
  assert.ok(p.borrowers.every(b => b.spread_bp === null && b.change_5d_bp === null));
});
test('public endpoint ignores private request switches and rejects private dataset', async () => {
  const f = fixture(); f.manifest.private_candidate = true; at(f,'A1').spread_bp = 987654.321;
  const files = {'acsi_bond_manifest.json':f.manifest,'bond_universe.json':f.universe,
    'acsi_bond_inputs_daily.json':f.inputs,'acsi_bond_spreads_daily.json':f.daily,'bond_calendar.json':calendar,'default_events.json':f.defaultEvents};
  const context = {module:{exports:{}},__dirname:'/app/api',console:{error(){}},Date,
    require:n=>n==='node:fs'?{readFileSync:p=>JSON.stringify(files[path.basename(p)])}:n==='../lib/stress-map'?require('../lib/stress-map'):require(n)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../api/stress-map.js'),'utf8'),context);
  const res={setHeader(){},status(code){this.code=code;return this;},send(body){this.body=body;}};
  await context.module.exports({query:{privateResearch:true},headers:{'x-private-research':'true'}},res);
  assert.equal(res.code,503); assert.ok(!res.body.includes('987654')); assert.deepEqual(JSON.parse(res.body).borrowers,[]);
});

// The headline is withheld only by source problems that can change the CDS values it uses: the latest completed-session
// level of CoreWeave and of Oracle. Unknown problems, holes in the file history, transport errors and invalid files
// still withhold it; a session not yet published, provisional intraday data and quarantines that cannot reach the
// inputs become notes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../headline');
const api = require('../api/_acsi');
const I = api.computeIndex(require('./fixtures/w48')());
const now = new Date('2026-11-28T12:00:00Z');
const impact = (over = {}) => ({ CRWV: { latest_execution_date: '2026-11-18', invalid_execution_dates: 0 },
  ORCL: { latest_execution_date: '2026-11-03', invalid_execution_dates: 0 },
  META: { latest_execution_date: '2026-11-27', invalid_execution_dates: 0 }, ...over });
const partial = (reasons, extra = {}) => ({ status: 'partial', calculation_eligible: false, reasons,
  available_dates: ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25'], missing_dates: [],
  invalid_dates: [], error_dates: [], lifecycle: { status: 'partial', input_impact: impact() }, ...extra });
const cds = (q, over = {}) => ({ decoder_version: 'dtcc-attested-v3', source_quality: q, entities: [
  { id: 'CRWV', series: over.CRWV || [{ date: '2026-11-24', bp: 1373, trades: 1, sign_attested: 1 }] },
  { id: 'ORCL', series: over.ORCL || [{ date: '2026-11-25', bp: 373, trades: 4 }] }] });
const codes = (r) => r.reasons.map((x) => x.code);
const noteCodes = (r) => r.notes.map((x) => x.code);

test('a quarantine executed before the levels in use, or on another name, does not withhold the headline', () => {
  const r = core.availability(I, cds(partial(['lifecycle_quarantine'])), now);
  assert.equal(r.calculation_eligible, true, JSON.stringify(r.reasons));
  assert.deepEqual(noteCodes(r), ['lifecycle_quarantine_outside_inputs']);
  assert.ok(core.liveIndex(I, cds(partial(['lifecycle_quarantine'])), now));
});

test('a quarantine on or after an input level date withholds the headline, naming that input', () => {
  for (const [over, input] of [[{ CRWV: { latest_execution_date: '2026-11-24', invalid_execution_dates: 0 } }, 'CRWV'],
    [{ ORCL: { latest_execution_date: '2026-11-26', invalid_execution_dates: 0 } }, 'ORCL'],
    [{ UNIDENTIFIED: { latest_execution_date: '2026-11-25', invalid_execution_dates: 0 } }, 'ORCL'],
    [{ CRWV: { latest_execution_date: '2026-10-01', invalid_execution_dates: 1 } }, 'CRWV']]) {
    const q = partial(['lifecycle_quarantine'], { lifecycle: { status: 'partial', input_impact: impact(over) } });
    const r = core.availability(I, cds(q), now);
    assert.equal(r.calculation_eligible, false);
    assert.ok(r.reasons.some((x) => x.code === 'lifecycle_affects_input' && x.input === input), JSON.stringify(r.reasons));
    assert.equal(core.liveIndex(I, cds(q), now), null);
  }
});

test('a quarantine without impact detail, an unknown flag or a non-partial status fails closed', () => {
  for (const q of [partial(['lifecycle_quarantine'], { lifecycle: { status: 'partial' } }),
    partial(['lifecycle_quarantine', 'source_hash_conflict']), partial([]), { status: 'partial', calculation_eligible: false },
    { ...partial(['requested_file_unavailable']), missing_dates: undefined }, { ...partial(['lifecycle_quarantine']), status: 'invalid' },
    { ...partial(['lifecycle_quarantine']), available_dates: [] }]) {
    const r = core.availability(I, cds(q), now);
    assert.deepEqual(codes(r), ['source_incomplete'], JSON.stringify(q));
  }
});

test('a session not yet published is a note; a hole before the latest published file withholds', () => {
  const pending = core.availability(I, cds(partial(['requested_file_unavailable'], { missing_dates: ['2026-11-26', '2026-11-27'] })), now);
  assert.equal(pending.calculation_eligible, true); assert.deepEqual(noteCodes(pending), ['current_session_pending']);
  const hole = core.availability(I, cds(partial(['requested_file_unavailable'], { missing_dates: ['2026-11-20'] })), now);
  assert.deepEqual(codes(hole), ['source_gap']);
  // Publication lag covers at most two weekdays after the latest file; three is an outage.
  const outage = core.availability(I, cds(partial(['requested_file_unavailable'], { missing_dates: ['2026-11-26', '2026-11-27', '2026-11-30'] })), now);
  assert.deepEqual(codes(outage), ['source_stale']);
});

test('days read from intraday slices are not published files, so they do not turn a pending day into a hole', () => {
  const q = partial(['requested_file_unavailable', 'intraday_provisional'], {
    available_dates: ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'], missing_dates: ['2026-11-26', '2026-11-27'] });
  const d = cds(q); d.intraday = [{ date: '2026-11-26', files: 40 }, { date: '2026-11-27', files: 12 }];
  const r = core.availability(I, d, now);
  assert.equal(r.calculation_eligible, true, JSON.stringify(r.reasons));
  assert.deepEqual(noteCodes(r), ['current_session_pending', 'intraday_excluded']);
});

test('transport errors and invalid files still withhold the headline', () => {
  assert.deepEqual(codes(core.availability(I, cds(partial(['source_transport_error'])), now)), ['source_incomplete']);
  assert.deepEqual(codes(core.availability(I, cds(partial(['invalid_source_file'])), now)), ['source_incomplete']);
});

test('intraday levels never price the headline; the latest completed session does', () => {
  const series = { CRWV: [{ date: '2026-11-24', bp: 1373, trades: 1 }, { date: '2026-11-27', bp: 300, trades: 1, intraday: true }],
    ORCL: [{ date: '2026-11-25', bp: 373, trades: 4 }, { date: '2026-11-27', bp: 900, trades: 1, intraday: true }] };
  const q = partial(['intraday_provisional']);
  const r = core.availability(I, cds(q, series), now);
  assert.equal(r.calculation_eligible, true); assert.deepEqual(noteCodes(r), ['intraday_excluded']);
  const L = core.liveIndex(I, cds(q, series), now);
  assert.deepEqual(L.source_dates, { CRWV: '2026-11-24', ORCL: '2026-11-25' });
  assert.ok(L.pts.chart.every((p) => p.date !== '2026-11-27'));
  // An intraday-only input has no completed-session price.
  const only = core.availability(I, cds(q, { CRWV: [{ date: '2026-11-27', bp: 1300, trades: 1, intraday: true }] }), now);
  assert.ok(only.reasons.some((x) => x.code === 'no_unambiguous_price' && x.input === 'CRWV'));
});

test('a complete source behaves as before', () => {
  const r = core.availability(I, cds({ status: 'complete', calculation_eligible: true }), now);
  assert.equal(r.calculation_eligible, true); assert.deepEqual(r.notes, []);
});

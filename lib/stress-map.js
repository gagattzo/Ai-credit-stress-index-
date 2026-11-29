'use strict';

// A descriptive research view of the existing fixed bond universe, never a fixing.
const METHOD = 'stress-map-research-v1';
const SOURCE_METHOD = 'bond-research-v1';
const DAY = 86400000;
const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const rounded = value => Math.round((value + Number.EPSILON) * 10) / 10;
const assert = (condition, code) => { if (!condition) throw new Error(code); };

function sessions(calendar, start, end) {
  assert(calendar && isDay(calendar.valid_from) && isDay(calendar.valid_through), 'invalid_calendar');
  assert(isDay(start) && isDay(end) && start <= end && start >= calendar.valid_from && end <= calendar.valid_through, 'calendar_out_of_range');
  const closed = new Set(calendar.closed_dates || []), opened = new Set(calendar.open_overrides || []);
  assert([...closed, ...opened].every(isDay), 'invalid_calendar_dates');
  const out = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += DAY) {
    const d = new Date(t), day = d.toISOString().slice(0, 10);
    if (opened.has(day) || (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !closed.has(day))) out.push(day);
  }
  return out;
}

function expectedSession(calendar, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(p => [p.type, p.value]));
  const local = `${parts.year}-${parts.month}-${parts.day}`;
  const end = new Date(Date.parse(local) - (Number(parts.hour) < 18 ? DAY : 0)).toISOString().slice(0, 10);
  const start = new Date(Date.parse(end) - 14 * DAY).toISOString().slice(0, 10);
  const list = sessions(calendar, start < calendar.valid_from ? calendar.valid_from : start, end);
  assert(list.length, 'no_expected_session');
  return list.at(-1);
}

function publicAuthorized(manifest, ...days) {
  return manifest.private_candidate !== true && manifest.public_market_data_authorized === true &&
    manifest.collection_verification_status === 'verified_snapshot' &&
    manifest.publication_authorization_status === 'recorded_authorization' &&
    Array.isArray(manifest.publication_blockers) && manifest.publication_blockers.length === 0 &&
    /^[0-9a-f]{64}$/.test(manifest.publication_authorization_sha256 || '') &&
    isDay(manifest.publication_authorization_valid_from) && isDay(manifest.publication_authorization_valid_through) &&
    manifest.publication_authorization_valid_from <= manifest.publication_authorization_valid_through &&
    days.length > 0 && days.every(d => isDay(d) && manifest.publication_authorization_valid_from <= d && d <= manifest.publication_authorization_valid_through);
}

function unavailablePayload() {
  return { illustrative: false, module_status: 'feed_unavailable', method_version: METHOD,
    source_method_version: SOURCE_METHOD, observation_date: null, last_published_date: null,
    last_checked: null, collection_status: 'unavailable', publication_message: 'Bond research observations are unavailable.',
    benchmark_label: 'Reported-yield spread over same-date interpolated Treasury par yield (research proxy)',
    coverage: { total: 0, priced: 0, comparable: 0 }, legend: legend(), segments: [], borrowers: [],
    trading_dates: [], settlement_eligible: false, perp_eligible: false };
}
function legend() { return { change_edges_bp: [10, 25, 50, 100], level_edges_bp: [150, 300, 600, 1000, 1500], provisional: true }; }

function buildStressMap({ manifest, universe, inputs, daily, calendar, defaultEvents = { events: [] } }, options = {}) {
  assert(manifest && manifest.method_version === SOURCE_METHOD, 'source_method_mismatch');
  const privateResearch = options.privateResearch === true;
  assert(privateResearch ? manifest.private_candidate === true : manifest.private_candidate !== true, 'private_public_boundary');
  assert(Array.isArray(universe) && universe.length > 0 && Array.isArray(inputs) && Array.isArray(daily), 'invalid_dataset');
  const asOf = options.asOf || manifest.as_of || manifest.source_market_date;
  assert(isDay(asOf), 'invalid_as_of');
  assert(!isDay(manifest.as_of) || asOf <= manifest.as_of, 'future_as_of');
  const dates = sessions(calendar, calendar.valid_from, asOf);
  assert(dates.at(-1) === asOf, 'as_of_not_session');
  const positions = new Map(dates.map((day, i) => [day, i]));
  const comparator = dates.at(-6) || null;
  const historyDates = dates.slice(-30);
  const events = Array.isArray(defaultEvents) ? defaultEvents : defaultEvents.events;
  assert(Array.isArray(events) && events.every(e => isDay(e.default_date)), 'invalid_default_registry');
  const ids = new Map(), groups = new Map();
  for (const b of universe) {
    assert(typeof b.id === 'string' && b.id && typeof b.issuer_group === 'string' && b.issuer_group && !ids.has(b.id), 'invalid_universe_membership');
    ids.set(b.id, b);
    if (!groups.has(b.issuer_group)) groups.set(b.issuer_group, []);
    groups.get(b.issuer_group).push(b);
  }
  if (manifest.basket_size !== undefined) assert(manifest.basket_size === ids.size, 'basket_size_mismatch');
  if (manifest.issuer_count !== undefined) assert(manifest.issuer_count === groups.size, 'issuer_count_mismatch');
  const inputByDate = new Map(), dailyByDate = new Map();
  for (const r of daily) {
    assert(isDay(r.date) && r.method_version === SOURCE_METHOD && !dailyByDate.has(r.date), 'invalid_daily_history');
    dailyByDate.set(r.date, r);
  }
  for (const r of inputs) {
    assert(isDay(r.date) && r.method_version === SOURCE_METHOD && ids.has(r.id) &&
      ids.get(r.id).issuer_group === r.issuer_group && ['active', 'carried', 'missing', 'stale'].includes(r.status), 'invalid_input_membership');
    assert(r.spread_bp == null || finite(r.spread_bp), 'invalid_numeric_input');
    assert(r.source_date == null || (isDay(r.source_date) && r.source_date <= r.date), 'invalid_source_date');
    if (r.fixed_weight !== undefined) assert(finite(r.fixed_weight) && Math.abs(r.fixed_weight - 1 / groups.size / groups.get(r.issuer_group).length) < 1e-10, 'fixed_weight_mismatch');
    if (!inputByDate.has(r.date)) inputByDate.set(r.date, new Map());
    const rows = inputByDate.get(r.date);
    assert(!rows.has(r.id), 'duplicate_input');
    rows.set(r.id, r);
  }
  assert(inputByDate.has(asOf) && dailyByDate.has(asOf), 'as_of_data_missing');
  // Retained dates are checked against the same verified calendar, not inferred from input rows.
  for (const day of new Set([...inputByDate.keys(), ...dailyByDate.keys()])) {
    assert(day <= asOf ? positions.has(day) : sessions(calendar, day, day).length === 1, 'input_not_session');
  }
  // Only an explicitly requested private retrospective replay may choose its own
  // observation clock. Public data cannot advertise a session before its close.
  const snapshot = privateResearch && options.asOf !== undefined;
  const expected = snapshot ? asOf : expectedSession(calendar, options.now || new Date());
  assert(snapshot || asOf <= expected, 'as_of_after_expected_session');
  const late = !snapshot && expected > asOf;
  const currentAge = late ? sessions(calendar, asOf, expected).length - 1 : 0;
  const collectionFailure = /error|failed|unavailable|paused/.test(String(manifest.collection_status || '')) ||
    /collection_error|collection_unavailable/.test(String(manifest.status || ''));
  const feedUnavailable = collectionFailure || late;
  const rights = privateResearch || publicAuthorized(manifest, asOf);
  const calculationStatus = day => dailyByDate.get(day)?.calculation_status || dailyByDate.get(day)?.status;
  const defaultOn = day => events.some(e => e.default_date <= day) || calculationStatus(day) === 'default_rule_pending';
  const blockedDay = day => !['complete_research', 'incomplete_coverage'].includes(calculationStatus(day)) || defaultOn(day);
  const rowAllowed = (r, day) => privateResearch || (r.publication_eligible === true && r.market_data_withheld !== true && publicAuthorized(manifest, day, r.source_date));

  function rowState(r, day) {
    if (!r || r.status === 'missing' || r.status === 'stale') return 'missing';
    if (!positions.has(r.source_date)) return 'missing';
    const elapsed = positions.get(day) - positions.get(r.source_date);
    if (!Number.isInteger(elapsed) || elapsed < 0 || elapsed > 5 ||
      !Number.isInteger(r.eligible_prints) || r.eligible_prints < 3 ||
      (r.stale_sessions !== undefined && r.stale_sessions !== elapsed)) return 'missing';
    if (r.status === 'active' && elapsed !== 0) return 'missing';
    if (r.status === 'carried' && elapsed === 0) return 'missing';
    return elapsed === 0 ? 'observed' : 'carried';
  }
  function groupPoint(bonds, day) {
    const rows = bonds.map(b => inputByDate.get(day)?.get(b.id));
    const states = rows.map(r => rowState(r, day));
    const collection = states.includes('missing') ? 'no_eligible_price' : states.includes('carried') ? 'carried' : 'fresh';
    const unavailable = blockedDay(day) || collection === 'no_eligible_price';
    const authorized = rows.every(r => r && rowAllowed(r, day));
    const number = !unavailable && authorized && rows.every(r => finite(r.spread_bp));
    return { rows, states, collection, authorized, kind: number ? (collection === 'fresh' ? 'observed' : 'carried') : 'missing',
      value: number ? rows.reduce((sum, r) => sum + r.spread_bp, 0) / bonds.length : null,
      sources: [...new Set(rows.map(r => r?.source_date).filter(isDay))].sort() };
  }
  const borrowers = [];
  for (const [group, bonds] of groups) {
    const current = groupPoint(bonds, asOf), previous = comparator ? groupPoint(bonds, comparator) : null;
    const expired = r => !r?.source_date || (positions.get(asOf) - positions.get(r.source_date) + currentAge) > 5;
    const currentExpired = current.rows.some(expired);
    const isCurrent = rights && current.kind === 'observed' && !feedUnavailable;
    const isComparable = isCurrent && previous?.kind === 'observed';
    let status = !rights || defaultOn(asOf) || (!current.authorized && current.collection !== 'no_eligible_price') ? 'withheld' :
      isComparable ? 'fresh' : isCurrent ? 'insufficient_history' :
      current.value !== null && currentAge <= 5 ? 'carried' : 'no_eligible_price';
    if (currentExpired) status = 'no_eligible_price';
    // Publication-withheld always wins, including when historical inputs carry a numeric sentinel.
    if (!rights) status = 'withheld';
    const numeric = rights && status !== 'withheld';
    const history = historyDates.map(day => {
      const point = groupPoint(bonds, day);
      return { date: day, kind: rights ? point.kind : 'missing', spread_bp: rights && point.value !== null ? rounded(point.value) : null };
    });
    const reason = !rights ? 'Market values are withheld pending publication authorization.' : defaultOn(asOf) ?
      'Declared default: research values are withheld pending an approved recovery rule.' : status === 'withheld' ?
      'Source authorization does not cover all contributing observations.' : blockedDay(asOf) ?
      'The dated Treasury curve or daily calculation is unavailable.' : null;
    const sourceDates = current.sources;
    borrowers.push({ id: group, display_name: group, segment_id: 'research', status,
      collection_status: current.collection, spread_bp: numeric && isCurrent ? rounded(current.value) : null,
      last_observed_spread_bp: numeric && status === 'carried' ? rounded(current.value) : null,
      change_5d_bp: numeric && isComparable ? rounded(current.value - previous.value) : null,
      observation_date: isCurrent ? asOf : null, last_observed_date: sourceDates[0] || null,
      comparison_start_date: numeric && isComparable ? comparator : null,
      source_dates: sourceDates, level_kind: status === 'carried' ? 'carried_composite' : 'observed',
      withheld_reason: reason, bonds_count: current.states.filter(s => s !== 'missing').length,
      eligible_trades: current.rows.reduce((sum, r, i) => sum + (current.states[i] === 'observed' ? r.eligible_prints : 0), 0),
      evidence_window: { start: asOf, end: asOf, trading_days: 1 },
      window: { start: comparator || asOf, end: asOf, trading_days: 5 },
      instruments_total: bonds.length, history,
      instruments: bonds.map((b, i) => {
        const r = current.rows[i], state = current.states[i];
        const show = rights && !blockedDay(asOf) && state !== 'missing' && r && rowAllowed(r, asOf) && finite(r.spread_bp) && !expired(r);
        return { id: b.id, description: b.description || b.id,
          maturity_year: Number((b.maturity || b.maturity_date || '').slice(0, 4)) || null,
          spread_bp: show ? rounded(r.spread_bp) : null, observation_date: r?.source_date || null,
          status: !rights || blockedDay(asOf) || (r && state !== 'missing' && !rowAllowed(r, asOf)) ? 'withheld' :
            state === 'missing' || expired(r) ? 'no_eligible_trade' : state === 'carried' || feedUnavailable ? 'carried' : 'eligible',
          status_note: !rights ? 'Publication withheld' : blockedDay(asOf) ? 'Daily source or calculation gate blocks this value' : state === 'missing' ? 'No complete eligible observation' :
            `${r.eligible_prints} eligible prints on ${r.source_date}` };
      })
    });
  }
  const provenanceUnverified = privateResearch && manifest.collection_verification_status !== 'verified_snapshot';
  return { illustrative: false, private_research: privateResearch, source_provenance_unverified: provenanceUnverified,
    point_in_time_history_verified: false, module_status: !rights ? 'publication_withheld' : feedUnavailable ? 'feed_unavailable' : borrowers.length ? 'ok' : 'empty',
    method_version: METHOD, source_method_version: SOURCE_METHOD, observation_date: asOf,
    expected_session: expected, historical_snapshot: snapshot,
    last_published_date: privateResearch ? null : (isDay(manifest.latest_complete_date) ? manifest.latest_complete_date : null),
    last_checked: manifest.last_collection_attempt_at || manifest.updated_at || manifest.generated_at || null,
    collection_status: feedUnavailable ? 'unavailable' : manifest.collection_status || 'unknown',
    calculation_status: calculationStatus(asOf),
    publication_message: !rights ? 'Market values are withheld pending publication authorization. Collection statuses remain visible.' :
      provenanceUnverified ? 'Private retrospective research. Source provenance and point-in-time history are unverified.' :
      privateResearch ? 'Private retrospective research; not a settlement reference.' : '',
    benchmark_label: 'Reported-yield spread over same-date interpolated Treasury par yield (research proxy)',
    coverage: { total: groups.size, priced: borrowers.filter(b => b.spread_bp !== null).length,
      comparable: borrowers.filter(b => b.change_5d_bp !== null).length,
      fresh_collected: borrowers.filter(b => b.collection_status === 'fresh').length,
      carried_collected: borrowers.filter(b => b.collection_status === 'carried').length },
    legend: legend(), trading_dates: historyDates, segments: [{ id: 'research', label: 'Research borrowers' }],
    borrowers, settlement_eligible: false, perp_eligible: false,
    methodology_url: '/docs/stress-map-research-v1.md', source_methodology_url: '/docs/bond-research-v1.md' };
}

module.exports = { buildStressMap, expectedSession, publicAuthorized, sessions, unavailablePayload, METHOD, SOURCE_METHOD };

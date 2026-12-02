// Machine-readable research status. A request-time calculation is never a frozen fixing.
const { loadData, computeIndex } = require('./_acsi');
const { liveIndex, availability, MIN_SPREAD_TRADES } = require('../headline');
const cdsHandler = require('./cds');

function snapshot(edition, cds, now = new Date()) {
  const quality = availability(edition, cds, now);
  const current = liveIndex(edition, cds, now);
  return {
    schema_version: 'aistress-research-status-v1',
    computed_at: now.toISOString(),
    status: current ? 'research' : 'unavailable',
    current: current ? {
      observation_date: current.date, method_version: current.method,
      decoder_version: current.decoder_version, credit_score: current.F,
      gpu_score: current.A, gap: current.G, source_dates: current.source_dates,
      freshness: current.freshness,
    } : null,
    weekly_edition: { observation_date: edition.asOf, method_version: edition.method,
      credit_score: edition.F, gpu_score: edition.A, gap: edition.G },
    proposed_headline: {
      method_version: 'v0.3', status: 'proposed', unit: 'bp',
      definition: 'Equal-weighted average of the CoreWeave and Oracle 5-year CDS spreads. Each name\'s level is its latest completed DTCC session with at least ' + MIN_SPREAD_TRADES + ' eligible trades, at most 10 days old; a thinner session does not set it, and with no qualifying session the spread is withheld. GPU rents are published beside it in dollars per hour and are not subtracted.',
      min_trades_per_session: MIN_SPREAD_TRADES,
      current: current ? { observation_date: current.date, spread_bp: current.S,
        components_bp: current.spread_sources ? { CRWV: current.spread_sources.CRWV.bp, ORCL: current.spread_sources.ORCL.bp } : null,
        sources: current.spread_sources,
        withheld_reason: current.S === null ? 'A name has no session with at least ' + MIN_SPREAD_TRADES + ' eligible trades in the last 10 days.' : null } : null,
      weekly_edition: { observation_date: edition.asOf, spread_bp: edition.S, sources: edition.spreadLevels },
      side_by_side_editions: ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'],
      replaces_gap_from: 'first weekly edition of January 2027',
    },
    quality,
    source_quality: cds && cds.source_quality || { status: 'unavailable' },
    fixing: null,
    mutable_research_series: true,
    institutional_use_eligible: false,
    settlement_eligible: false,
    limitations: ['Request-time observations can be revised by later source reports.',
      'The v0.2 gap compares debt stress with GPU stress. It is not a measure of total risk and stays near zero if both collapse together.',
      'The two halves are scored on hand-picked 0-100 scales, so their difference has no economic unit.',
      'Between weekly editions GPU rents and loan prices are held, so daily moves in the gap are credit moves.',
      'The debt side is 5-year CDS; the GPU side is short-term rental indexes, and 5-year contracts on new chips trade far below on-demand rates.',
      'CoreWeave, a thinly traded name, drives most of both the gap and the proposed credit spread.',
      'The proposed spread needs a session of at least 3 trades for each name within 10 days, so it can be withheld when the gap is not.',
      'Research data and a simplified CDS model have not passed independent benchmark validation.',
      'A derivative needs an approved default, correction, stale-price and oracle policy.'],
  };
}

module.exports = async (req, res) => {
  let cds = null;
  const capture = { setHeader() {}, status() { return this; },
    send(body) { cds = typeof body === 'string' ? JSON.parse(body) : body; } };
  try { await cdsHandler(req,capture); } catch (_) { /* availability explains unavailable data */ }
  const result = snapshot(computeIndex(loadData()),cds);
  res.setHeader('content-type','application/json; charset=utf-8');
  res.setHeader('cache-control','public, s-maxage=120');
  res.setHeader('access-control-allow-origin','*');
  res.status(result.current ? 200 : 503).send(JSON.stringify(result));
};
module.exports._test = { snapshot };

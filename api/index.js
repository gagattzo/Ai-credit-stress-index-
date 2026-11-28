// Machine-readable research status. A request-time calculation is never a frozen fixing.
const { loadData, computeIndex } = require('./_acsi');
const { liveIndex, availability } = require('../headline');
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
    quality,
    source_quality: cds && cds.source_quality || { status: 'unavailable' },
    fixing: null,
    mutable_research_series: true,
    institutional_use_eligible: false,
    settlement_eligible: false,
    limitations: ['Request-time observations can be revised by later source reports.',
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

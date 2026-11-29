// Hourly persisted public GPU quotes. Reading this endpoint never changes observation dates.
const fs = require('node:fs');
const path = require('node:path');
const SNAPSHOT_URL = 'https://raw.githubusercontent.com/gagattzo/Ai-credit-stress-index-/gpu-observations/data/gpu/latest.json';
const MAX_AGE_MS = 120 * 60000;

function prepareSnapshot(input, now = Date.now()) {
  if (input?.schema_version !== 1 || input.method !== 'gpu-list-research-v1' || !Array.isArray(input.rows) || input.rows.length !== 12 || !Array.isArray(input.shadow)) {
    throw new Error('invalid GPU snapshot schema');
  }
  const j = JSON.parse(JSON.stringify(input));
  const age = now - Date.parse(j.checked_at);
  const stale = !Number.isFinite(age) || age > MAX_AGE_MS || age < -60000;
  j.delivery_status = stale ? 'stale' : 'current';
  j.snapshot_age_minutes = Number.isFinite(age) ? Math.max(0, Math.round(age / 60000)) : null;
  j.rows.forEach(row => {
    const priceAge = now - Date.parse(row.observed_at);
    row.fresh = row.quality === 'observed' && Number.isFinite(priceAge) && priceAge >= -60000 && priceAge <= MAX_AGE_MS && !stale;
    if (!row.fresh) row.changes = { '1d': null, '7d': null, '30d': null };
  });
  j.shadow.forEach(basket => {
    const complete = Object.keys(basket.weights).every(id => j.rows.some(row => row.id === id && row.fresh));
    if (!complete && basket.latest) {
      basket.latest.price_index = null;
      basket.latest.price_stress_pct = null;
    }
  });
  j.index_weight = 0;
  j.settlement_eligible = false;
  return j;
}

module.exports = async function handler(req, res) {
  let input, deliverySource = 'history_branch', readError = false;
  try {
    const response = await fetch(SNAPSHOT_URL, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('history unavailable');
    input = await response.json();
    prepareSnapshot(input);
  } catch {
    readError = true;
    deliverySource = 'deployment_snapshot';
    try { input = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'gpu', 'latest.json'), 'utf8')); }
    catch { input = null; }
  }
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=60');
  try {
    const result = prepareSnapshot(input);
    result.delivery_source = deliverySource;
    result.history_read_error = readError;
    res.status(200).send(JSON.stringify(result));
  } catch {
    res.status(503).send(JSON.stringify({ status: 'unavailable', rows: [], index_weight: 0, settlement_eligible: false }));
  }
};
module.exports.prepareSnapshot = prepareSnapshot;

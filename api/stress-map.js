'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildStressMap, unavailablePayload } = require('../lib/stress-map');

module.exports = async (_req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=60');
  try {
    const read = file => JSON.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
    // No query, environment variable or request header can select private research.
    const payload = buildStressMap({
      manifest: read('data/acsi_bond_manifest.json'),
      universe: read('config/bond_universe.json'),
      inputs: read('data/acsi_bond_inputs_daily.json'),
      daily: read('data/acsi_bond_spreads_daily.json'),
      calendar: read('config/bond_calendar.json'),
      defaultEvents: read('config/default_events.json')
    }, { privateResearch: false, now: new Date() });
    res.status(200).send(JSON.stringify(payload));
  } catch (error) {
    console.error('Stress map unavailable:', error.message);
    res.status(503).send(JSON.stringify(unavailablePayload()));
  }
};

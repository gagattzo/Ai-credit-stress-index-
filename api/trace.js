const fs = require('fs');
const path = require('path');

module.exports = async (req, res) => {
  try {
    const dailyPath = path.join(__dirname, '..', 'data', 'acsi_bond_spreads_daily.json');
    const univPath = path.join(__dirname, '..', 'data', 'acsi_bond_universe_latest.json');
    const daily = JSON.parse(fs.readFileSync(dailyPath, 'utf8'));
    const universe = JSON.parse(fs.readFileSync(univPath, 'utf8'));
    
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.setHeader('access-control-allow-origin', '*');
    res.status(200).send(JSON.stringify({
      updated: new Date().toISOString(),
      daily: daily,
      universe: universe
    }));
  } catch (err) {
    res.status(500).send(JSON.stringify({ error: err.message }));
  }
};

// GET /api/situation-room
// The snapshot the design C comparison page (/situation-room/) renders: the latest session and the weekly stress map
// embedded in beta.aistress.si, plus its public daily series, so both front ends show the same numbers.
const { snapshot } = require('../situation-room/snapshot');

module.exports = async (req, res) => {
  try {
    const body = await snapshot();
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.end(body);
  } catch (e) {
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify({ error: String((e && e.message) || e) }));
  }
};

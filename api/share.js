// GET /s/<stamp> (rewritten to /api/share?id=<stamp>) -> a tiny page whose link preview is the
// live share card, then sends people on to the index. Each stamp is a new URL, so X, LinkedIn
// and Telegram fetch a fresh card instead of a cached one.
const { loadData, computeIndex, liveIndex, getLiveContext, esc, baseUrl } = require('./_acsi');

module.exports = async (req, res) => {
  const base = baseUrl(req);
  const id = String((req.query && req.query.id) || '').replace(/[^0-9A-Za-z-]/g, '').slice(0, 32) || 'latest';
  let title = 'AI Credit Stress Index';
  let desc = 'The AI credit spread: what it costs to insure CoreWeave and Oracle debt for five years, from DTCC’s public swap tape, with GPU rents beside it. Weekly, with live CDS and crowd odds.';
  try {
    const I = computeIndex(loadData());
    const live = await getLiveContext(baseUrl(req));
    const L = liveIndex(I, live.cds);
    const bp = (v) => Math.round(v).toLocaleString('en-US') + ' bp';
    // The proposed v0.3 headline leads; the v0.2 gap stays the official reading until January.
    title = L && Number.isFinite(L.S) ? 'AI credit spread: ' + bp(L.S) + ' · CDS as of ' + L.date
      : L ? 'AI Credit Stress Index: research gap ' + L.gapText + ' · CDS as of ' + L.date + ' (spread withheld)'
      : Number.isFinite(I.S) ? 'AI credit spread: ' + bp(I.S) + ' · weekly ' + I.asOf
      : 'AI Credit Stress Index: ' + I.gapText + ' · weekly ' + I.asOf;
    const official = I.G === null ? '—' : (I.G >= 0 ? '+' : '−') + Math.abs(I.G).toFixed(1);
    const offText = 'The official reading until January is the v0.2 stress gap of the ' + I.asOf + ' weekly edition, ' + official + '.';
    desc = L && L.spread_sources ? 'CoreWeave and Oracle five-year CDS, equal-weighted (proposed method v0.3): Oracle ' + L.spread_sources.ORCL.date + ' (' + L.spread_sources.ORCL.trades + ' trades), CoreWeave ' + L.spread_sources.CRWV.date + ' (' + L.spread_sources.CRWV.trades + ' trades). ' + offText
      : L ? 'The proposed v0.3 spread is withheld: a name has no CDS session of 3 or more trades in 10 days. ' + offText
      : 'Current CDS update unavailable. Frozen weekly edition ' + I.asOf + ', method ' + I.method + (Number.isFinite(I.S) ? '; proposed v0.3 spread ' + bp(I.S) : '') + '.';

  } catch (e) { /* keep the generic text */ }
  const page = base + '/s/' + id;
  const img = base + '/api/og?release=20261202-spread&v=' + encodeURIComponent(id);
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>' + esc(title) + '</title>'
    + '<meta name="description" content="' + esc(desc) + '">'
    + '<meta property="og:type" content="website">'
    + '<meta property="og:site_name" content="AI Credit Stress Index">'
    + '<meta property="og:title" content="' + esc(title) + '">'
    + '<meta property="og:description" content="' + esc(desc) + '">'
    + '<meta property="og:url" content="' + esc(page) + '">'
    + '<meta property="og:image" content="' + esc(img) + '">'
    + '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">'
    + '<meta name="twitter:card" content="summary_large_image">'
    + '<meta name="twitter:title" content="' + esc(title) + '">'
    + '<meta name="twitter:description" content="' + esc(desc) + '">'
    + '<meta name="twitter:image" content="' + esc(img) + '">'
    + '<link rel="canonical" href="' + esc(base) + '/">'
    + '<meta http-equiv="refresh" content="0; url=/">'
    + '<style>body{background:#09090a;color:#c4c4ca;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}a{color:#ededef}</style>'
    + '</head><body><p>Opening the <a href="/">AI Credit Stress Index</a>…</p>'
    + '<script>location.replace("/")</script></body></html>';
  res.statusCode = 200;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'public, s-maxage=60');
  res.end(html);
};

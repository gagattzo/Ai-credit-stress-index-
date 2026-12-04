// AICS comparison build: serves design C wired to the same live data as Bartek's site.
// The data comes from the snapshot his page already renders, so both pages always show the same session.
const http = require('http');
const fs = require('fs');
const path = require('path');

const SRC = (process.env.SRC || 'https://beta.aistress.si').replace(/\/$/, '');
const PORT = Number(process.env.PORT || 7860);
const TTL = 60 * 1000;
let cache = { t: 0, body: null, err: null };

function objAt(s, key) {
  const k = s.indexOf(key);
  if (k < 0) throw new Error('missing ' + key);
  const start = s.indexOf('{', k + key.length);
  let depth = 0, ins = false, esc = false;
  for (let n = start; n < s.length; n++) {
    const ch = s[n];
    if (ins) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') ins = false; continue; }
    if (ch === '"') ins = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return JSON.parse(s.slice(start, n + 1)); }
  }
  throw new Error('unterminated ' + key);
}

async function snapshot() {
  if (cache.body && Date.now() - cache.t < TTL) return cache.body;
  const ua = { headers: { 'user-agent': 'aics-compare/1.0 (+design comparison build)' } };
  const [pageRes, seriesRes] = await Promise.all([fetch(SRC + '/', ua), fetch(SRC + '/api/series?from=2026-06-25', ua)]);
  if (!pageRes.ok) throw new Error('page ' + pageRes.status);
  if (!seriesRes.ok) throw new Error('series ' + seriesRes.status);
  const html = await pageRes.text();
  const series = await seriesRes.json();
  const rsc = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => JSON.parse('"' + m[1] + '"')).join('');
  const latest = objAt(rsc, '"latest":');
  const heatmap = objAt(rsc, '"heatmap":');
  const body = JSON.stringify({ fetched_at: new Date().toISOString(), source: SRC, latest, heatmap, series });
  cache = { t: Date.now(), body, err: null };
  return body;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/snapshot') {
      const body = await snapshot();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=30' });
      return res.end(body);
    }
    if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(__dirname, 'public', path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
    if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(e && e.message || e), source: SRC }));
  }
}).listen(PORT, () => console.log('aics-compare on :' + PORT + ' reading ' + SRC));

// AICS comparison build: design C on the same live data as beta.aistress.si, for any Node 20+ host.
// On Vercel the same page is served at /situation-room/ and its data by api/situation-room.js.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { snapshot, SRC } = require('./snapshot');

const PORT = Number(process.env.PORT || 7860);
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/favicon.svg': 'favicon.svg' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/situation-room(?=\/|$)/, '') || '/';
  if (p === '/api/situation-room' || p === '/api/snapshot') {
    try {
      const body = await snapshot();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=30' });
      res.end(body);
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: String((e && e.message) || e), source: SRC }));
    }
    return;
  }
  if (p === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  const f = FILES[p];
  if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)], 'cache-control': 'no-cache' });
  fs.createReadStream(path.join(__dirname, f)).pipe(res);
}).listen(PORT, () => console.log('situation room on :' + PORT + ', reading ' + SRC));

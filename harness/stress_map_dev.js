#!/usr/bin/env node
'use strict';
// Public-only local preview. There is deliberately no route to private_data/ or design/.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const publicFiles = new Set(['index.html', 'data.js', 'headline.js', 'manual.html', 'bdc.html', 'lab.html',
  'assets/stress-map.js', 'assets/stress-map.css', 'assets/stress-map-init.js', 'docs/stress-map-research-v1.md', 'docs/bond-research-v1.md']);
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.md':'text/plain; charset=utf-8'};
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/__stress-map-qa') {
    // One explicit synthetic UI fixture, never a directory or market-data route.
    try {
      const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/stress-map-browser.html'));
      res.writeHead(200, {'content-type':'text/html; charset=utf-8', 'cache-control':'no-store'});
      res.end(fixture);
    } catch (_) {res.writeHead(404); res.end('QA fixture unavailable');}
    return;
  }
  if (pathname === '/api/stress-map') {
    try {
      delete require.cache[require.resolve('../api/stress-map')];
      res.status = code => {res.statusCode = code; return res;};
      res.send = body => res.end(body);
      res.json = body => res.end(JSON.stringify(body));
      await require('../api/stress-map')(req, res);
    } catch (_) {res.writeHead(503, {'content-type':'application/json'}); res.end(JSON.stringify({error:'Research data unavailable'}));}
    return;
  }
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!publicFiles.has(name)) {res.writeHead(404); res.end('Not found'); return;}
  try {
    const bytes = fs.readFileSync(path.join(ROOT, name));
    res.writeHead(200, {'content-type':mime[path.extname(name)] || 'application/octet-stream', 'cache-control':'no-store'});
    res.end(bytes);
  } catch (_) {res.writeHead(404); res.end('Not found');}
});
const option = name => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};
const port = Number(option('--port') || process.env.PORT || 3000);
const host = option('--host') || '0.0.0.0';
server.listen(port, host, () => console.log(`Public research preview ready on port ${port}`));

'use strict';
// Reads the same data beta.aistress.si renders: the latest session and the weekly stress map embedded in its page,
// plus its public daily series. Shared by server.js (any Node 20+ host) and api/situation-room.js (Vercel).
const SRC = (process.env.SRC || 'https://beta.aistress.si').replace(/\/$/, '');
const TTL = 60 * 1000;
const HEADERS = { 'user-agent': 'aics-compare/1.0 (+design comparison build)' };
let cache = { t: 0, body: null };

function objAt(s, key) {
  const k = s.indexOf(key);
  if (k < 0) throw new Error('missing ' + key + ' on ' + SRC);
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

async function get(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(url + ' returned ' + r.status);
  return r;
}

async function snapshot() {
  if (cache.body && Date.now() - cache.t < TTL) return cache.body;
  const [html, series] = await Promise.all([get(SRC + '/').then((r) => r.text()), get(SRC + '/api/series?from=2026-06-25').then((r) => r.json())]);
  const rsc = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => JSON.parse('"' + m[1] + '"')).join('');
  const body = JSON.stringify({ fetched_at: new Date().toISOString(), source: SRC, latest: objAt(rsc, '"latest":'), heatmap: objAt(rsc, '"heatmap":'), series });
  cache = { t: Date.now(), body };
  return body;
}

module.exports = { snapshot, SRC };

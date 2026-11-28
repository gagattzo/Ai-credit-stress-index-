// Shared helpers for the share card and share pages (files starting with "_" are not routes).
// The index arithmetic mirrors index.html exactly. The weekly edition of 24 Nov 2026 is method v0.1 (scores stop at
// 100 at the distress line); the live index is method v0.2 from 27 Nov 2026 (no ceiling, floor still 0).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DAY = 864e5;
let DATA = null;

function loadData() {
  if (DATA) return DATA;
  const src = fs.readFileSync(path.join(__dirname, '..', 'data.js'), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx, { timeout: 1000 });
  DATA = ctx.window.ACSI_DATA;
  return DATA;
}

const band = (s) => (s < 25 ? 'Calm' : s < 50 ? 'Elevated' : s < 75 ? 'Stressed' : 'Distressed');

function computeIndex(D) {
  const ED = D.edition[0];
  const asOf = new Date(ED.as_of + 'T00:00:00Z');
  const loans = D.loan_prints.filter((l) => (asOf - new Date(l.date + 'T00:00:00Z')) / DAY <= 56)
    .map((l) => Number(l.price)).sort((a, b) => a - b);
  const n = loans.length;
  const loanMedian = n === 0 ? null : n % 2 ? loans[(n - 1) / 2] : (loans[n / 2 - 1] + loans[n / 2]) / 2;
  const loanDate = D.loan_prints.filter((l) => (asOf - new Date(l.date + 'T00:00:00Z')) / DAY <= 56).map((l) => l.date).sort().pop() || null;

  const scores = D.inputs.map((r) => {
    let raw = r.raw === null || r.raw === undefined || r.raw === '' ? null : Number(r.raw);
    let obs = r.obs_date;
    if (r.id === 'F3') { raw = loanMedian; obs = loanDate; }
    const calm = Number(r.calm), distress = Number(r.distress);
    const age = obs ? Math.round((asOf - new Date(obs + 'T00:00:00Z')) / DAY) : null;
    const excluded = raw === null || age === null || age > Number(r.window_days);
    const open = raw === null ? null : Math.max(0, (100 * (raw - calm)) / (distress - calm));
    const s = open === null ? null : Math.min(100, open);
    return { id: r.id, side: r.side, score: s, open, excluded };
  });
  const live = (side) => scores.filter((r) => r.side === side && !r.excluded);
  const mean = (a) => a.reduce((t, r) => t + r.score, 0) / a.length;
  const fin = live('financing'), ast = live('asset');
  const F = fin.length >= 2 ? mean(fin) : null;
  const A = ast.some((r) => r.id === 'A1') ? mean(ast) : null;
  const G = F !== null && A !== null ? F - A : null;
  const dead = Number(ED.dead_band);
  const state = G === null ? 'Insufficient data' : G >= dead ? 'Stress sits in the debt' : G <= -dead ? 'Stress sits in the GPUs' : 'Aligned';
  const r0 = (v) => (v === null ? null : Math.round(v));
  const signed = (v) => (v === null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v));
  return {
    asOf: ED.as_of, method: ED.method, label: ED.label,
    F, A, G, Fi: r0(F), Ai: r0(A), Gi: r0(G), gapText: signed(r0(G)),
    Fb: F === null ? 'Insufficient data' : band(F), Ab: A === null ? 'Insufficient data' : band(A), state,
    fin, dead, inputs: D.inputs,
  };
}

// ACSI Live, as on the page: method v0.2, re-priced with the latest DTCC 5Y CDS levels. F2 takes Oracle's; F1 takes
// CoreWeave's. No ceiling: past the distress line a score keeps rising. Loans and GPU rents hold at the edition.
// Also returns the same day on v0.1 (capped at 100) and v0.2 on the edition date, so changes compare like with like.
// Returns null when there is nothing to re-price.
function liveIndex(I, cds, trace) {
  if (!cds || !Array.isArray(cds.entities) || I.A === null || !I.fin || I.fin.length < 2) return null;
  const ent = (id) => cds.entities.find((e) => e.id === id && e.latest);
  const o = ent('ORCL');
  const tLatest = trace && trace.daily && trace.daily.length ? trace.daily[trace.daily.length - 1] : null;
  if (!o) return null;
  const sc = (id, raw, cap) => { const r = I.inputs.find((x) => x.id === id); const calm = Number(r.calm), dis = Number(r.distress); const v = Math.max(0, (100 * (raw - calm)) / (dis - calm)); return cap ? Math.min(100, v) : v; };
  const at = (e, d) => { let v = null; if (e && e.series) e.series.forEach((p) => { if (p.date <= d) v = p; }); return v; };
  const traceAt = (d) => { let v = null; if (trace && trace.daily) trace.daily.forEach((p) => { if (p.date <= d) v = p; }); return v; };
  
  const calc = (po, pc_trace, cap) => {
    const s = I.fin.map((r) => (r.id === 'F1' && pc_trace ? sc('F1', pc_trace.g_spread_issuer_capped_bp, cap) : r.id === 'F2' && po ? sc('F2', po.bp, cap) : cap ? r.score : r.open));
    const F = s.reduce((t, v) => t + v, 0) / s.length; return { F, G: F - I.A };
  };
  
  const now = calc(o.latest, tLatest, false), v01 = calc(o.latest, tLatest, true);
  const ref = calc(at(o, I.asOf), traceAt(I.asOf), false);
  const one = (v) => (v >= 0.05 ? '+' : v <= -0.05 ? '\u2212' : '') + Math.abs(v).toFixed(1);
  const G = now.G, F = now.F;
  const state = G >= I.dead ? 'Stress sits in the debt' : G <= -I.dead ? 'Stress sits in the GPUs' : 'Aligned';
  return { method: 'v0.2', F, A: I.A, G, gapText: one(G), v01G: v01.G, v01Text: one(v01.G), refG: ref.G, refText: one(ref.G),
    closeText: one(I.G), Fb: band(F), state, date: [o.latest.date, tLatest ? tLatest.date : null].filter(Boolean).sort().pop() };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (iso) => { const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };

// Live context for the card, read from this deployment's own cached endpoints. Never required.
// Kept short: X's crawler gives up on slow images, so a fast card beats a complete one.
async function getLiveContext(base, ms = 1800) {
  const get = async (p) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try { const r = await fetch(base + p, { signal: ctrl.signal }); return r.ok ? await r.json() : null; }
    catch (e) { return null; } finally { clearTimeout(t); }
  };
  const [live, cds, trace] = await Promise.all([get('/api/live'), get('/api/cds'), get('/api/trace')]);
  const out = { updated: null, items: [] };
  const m0 = live && live.polymarket && live.polymarket.markets && live.polymarket.markets[0];
  if (m0 && typeof m0.yes === 'number') {
    out.items.push({ k: 'odds', label: 'CRWV bankruptcy odds ' + String(m0.deadline || '').slice(0, 4), long: 'CoreWeave bankruptcy odds by end-' + String(m0.deadline || '').slice(0, 4) + ' (Polymarket)', value: Math.round(m0.yes * 100) + '%' });
    out.updated = live.updated;
  }
  const ent = (id) => cds && Array.isArray(cds.entities) ? cds.entities.find((e) => e.id === id && e.latest) : null;
  const fmtBp = (v) => Math.round(v).toLocaleString('en-US') + ' bp';
  const oc = ent('ORCL');
  if (trace && trace.daily && trace.daily.length) {
    const latest = trace.daily[trace.daily.length - 1];
    out.items.push({ k: 'trace', label: 'AI Infra G-Spread', long: '24-Bond AI Infra G-Spread (Issuer-Capped) ' + latest.g_spread_issuer_capped_bp + ' bp', value: latest.g_spread_issuer_capped_bp + ' bp' });
    if (!out.updated) out.updated = trace.updated;
  }
  if (oc) out.items.push({ k: 'orcl', label: 'ORCL 5Y CDS', long: 'Oracle 5Y CDS ' + fmtBp(oc.latest.bp) + ' (' + fmtDay(oc.latest.date) + ')', value: fmtBp(oc.latest.bp) });
  if (!out.updated && cds) out.updated = cds.updated;
  out.cds = cds;
  out.trace = trace;
  return out;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function baseUrl(req) {
  if (process.env.ACSI_BASE) return process.env.ACSI_BASE.replace(/\/$/, '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'aistress.si').split(',')[0].trim();
  return (/^(localhost|127\.)/.test(host) ? 'http://' : 'https://') + host;
}

module.exports = { loadData, computeIndex, liveIndex, getLiveContext, fmtDay, esc, baseUrl, MON };

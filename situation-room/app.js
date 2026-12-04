'use strict';
// ---------------------------------------------------------------------------
// Tiny runtime for the design canvas template format (sc-for, sc-if, {{ holes }}),
// so design C runs as a normal web page on live data.
// ---------------------------------------------------------------------------
class DCLogic {
  constructor(props) { this.props = props || {}; this.state = {}; }
  setState(p) { this.state = Object.assign({}, this.state, typeof p === 'function' ? p(this.state) : p); schedule(); }
  forceUpdate() { schedule(); }
}
const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
function lookup(path, scope) {
  const p = path.trim();
  if (p === 'true') return true;
  if (p === 'false') return false;
  if (p === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(p)) return Number(p);
  let v = scope;
  for (const seg of p.split('.')) { if (v == null) return undefined; v = v[seg]; }
  return v;
}
const interp = (s, scope) => s.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });
function renderNode(node, scope, parent) {
  if (node.nodeType === 3) { const t = node.nodeValue; parent.appendChild(document.createTextNode(t.indexOf('{{') >= 0 ? interp(t, scope) : t)); return; }
  if (node.nodeType !== 1) return;
  const tag = node.localName;
  if (tag === 'sc-for') {
    const list = lookup((node.getAttribute('list') || '').replace(/[{}]/g, ''), scope) || [];
    const as = node.getAttribute('as') || 'item';
    list.forEach((item, i) => { const s = Object.create(scope); s[as] = item; s.$index = i; node.childNodes.forEach((ch) => renderNode(ch, s, parent)); });
    return;
  }
  if (tag === 'sc-if') {
    if (lookup((node.getAttribute('value') || '').replace(/[{}]/g, ''), scope)) node.childNodes.forEach((ch) => renderNode(ch, scope, parent));
    return;
  }
  const el = document.createElementNS(node.namespaceURI, tag);
  for (const a of node.attributes) {
    const name = a.name, raw = a.value;
    if (name.startsWith('hint-')) continue;
    const whole = raw.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);
    if (whole) {
      const v = lookup(whole[1], scope);
      if (name.startsWith('on')) { if (typeof v === 'function') el.addEventListener(name.slice(2).toLowerCase(), v); continue; }
      if (name.startsWith('aria-')) { el.setAttribute(name, String(!!v === v ? v : v == null ? false : v)); continue; }
      if (v === false || v == null) continue;
      el.setAttribute(name, v === true ? '' : String(v));
    } else el.setAttribute(name, raw.indexOf('{{') >= 0 ? interp(raw, scope) : raw);
  }
  node.childNodes.forEach((ch) => renderNode(ch, scope, el));
  parent.appendChild(el);
}
let comp = null, pending = false;
function render() {
  pending = false;
  if (!window.SNAP || !comp) return;
  const vals = comp.renderVals();
  const frag = document.createDocumentFragment();
  document.getElementById('tpl').content.childNodes.forEach((ch) => renderNode(ch, vals, frag));
  document.getElementById('root').replaceChildren(frag);
}
function schedule() { if (!pending) { pending = true; requestAnimationFrame(render); } }

// ---------------------------------------------------------------------------
// Design C, live: every number comes from the snapshot Bartek's page renders.
// ---------------------------------------------------------------------------
class Component extends DCLogic {
  renderVals() {
    const S = window.SNAP, L = S.latest, HM = S.heatmap, SE = S.series;
    const st = this.state || {};
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fmt = (n) => String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const sgn = (n, dp) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(dp == null ? 0 : dp);
    const f2 = (v) => v.toFixed(2);
    const r1 = (v) => Math.round(v * 10) / 10;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const UP = '#FFA455', DN = '#7EB0FF', FLAT = '#A9B4C4';
    const tone = (n) => (n > 0 ? UP : n < 0 ? DN : FLAT);
    const dirA = (n) => (n > 0 ? '↑' : n < 0 ? '↓' : '→');
    const seg = (on) => ({ bg: on ? '#E6EBF2' : 'transparent', fg: on ? '#0B0E13' : '#A9B4C4' });
    const lab = (iso) => (+iso.slice(8, 10)) + ' ' + MON[+iso.slice(5, 7) - 1];
    const LAB = (iso) => lab(iso).toUpperCase();
    const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
    const ICON = {
      H: 'M3 3h18v5H3z M3 9.5h18v5H3z M3 16h18v5H3z M7 5.5h.01 M7 12h.01 M7 18.5h.01 M11 5.5h6 M11 12h6 M11 18.5h6',
      C: 'M7 7h10v10H7z M10 10h4v4h-4z M9.5 3v4 M14.5 3v4 M9.5 17v4 M14.5 17v4 M3 9.5h4 M3 14.5h4 M17 9.5h4 M17 14.5h4',
      N: 'M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z M13.5 11l-3 4h3.5l-2.5 4',
      B: 'M12 3a9 9 0 1 0 .01 0z M12 8a4 4 0 1 0 .01 0z M12 12h.01',
      X: 'M3 3h5v5H3z M9.5 3h5v5h-5z M16 3h5v5h-5z M3 9.5h5v5H3z M9.5 9.5h5v5h-5z M16 9.5h5v5h-5z M3 16h5v5H3z M9.5 16h5v5h-5z M16 16h5v5h-5z'
    };
    const ICOL = { H: '#6FA8FF', C: '#E3E8F1', N: '#FFA455', B: '#A9B4C4', X: '#FFA455' };
    const rowK = (r) => (r === 0 ? 'X' : r <= 5 ? 'H' : r <= 8 ? 'C' : r === 9 ? 'N' : 'B');
    const spark = (a, w, h) => {
      const v = a.filter((x) => x != null), lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
      return a.map((x, i) => (i * w / Math.max(1, a.length - 1)).toFixed(1) + ',' + (h - 2 - (x - lo) / ((hi - lo) || 1) * (h - 4)).toFixed(1)).join(' ');
    };
    const showSweep = this.props.sweep ?? true;
    const etFmt = (iso) => {
      const d = new Date(iso);
      const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
      const g = (t) => (p.find((x) => x.type === t) || {}).value || '';
      return g('day') + ' ' + g('month') + ' ' + g('hour') + ':' + g('minute') + ' ET';
    };

    // ----- daily series -----
    const sessions = SE.sessions, N = sessions.length;
    const DD = { i: SE.index, b: SE.benchmark, p: SE.premium, h: SE.groups.hyperscalers, c: SE.groups.chips, n: SE.groups.neocloud, st: SE.state.map((s) => (s === 'firm' ? 'f' : 'i')) };
    const v = L.index.value, d1 = L.index.change, bench = L.benchmark.value, first = DD.i[0], b0 = DD.b[0];
    const ratio = v / bench, ratio0 = first / b0, ratioTxt = ratio.toFixed(1) + '×';
    const hiV = Math.max.apply(null, DD.i), loV = Math.min.apply(null, DD.i), kHigh = DD.i.lastIndexOf(hiV);
    const year = L.session.slice(0, 4);
    const partialCount = DD.st.filter((s) => s === 'i').length, backCount = SE.back.filter(Boolean).length;
    const firstLive = SE.back.indexOf(false);
    const kRoll = SE.series.indexOf(2);
    const view = st.view || 'level', range = st.range || 'All', tbl = !!st.tbl;
    const minus = (iso, mth) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - mth); return d.toISOString().slice(0, 10); };
    const cut = range === '1M' ? minus(sessions[N - 1], 1) : range === '3M' ? minus(sessions[N - 1], 3) : '0000';
    let s0 = 0;
    while (s0 < N - 1 && sessions[s0] < cut) s0++;
    const len = N - s0;
    const X = (k) => (k - s0) / Math.max(1, len - 1) * 600;
    let series, Y, grid = [], tldr;
    if (view === 'groups') {
      series = [['Hyperscalers', DD.h, '#6FA8FF', 'none', '2'], ['Chips', DD.c, '#E3E8F1', 'none', '2'], ['Neocloud', DD.n, '#FFA455', 'none', '2.5']];
      const vv = [].concat(DD.h.slice(s0), DD.c.slice(s0), DD.n.slice(s0));
      const lo = Math.log10(Math.min.apply(null, vv) * 0.85), hi = Math.log10(Math.max.apply(null, vv) * 1.15);
      Y = (x) => 140 - (Math.log10(x) - lo) / (hi - lo) * 140;
      grid = [25, 50, 100, 200, 500, 1000, 2000].filter((g) => Math.log10(g) > lo && Math.log10(g) < hi);
      tldr = 'Neocloud (CoreWeave) sits an order of magnitude above the hyperscalers and chipmakers. Log scale.';
    } else if (view === 'premium') {
      series = [['IG premium', DD.p, '#FFA455', 'none', '2.75']];
      const hi = Math.ceil((Math.max.apply(null, DD.p.slice(s0)) + 8) / 20) * 20;
      Y = (x) => 140 - x / hi * 140;
      for (let g = 20; g < hi; g += 20) grid.push(g);
      tldr = 'What the index’s investment-grade names pay above CDX IG: ' + sgn(DD.p[0]) + ' bp in June, ' + sgn(DD.p[N - 1]) + ' bp now.';
    } else {
      series = [['AI CDS', DD.i, '#FFA455', 'none', '2.75'], ['CDX IG', DD.b, '#A9B4C4', '5 4', '2']];
      const vv = DD.i.slice(s0).concat(DD.b.slice(s0));
      const lo = Math.max(0, Math.floor((Math.min.apply(null, vv) - 10) / 25) * 25), hi = Math.ceil((Math.max.apply(null, vv) + 10) / 25) * 25;
      Y = (x) => 140 - (x - lo) / (hi - lo) * 140;
      for (let g = lo + 25; g < hi; g += 25) grid.push(g);
      tldr = 'AI credit has pulled away from investment grade: ' + ratio0.toFixed(1) + '× CDX IG in June, ' + ratioTxt + ' now.';
    }
    const lines = series.map((s) => ({
      name: s[0], color: s[2], dash: s[3], width: s[4], legendStyle: s[3] === 'none' ? 'solid' : 'dashed',
      pts: s[1].slice(s0).map((x, j) => X(s0 + j).toFixed(1) + ',' + Y(x).toFixed(1)).join(' '),
      lastTxt: fmt(s[1][N - 1]) + (s[0] === 'IG premium' ? ' bp' : ''),
      top: (Y(s[1][N - 1]) / 140 * 100).toFixed(2) + '%'
    }));
    let partial = '';
    for (let k = s0; k < N; k++) if (DD.st[k] === 'i') partial += 'M' + X(k).toFixed(1) + ' 133V140';
    const gridPath = grid.map((g) => 'M0 ' + Y(g).toFixed(1) + 'H600').join('');

    // ----- stress map (weekly, with week to date) -----
    const ORDER = ['ai_cds', 'microsoft', 'alphabet', 'amazon', 'meta', 'oracle', 'nvidia', 'broadcom', 'amd', 'coreweave', 'cdx_ig'];
    const WKS = HM.weeks, NW = WKS.length, nowIdx = WKS[NW - 1].partial ? NW - 1 : -1, lastCol = NW - 1;
    const WK = WKS.map((w) => lab(w.end));
    const rows = ORDER.map((id) => HM.rows.find((r) => r.id === id));
    const SM = rows.map((r, ri) => [ri === 0 ? 'AI CDS' : r.name, r.cells.map((c, k) => (c.z == null || c.state === 'no_history' ? null : [c.z, c.from_bp, c.to_bp, c.move_bp, c.move_pct, c.usual_pct, c.traded, c.sessions, (WKS[k].roll ? 1 : 0) | (c.estimated ? 2 : 0)]))]);
    const cellAt = (r, k) => SM[r][1][k];
    const widerIn = (k) => { let n = 0; for (let r = 1; r <= 9; r++) { const c = cellAt(r, k); if (c && c[3] > 0) n++; } return n; };
    const maxZIn = (k) => { let best = null; for (let r = 1; r <= 9; r++) { const c = cellAt(r, k); if (c && (!best || Math.abs(c[0]) > Math.abs(best[1][0]))) best = [r, c]; } return best; };
    let kBig = -1;
    SM[0][1].forEach((c, k) => { if (c && k !== nowIdx && (kBig < 0 || c[0] > SM[0][1][kBig][0])) kBig = k; });
    const bigTop = maxZIn(kBig);
    const sr = st.r == null ? (bigTop ? bigTop[0] : 0) : st.r, sc = st.c == null ? kBig : st.c, mtbl = !!st.mtbl;
    const HEADS = { 1: 'HYPERSCALERS', 6: 'CHIPS', 9: 'NEOCLOUD', 10: 'BENCHMARK' };
    const HK = { 1: 'H', 6: 'C', 9: 'N', 10: 'B' };
    const HATCH = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 5px)';
    const pal = (c) => {
      if (!c) return ['#121821', '#8B97A8', 'inset 0 0 0 1px #253042'];
      const a = Math.abs(c[0]), up = c[0] > 0;
      if (a < 1) return ['#1A2230', '#8B97A8', 'none'];
      if (a < 1.5) return up ? ['#4A2A12', '#FFE2CC', 'none'] : ['#15305E', '#D6E5FF', 'none'];
      if (a < 2) return up ? ['#8A4314', '#FFF0E4', 'none'] : ['#1F4FA8', '#EEF4FF', 'none'];
      if (a < 3) return up ? ['#D2641D', '#1A0A00', '0 0 10px rgba(255,120,40,0.35)'] : ['#3F78E0', '#050B1A', '0 0 10px rgba(80,140,255,0.35)'];
      return up ? ['#FFA455', '#1A0A00', '0 0 18px rgba(255,150,70,0.6)'] : ['#8DB8FF', '#050B1A', '0 0 18px rgba(120,170,255,0.6)'];
    };
    const wkLong = (c) => (c === nowIdx ? 'week to date' : 'week to ' + WK[c] + ' ' + WKS[c].end.slice(0, 4));
    const ses = (r, c) => (r === 0 ? 'firm on ' : 'traded ') + c[6] + ' of ' + c[7] + ' sessions';
    const mapRows = SM.map((row, r) => ({
      head: HEADS[r] || '', hasHead: !!HEADS[r], label: row[0],
      icon: ICON[HK[r]] || '', iconColor: ICOL[HK[r]] || '#A9B4C4',
      weight: r === 0 || r === sr ? '700' : '500', color: r === sr ? '#FFFFFF' : r === 0 ? '#E6EBF2' : '#C9D1DE',
      mark: r === sr ? '▸ ' : '',
      pickRow: () => this.setState({ r: r }),
      cells: row[1].map((c, k) => {
        const p = pal(c), a = c ? Math.abs(c[0]) : 0, sel = r === sr && k === sc;
        return {
          bg: p[0], fg: p[1], txt: a >= 2 ? a.toFixed(1) : '',
          hatch: c && (c[8] & 2) ? HATCH : 'none',
          sh: sel ? '0 0 0 2px #0B0E13, 0 0 0 4px #FFFFFF' : (k === sc ? 'inset 0 0 0 1px rgba(143,184,246,0.5)' : p[2]),
          aria: row[0] + ', ' + wkLong(k) + ': ' + (c ? fmt(c[1]) + ' to ' + fmt(c[2]) + ' bp, ' + a.toFixed(1) + ' times its usual week' : 'no usual week yet'),
          on: sel,
          pick: () => this.setState({ r: r, c: k })
        };
      })
    }));
    const wkDays = WKS.map((w, k) => ({ t: k === nowIdx ? 'now' : (w.roll ? WK[k].split(' ')[0] + 'R' : WK[k].split(' ')[0]), color: k === sc ? '#FFFFFF' : (w.roll || k === nowIdx ? '#FFA455' : '#8B97A8'), weight: k === sc ? '700' : '500' }));
    const months = [];
    WKS.forEach((w, k) => {
      if (k === nowIdx) { months.push({ t: 'NOW', col: k + 2, span: 1, color: '#FFA455' }); return; }
      const t = MON[+w.end.slice(5, 7) - 1].toUpperCase(), last = months[months.length - 1];
      if (last && last.t === t) last.span++; else months.push({ t: t, col: k + 2, span: 1, color: '#8B97A8' });
    });
    const mtblRows = SM.map((row) => {
      const c = row[1][sc];
      return c ? { name: row[0], lv: fmt(c[1]) + ' → ' + fmt(c[2]), chg: sgn(c[3]) + ' bp, ' + sgn(c[4], 1) + '%', z: Math.abs(c[0]).toFixed(1) + '×', u: '±' + c[5].toFixed(1) + '%', ses: c[6] + ' of ' + c[7] + ((c[8] & 2) ? ' · est.' : '') + ((c[8] & 1) ? ' · roll' : ''), color: Math.abs(c[0]) < 1 ? '#C9D1DE' : c[0] > 0 ? UP : DN }
        : { name: row[0], lv: '—', chg: '—', z: '—', u: '—', ses: 'no usual week yet', color: '#8B97A8' };
    });
    const wtdCol = nowIdx >= 0 ? nowIdx : lastCol;
    const wtdWiderN = widerIn(wtdCol), wtdTop = maxZIn(wtdCol);

    // ----- entities: the index, the nine names, the benchmark -----
    const MEM = {};
    L.members.forEach((m) => { MEM[m.name] = m; });
    const NAMES = ['Microsoft', 'Alphabet', 'Amazon', 'Meta', 'Oracle', 'Nvidia', 'Broadcom', 'AMD', 'CoreWeave'];
    const TICK = { Microsoft: 'MSFT', Alphabet: 'GOOGL', Amazon: 'AMZN', Meta: 'META', Oracle: 'ORCL', Nvidia: 'NVDA', Broadcom: 'AVGO', AMD: 'AMD', CoreWeave: 'CRWV' };
    const GK = { hyperscalers: 'H', chips: 'C', neocloud: 'N' };
    const KIND = { H: 'HYPERSCALER', C: 'CHIPS', N: 'NEOCLOUD · HIGH YIELD, POINTS UPFRONT' };
    const total = r1(L.move.end - L.move.start);
    const ENT = [['X', 'AI CDS index', 'INDEX · ' + L.members.length + ' NAMES, EQUALLY WEIGHTED', v, d1, L.trades, total]]
      .concat(NAMES.map((n) => { const m = MEM[n] || { value: 0, change: 0, prints: 0, contribution: 0, group: 'hyperscalers' }; const g = GK[m.group] || 'H'; return [g, n, KIND[g], m.value, m.change, m.prints, m.contribution]; }))
      .concat([['B', 'CDX IG', 'BENCHMARK · INVESTMENT GRADE', bench, L.benchmark.change, null, null]]);
    const T = ['AICDS'].concat(NAMES.map((n) => TICK[n])).concat(['CDX IG']);
    const e = ENT[sr];
    const cell = cellAt(sr, sc), za = cell ? Math.abs(cell[0]) : 0, up = !!cell && cell[0] > 0;
    const rd = cell ? {
      week: wkLong(sc).toUpperCase(),
      z: za.toFixed(1) + '×', zSub: 'its usual week, ' + (za < 1 ? 'within the normal range' : up ? 'wider (pricier to insure)' : 'tighter (cheaper to insure)'),
      color: za < 1 ? '#E6EBF2' : up ? UP : DN,
      glow: za >= 2 ? (up ? '0 0 24px rgba(255,150,70,0.5)' : '0 0 24px rgba(120,170,255,0.5)') : 'none',
      lv: fmt(cell[1]) + ' → ' + fmt(cell[2]) + ' bp', chg: sgn(cell[3]) + ' bp, ' + sgn(cell[4], 1) + '%', u: '±' + cell[5].toFixed(1) + '%', ses: ses(sr, cell),
      hasNote: !!(cell[8] & 3), note: (cell[8] & 1 ? 'Excludes the roll. ' : '') + (cell[8] & 2 ? 'Mostly estimated.' : ''),
      plain: SM[sr][0] + (cell[3] >= 0 ? ' got ' + (za < 1 ? 'a little pricier' : 'pricier') : ' got ' + (za < 1 ? 'a little cheaper' : 'cheaper')) + ' to insure: ' + sgn(cell[4], 1) + '% in a week, ' + za.toFixed(1) + ' times a normal week’s move.'
    } : {
      week: wkLong(sc).toUpperCase(), z: '—', zSub: 'no usual week yet: too little history', color: '#8B97A8', glow: 'none',
      lv: '—', chg: '—', u: '—', ses: '—', hasNote: false, note: '', plain: 'The first weeks of the series have no usual week to compare against.'
    };
    const wv = [];
    SM[sr][1].forEach((c, k) => { if (c) wv.push([k, c[2]]); });
    const wlo = Math.min.apply(null, wv.map((x) => x[1])), whi = Math.max.apply(null, wv.map((x) => x[1]));
    const wy = (x) => 27 - (x - wlo) / ((whi - wlo) || 1) * 24;
    const wkPts = wv.map((x) => f2(x[0] / Math.max(1, NW - 1) * 100) + ',' + f2(wy(x[1]))).join(' ');

    // ----- names by level -----
    const byLevel = NAMES.map((n, i) => [i + 1, MEM[n] ? MEM[n].value : 0]).sort((a, b) => b[1] - a[1]);
    const widest = ENT[byLevel[0][0]], tightest = ENT[byLevel[byLevel.length - 1][0]];
    const mult = Math.round(widest[3] / Math.max(1, tightest[3]));

    // ----- radar (log scale: 30 bp at the centre, 1,500 bp at the rim) -----
    const lg = Math.log10;
    const RAD = (bp) => 6 + 40 * clamp((lg(Math.max(bp, 30)) - lg(30)) / (lg(1500) - lg(30)), 0, 1);
    const PT = (b, r) => [50 + r * Math.sin(b * Math.PI / 180), 50 - r * Math.cos(b * Math.PI / 180)];
    const circ = (r) => 'M' + f2(50 - r) + ' 50a' + f2(r) + ' ' + f2(r) + ' 0 1 0 ' + f2(2 * r) + ' 0a' + f2(r) + ' ' + f2(r) + ' 0 1 0 ' + f2(-2 * r) + ' 0';
    const pq = (p) => f2(p[0]) + ' ' + f2(p[1]);
    const sector = (a0, a1, ra, rb) => 'M' + pq(PT(a0, ra)) + 'L' + pq(PT(a0, rb)) + 'A' + rb + ' ' + rb + ' 0 0 1 ' + pq(PT(a1, rb)) + 'L' + pq(PT(a1, ra)) + 'A' + ra + ' ' + ra + ' 0 0 0 ' + pq(PT(a0, ra)) + 'Z';
    const RINGS = [50, 100, 200, 500, 1000];
    let tickPath = '';
    for (let b = 0; b < 360; b += 10) tickPath += 'M' + pq(PT(b, 46)) + 'L' + pq(PT(b, b % 30 === 0 ? 48 : 47.2));
    const divPath = [60, 180, 300].map((b) => 'M' + pq(PT(b, 6)) + 'L' + pq(PT(b, 46))).join('');
    const pI = PT(190, RAD(v)), pB = PT(150, RAD(bench)), pD = PT(300, 44);
    const idxOn = sr === 0, igOn = sr === 10;
    const BL = [[5, 0, 'r'], [1, 10, 'l'], [3, -30, 'l'], [2, 25, 'r'], [4, 62, 'r'], [6, 95, 'r'], [7, 125, 'r'], [8, 150, 'r'], [9, 235, 'r']];
    const blips = BL.map((b) => {
      const x = ENT[b[0]], p = PT(b[1], RAD(x[3])), on = b[0] === sr, mv = x[4];
      return {
        left: f2(p[0]) + '%', top: f2(p[1]) + '%',
        tf: b[2] === 'r' ? 'translate(-15px, -50%)' : 'translate(calc(-100% + 15px), -50%)', dir: b[2] === 'r' ? 'row' : 'row-reverse',
        size: (4 + Math.sqrt(x[5] || 0) * 2.2).toFixed(1) + 'px',
        col: mv > 0 ? UP : mv < 0 ? '#6FA8FF' : '#C9D1DE',
        sh: on ? '0 0 0 2px #0B0E13, 0 0 0 3.5px #FFFFFF, 0 0 18px rgba(255,255,255,0.5)' : '0 0 10px ' + (mv > 0 ? 'rgba(255,164,85,0.6)' : mv < 0 ? 'rgba(111,168,255,0.55)' : 'rgba(201,209,222,0.4)'),
        label: T[b[0]] + ' ' + fmt(x[3]), fg: on ? '#FFFFFF' : '#C9D1DE', fw: on ? '700' : '500',
        labBg: on ? 'rgba(76,144,240,0.38)' : 'rgba(11,14,19,0.78)',
        on: on,
        aria: x[1] + ', ' + fmt(x[3]) + ' bp, ' + (mv === 0 ? 'unchanged today' : (mv > 0 ? 'up ' : 'down ') + Math.abs(mv) + ' bp today') + ', ' + x[5] + ' trades',
        pick: () => this.setState({ r: b[0] })
      };
    });
    const ZN = [['BELOW CDX IG', 'UNDER ' + bench + ' BP', 0, bench, '#A9B4C4'], ['IG TO AI RING', bench + '–' + v + ' BP', bench, v, '#E6EBF2'], ['AI RING TO 1,000', v + '–999 BP', v, 1000, '#FFA455'], ['PAST 1,000', '1,000 BP OR WIDER', 1000, 1e9, '#FF9A9C']];
    const zones = ZN.map((z) => { const mm = ENT.slice(1, 10).filter((x) => x[3] >= z[2] && x[3] < z[3]); return { t: z[0], r: z[1], n: mm.length, names: mm.map((x) => x[1]).join(', ') || 'none', color: z[4] }; });
    const GDESC = { hyperscalers: 'Balance-sheet buyers of compute.', chips: 'Accelerator and custom-silicon vendors.', neocloud: 'GPU cloud. High yield, points upfront.' };
    const GCOL = { hyperscalers: '#6FA8FF', chips: '#E3E8F1', neocloud: '#FFA455' };
    const groups = L.groups.map((g) => ({
      icon: ICON[GK[g.id]], color: GCOL[g.id], name: g.name, desc: GDESC[g.id] || '', level: fmt(g.value), usd: '$' + (g.value / 10).toFixed(1) + 'm/yr',
      chg: dirA(g.change) + ' ' + sgn(g.change) + ' bp · ' + sgn(g.change_pct, 1) + '%', chgColor: tone(g.change), traded: g.traded + ' of ' + g.issuers + ' traded',
      spark: spark(SE.groups[g.id] || [], 100, 20), line: g.id === 'neocloud' ? '#5A3A1C' : '#2B3850', glow: g.id === 'neocloud' ? '0 0 16px rgba(255,140,60,0.22)' : 'none'
    }));

    // ----- readouts -----
    const ch = L.context.changes, pctl = L.context.percentile, days = L.context.history_days;
    const higher = DD.i.filter((x) => x > v).length;
    const tradedNames = L.groups.reduce((a, g) => a + g.traded, 0);
    const rdOut = (k) => [k.toUpperCase(), dirA(ch[k].bp) + ' ' + Math.abs(ch[k].bp) + ' bp', sgn(ch[k].pct, 1) + '% since ' + lab(ch[k].since), tone(ch[k].bp), null, null];
    const reads = [
      rdOut('1d'), rdOut('1w'), rdOut('1m'),
      ['PERCENTILE', ord(pctl), higher ? 'Only ' + higher + ' of ' + days + ' sessions closed higher' : 'The highest close of ' + days + ' sessions', '#E6EBF2', pctl, null],
      ['VS CDX IG', ratioTxt, 'Whole index ÷ CDX IG. Tick: ' + ratio0.toFixed(1) + '× in June', UP, clamp(ratio / 3 * 100, 0, 100), clamp(ratio0 / 3 * 100, 0, 100)],
      ['IG PREMIUM', sgn(L.premium.value) + ' bp', sgn(L.premium.change) + ' on the day. IG names over CDX IG', UP, null, null],
      ['PER $1BN', '$' + L.cover.index.toFixed(1) + 'm/yr', 'To insure a typical AI borrower', '#E6EBF2', null, null],
      ['STD ERROR', '±' + L.index.error + ' bp', tradedNames + ' of ' + L.members.length + ' names traded, ' + L.trades + ' trades', '#E6EBF2', null, null],
      ['≥1,000 BP', L.distress.count + ' / ' + L.distress.of, 'Names at the distressed-debt line', '#FF9A9C', null, null],
      ['EX-' + L.influence.name.toUpperCase(), L.influence.without + ' bp', sgn(L.influence.pct, 1) + '%: the index without its outlier', '#E6EBF2', null, null]
    ].map((s) => ({ k: s[0], v: s[1], sub: s[2], color: s[3], hasBar: s[4] != null, barW: (s[4] || 0) + '%', hasMark: s[5] != null, markL: (s[5] || 0) + '%' }));

    // ----- attribution (previous session -> this session) as a link chart -----
    const AT = [];
    ['hyperscalers', 'chips', 'neocloud'].forEach((gid) => L.members.filter((m) => m.group === gid).sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).forEach((m) => AT.push([NAMES.indexOf(m.name) + 1, m.name, m.contribution, GK[gid]])));
    const nA = AT.length, yRow = (i) => 6 + i * (84 / Math.max(1, nA - 1));
    const GY = {};
    ['H', 'C', 'N'].forEach((g) => { const idx = AT.map((a, i) => (a[3] === g ? i : -1)).filter((i) => i >= 0); if (idx.length) GY[g] = (yRow(idx[0]) + yRow(idx[idx.length - 1])) / 2; });
    const linkCol = (x) => (x > 0 ? 'rgba(255,164,85,0.85)' : x < 0 ? 'rgba(111,168,255,0.8)' : '#5F6B7C');
    const curve = (x1, y1, x2, y2) => { const mid = (x1 + x2) / 2; return 'M' + x1 + ' ' + f2(y1) + 'C' + mid + ' ' + f2(y1) + ' ' + mid + ' ' + f2(y2) + ' ' + x2 + ' ' + f2(y2); };
    const atRows = AT.map((a, i) => ({
      icon: ICON[a[3]], iconColor: ICOL[a[3]], name: a[1], v: a[2] === 0 ? '0.0' : sgn(a[2], 1), color: tone(a[2]),
      top: f2(yRow(i)) + '%', on: a[0] === sr, bg: a[0] === sr ? 'rgba(76,144,240,0.22)' : 'transparent',
      pick: () => this.setState({ r: a[0] })
    }));
    const GSHORT = { hyperscalers: 'HYPER.', chips: 'CHIPS', neocloud: 'NEOCL.' };
    const AG = L.groups.map((g) => [GK[g.id], GSHORT[g.id], g.contribution, g.id]);
    const atGroups = AG.filter((g) => GY[g[0]] != null).map((g) => ({ icon: ICON[g[0]], iconColor: ICOL[g[0]], t: g[1], v: g[2] === 0 ? '0.0' : sgn(g[2], 1), color: tone(g[2]), top: f2(GY[g[0]]) + '%' }));
    const links = AT.map((a, i) => ({ d: curve(38, yRow(i), 52, GY[a[3]]), col: linkCol(a[2]), w: (1.5 + Math.abs(a[2]) * 7).toFixed(1), dash: a[2] === 0 ? '3 3' : 'none' }))
      .concat(AG.filter((g) => GY[g[0]] != null).map((g) => ({ d: curve(70, GY[g[0]], 80, 48), col: linkCol(g[2]), w: (1.5 + Math.abs(g[2]) * 7).toFixed(1), dash: 'none' })));
    const topC = L.members.filter((m) => Math.sign(m.contribution) === Math.sign(total) && m.contribution !== 0).sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))[0];
    const prevIso = ch['1d'].since;

    // ----- roster, widest first -----
    const roster = byLevel.map((bl) => {
      const r = bl[0], x = ENT[r], closes = SM[r][1].filter((c) => c).map((c) => c[2]), on = r === sr;
      return {
        icon: ICON[x[0]], iconColor: ICOL[x[0]], name: x[1], ticker: T[r], group: x[0] === 'H' ? 'Hyperscaler' : x[0] === 'C' ? 'Chips' : 'Neocloud',
        level: fmt(x[3]), xIG: (x[3] / bench).toFixed(1) + '×', usd: '$' + (x[3] / 10).toFixed(1) + 'm',
        chg: dirA(x[4]) + ' ' + (x[4] === 0 ? '0' : sgn(x[4])), chgCol: tone(x[4]),
        contrib: x[6] === 0 ? '0.0' : sgn(x[6], 1), contribCol: tone(x[6]),
        trades: x[5], tw: Math.min(x[5] * 5, 75) + 'px', tw2: Math.min(x[5] * 4, 60) + 'px',
        spark: spark(closes, 100, 24), line: x[3] > 400 ? '#FFA455' : '#8DB8FF',
        w: (Math.min(x[3] / 400, 1) * 100).toFixed(2) + '%', off: x[3] > 400, bar: x[3] > 400 ? '#F58A3A' : '#5B6E96', barGlow: x[3] > 400 ? '0 0 12px rgba(255,140,60,0.5)' : 'none',
        on: on, rowBg: on ? 'rgba(76,144,240,0.14)' : 'transparent', rowRing: on ? 'inset 0 0 0 1px #4C90F0' : 'none',
        aria: x[1] + ': ' + fmt(x[3]) + ' bp, $' + (x[3] / 10).toFixed(1) + 'm a year per $1bn, ' + (x[4] === 0 ? 'unchanged' : (x[4] > 0 ? 'up ' : 'down ') + Math.abs(x[4]) + ' bp') + ' today, ' + x[5] + ' trades',
        pick: () => this.setState({ r: r })
      };
    });

    // ----- timeline pins -----
    const weekSession = (k) => { const end = WKS[k].end; let j = N - 1; while (j > 0 && sessions[j] > end) j--; return j; };
    const kWk = kBig >= 0 ? weekSession(kBig) : -1;
    const PINS = [[kRoll, 'ROLL · SERIES 2', 0], [kWk, 'BIGGEST WEEK · ' + (kBig >= 0 ? WK[kBig].toUpperCase() : ''), 1], [kHigh, 'HIGH · ' + hiV + ' BP · ' + LAB(sessions[kHigh]), 0]].filter((p) => p[0] >= s0);
    const pins = PINS.map((p) => {
      const f = (p[0] - s0) / Math.max(1, len - 1);
      return { t: p[1], lx: (f * 100).toFixed(2) + '%', top: (p[2] * 18 + 6) + 'px', mTop: (p[2] * 18 + 8) + 'px', labTf: f > 0.66 ? 'translateX(calc(-100% - 9px))' : 'translateX(9px)' };
    });
    const pinPath = PINS.map((p) => 'M' + X(p[0]).toFixed(1) + ' 0V140').join('') || 'M0 0';
    const tabRows = [];
    for (let k = N - 1; k >= Math.max(s0, N - 8); k--) tabRows.push({ d: lab(sessions[k]), i: DD.i[k], b: DD.b[k], p: '+' + DD.p[k], h: DD.h[k], c: DD.c[k], n: fmt(DD.n[k]), s: SE.status[k] === 'preliminary' ? 'preliminary' : (DD.st[k] === 'i' ? 'partial' : 'firm') + (SE.back[k] ? ' · back-calc.' : '') });

    // ----- intel feed: events generated from the data -----
    const SEV = {
      ALERT: ['ALERT', '#33210F', '#FFB877', '#5A3A1C', 'M12 3l10 18H2z M12 10v4 M12 17h.01'],
      WATCH: ['WATCH', '#2A2612', '#E8D27A', '#4A4318', 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9.5a2.5 2.5 0 1 0 .01 0z'],
      INFO: ['INFO', '#162133', '#A9C4EE', '#26354D', 'M12 3a9 9 0 1 0 .01 0z M12 11v6 M12 7.5h.01'],
      EASE: ['EASING', '#0F2628', '#86D9D2', '#1D4447', 'M12 3a9 9 0 1 0 .01 0z M8 12.5l2.5 2.5L16 9.5']
    };
    const colOfSession = (k) => { const iso = sessions[k]; for (let j = 0; j < NW; j++) if (WKS[j].end >= iso) return j; return lastCol; };
    const prelim = L.status === 'preliminary';
    const ev = [];
    ev.push(['9', etFmt(L.computed_at).toUpperCase(), 'INFO', 'Index computed: ' + v + ' bp, ' + L.status, (prelim ? 'Fixes ' + lab(L.fixes_on) + ' at T+1. ' : 'Fixed. ') + L.trades + ' trades, ' + tradedNames + ' of 9 names traded, standard error ±' + L.index.error + ' bp.', 0, lastCol]);
    const upN = L.members.filter((m) => m.change > 0).sort((a, b) => b.change - a.change);
    const share = topC ? Math.abs(topC.contribution / (total || 1)) : 0;
    ev.push(['8', LAB(L.session) + ' · SESSION', d1 > 0 ? 'WATCH' : d1 < 0 ? 'EASE' : 'INFO',
      upN.length === 0 ? 'No name got pricier' : upN.length <= 2 ? 'Only ' + upN.map((m) => m.name + ' (+' + m.change + ')').join(' and ') + ' got pricier' : upN.length + ' of 9 names got pricier',
      'The index ' + (d1 > 0 ? 'rose ' + d1 + ' bp' : d1 < 0 ? 'dipped ' + (-d1) + ' bp' : 'was flat') + (topC ? ', and ' + topC.name + (share >= 0.5 ? ' did most of it: ' : ' moved it most: ') + sgn(topC.contribution, 1) + ' of ' + sgn(total, 1) + ' bp.' : '.'),
      topC ? NAMES.indexOf(topC.name) + 1 : 0, lastCol]);
    const wIdx = cellAt(0, wtdCol);
    ev.push(['7', nowIdx >= 0 ? 'WEEK TO DATE' : 'WEEK TO ' + WK[lastCol].toUpperCase(), wtdWiderN === 0 ? 'EASE' : wtdWiderN >= 5 ? 'WATCH' : 'INFO', wtdWiderN + ' of 9 names wider',
      (wIdx ? 'Index ' + wIdx[1] + ' → ' + wIdx[2] + ' so far this week. ' : '') + (wtdTop ? SM[wtdTop[0]][0] + ' moved ' + Math.abs(wtdTop[1][0]).toFixed(1) + '× its usual week, ' + (wtdTop[1][0] > 0 ? 'wider.' : 'tighter.') : ''),
      wtdTop ? wtdTop[0] : 0, wtdCol]);
    const dated = [];
    dated.push([sessions[kHigh], LAB(sessions[kHigh]), 'ALERT', 'Index high: ' + hiV + ' bp', kHigh === N - 1 ? 'A new high for the series today.' : 'The top of its range since ' + lab(sessions[0]) + '. Today’s ' + v + ' is ' + (hiV - v) + ' bp below it.', 0, colOfSession(kHigh)]);
    if (kBig >= 0) {
      const c = cellAt(0, kBig), wn = widerIn(kBig);
      dated.push([WKS[kBig].end, 'WEEK TO ' + WK[kBig].toUpperCase(), 'ALERT', 'Biggest week: ' + (wn === 9 ? 'all nine wider' : wn + ' of 9 wider'), 'Index ' + c[1] + ' → ' + c[2] + ' (' + sgn(c[3]) + ' bp, ' + c[0].toFixed(1) + '× usual).' + (bigTop ? ' ' + SM[bigTop[0]][0] + ' ' + Math.abs(bigTop[1][0]).toFixed(1) + '× its usual week: ' + fmt(bigTop[1][1]) + ' → ' + fmt(bigTop[1][2]) + '.' : ''), bigTop ? bigTop[0] : 0, kBig]);
    }
    let kIG = -1;
    SM[10][1].forEach((c, k) => { if (c && k !== nowIdx && Math.abs(c[0]) >= 2 && (kIG < 0 || Math.abs(c[0]) > Math.abs(SM[10][1][kIG][0]))) kIG = k; });
    if (kIG >= 0) {
      const c = cellAt(10, kIG), ci = cellAt(0, kIG);
      dated.push([WKS[kIG].end, 'WEEK TO ' + WK[kIG].toUpperCase(), 'WATCH', c[0] > 0 ? 'Broad credit sold off too' : 'Broad credit rallied', 'CDX IG went ' + c[1] + ' → ' + c[2] + ' bp, ' + Math.abs(c[0]).toFixed(1) + '× its usual week.' + (ci ? ' Index ' + ci[1] + ' → ' + ci[2] + '.' : ''), 10, kIG]);
    }
    for (let r = 1; r <= 9; r++) {
      const cells = SM[r][1];
      const k = cells.findIndex((c) => c && c[1] < 1000 && c[2] >= 1000);
      if (k >= 0) {
        const c = cells[k], after = cells.slice(k + 1).filter(Boolean);
        dated.push([WKS[k].end, 'WEEK TO ' + WK[k].toUpperCase(), 'ALERT', SM[r][0] + ' crosses 1,000 bp', fmt(c[1]) + ' → ' + fmt(c[2]) + ' in a week, ' + Math.abs(c[0]).toFixed(1) + '× its usual move.' + (after.length ? (after.every((a) => a[2] >= 1000) ? ' Every weekly close since has been above 1,000.' : ' It has closed back below 1,000 since.') : ''), r, k]);
      }
    }
    const kRollCol = WKS.findIndex((w) => w.roll);
    if (kRoll >= 0) dated.push([sessions[kRoll], LAB(sessions[kRoll]), 'INFO', '5-year contract rolled: series 1 → 2', 'A change across the roll includes six more months' + (kRollCol >= 0 ? '; the ' + wkLong(kRollCol) + ' excludes it.' : '.'), 0, kRollCol >= 0 ? kRollCol : 0]);
    let kJolt = -1;
    SM[0][1].forEach((c, k) => { if (kJolt < 0 && c && c[0] >= 2) kJolt = k; });
    if (kJolt >= 0 && kJolt !== kBig) {
      const c = cellAt(0, kJolt), wn = widerIn(kJolt);
      const tops = [];
      for (let r = 1; r <= 9; r++) { const cc = cellAt(r, kJolt); if (cc && cc[0] >= 2) tops.push([r, cc[0]]); }
      tops.sort((a, b) => b[1] - a[1]);
      dated.push([WKS[kJolt].end, 'WEEK TO ' + WK[kJolt].toUpperCase(), 'WATCH', wn >= 6 ? 'First sector-wide jolt' : 'First unusual week', (wn === 9 ? 'All nine wider' : wn + ' of 9 wider') + '; index ' + c[1] + ' → ' + c[2] + ' (' + c[0].toFixed(1) + '× usual).' + (tops.length ? ' ' + tops.slice(0, 2).map((t) => SM[t[0]][0] + ' ' + t[1].toFixed(1) + '×').join(', ') + '.' : ''), tops.length ? tops[0][0] : 0, kJolt]);
    }
    dated.push([sessions[0], LAB(sessions[0]), 'INFO', 'Series starts at ' + first + ' bp', ratio0.toFixed(1) + '× CDX IG (' + b0 + ' bp). Today: ' + v + ' bp, ' + ratioTxt + '.', 0, 0]);
    dated.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    const EV = ev.map((x) => x.slice(1)).concat(dated.map((x) => x.slice(1)));
    const events = EV.map((x) => {
      const s = SEV[x[1]], on = x[4] === sr && x[5] === sc;
      return { when: x[0], tag: s[0], tagBg: s[1], tagFg: s[2], tagLine: s[3], icon: s[4], title: x[2], body: x[3], on: on, line: on ? '#4C90F0' : '#253042', bg: on ? 'rgba(76,144,240,0.12)' : '#141B25', pick: () => this.setState({ r: x[4], c: x[5] }) };
    });
    const sigs = [];
    SM.forEach((row, r) => row[1].forEach((c, k) => { if (c && Math.abs(c[0]) >= 2) sigs.push([r, k, c]); }));
    sigs.sort((a, b) => (b[1] - a[1]) || (Math.abs(b[2][0]) - Math.abs(a[2][0])));
    const signals = sigs.map((s) => {
      const c = s[2], on = s[0] === sr && s[1] === sc, k = rowK(s[0]);
      return {
        name: SM[s[0]][0], week: s[1] === nowIdx ? 'WEEK TO DATE' : 'WEEK TO ' + WK[s[1]].toUpperCase(),
        lv: fmt(c[1]) + ' → ' + fmt(c[2]) + ' bp', pct: sgn(c[4], 1) + '%', z: Math.abs(c[0]).toFixed(1) + '×', zCol: c[0] > 0 ? UP : DN,
        icon: ICON[k], iconColor: ICOL[k], on: on, line: on ? '#4C90F0' : '#1F2A3A', bg: on ? 'rgba(76,144,240,0.12)' : '#141B25',
        pick: () => this.setState({ r: s[0], c: s[1] })
      };
    });
    const nameSigs = sigs.filter((s) => s[0] >= 1 && s[0] <= 9).length;
    const feed = st.feed || 'events';
    const feedTabs = [['events', 'EVENTS · ' + EV.length], ['signals', 'SIGNALS · ' + signals.length]].map((t) => ({ t: t[1], on: feed === t[0], bg: seg(feed === t[0]).bg, fg: seg(feed === t[0]).fg, pick: () => this.setState({ feed: t[0] }) }));

    // ----- plain-English lines -----
    const growth = v / first;
    const sinceJune = growth >= 2.2 ? 'more than doubled since June' : growth >= 2 ? 'doubled since June' : growth > 1 ? 'risen ' + Math.round((growth - 1) * 100) + '% since June' : 'fallen ' + Math.round((1 - growth) * 100) + '% since June';
    const wk = ch['1w'].bp;
    const pos = pctl >= 75 ? 'near the top of its range' : pctl <= 25 ? 'near the bottom of its range' : 'mid-range';
    const conj = (wk < 0 && pctl >= 50) || (wk > 0 && pctl < 50) ? 'but' : 'and';
    const blTail = (wk < 0 ? 'It eased this week ' : wk > 0 ? 'It rose this week ' : 'It was flat this week ') + conj + ' sits ' + pos + '.';
    const points = [
      ['01', ratioTxt + ' investment grade.', 'It was ' + ratio0.toFixed(1) + '× on ' + lab(sessions[0]) + '.'],
      ['02', sinceJune.charAt(0).toUpperCase() + sinceJune.slice(1) + '.', first + ' → ' + v + ' bp; range ' + loV + '–' + hiV + '.'],
      ['03', wk < 0 ? 'Easing this week.' : wk > 0 ? 'Rising this week.' : 'Flat this week.', sgn(wk) + ' bp since ' + lab(ch['1w'].since) + '; ' + wtdWiderN + ' of 9 names wider week to date.'],
      ['04', pctl >= 75 ? 'Still near the top.' : pctl <= 25 ? 'Near the bottom.' : 'Mid-range.', ord(pctl) + ' percentile: ' + (higher ? 'only ' + higher + ' of ' + days + ' sessions closed higher.' : 'the highest close of ' + days + ' sessions.')],
      ['05', 'One outlier.', widest[1] + ', at ' + fmt(widest[3]) + ' bp, costs ' + mult + '× ' + tightest[1] + '. Without it the index is ' + L.influence.without + ' bp.']
    ].map((p) => ({ n: p[0], h: p[1], b: p[2] }));
    const moveSentence = d1 === 0 ? 'Unchanged today.' : (d1 > 0 ? 'Up ' : 'Down ') + Math.abs(d1) + ' basis point' + (Math.abs(d1) === 1 ? '' : 's') + ' today: ' + (Math.abs(d1) < 5 ? 'slightly ' : '') + (d1 > 0 ? 'pricier' : 'cheaper') + ' to insure.';
    const QA = [
      ['Is it getting worse?', (wk < 0 ? 'Not this week: the index is down ' + Math.abs(wk) + ' bp since ' + lab(ch['1w'].since) : 'This week, yes: the index is up ' + wk + ' bp since ' + lab(ch['1w'].since)) + ', and ' + wtdWiderN + ' of 9 names got pricier week to date. ' + (pctl >= 50 ? 'But it is still high: the ' : 'It sits at the ') + ord(pctl) + ' percentile of ' + days + ' sessions, and ' + ratioTxt + ' investment grade, versus ' + ratio0.toFixed(1) + '× in June.', 'Figures: AI CDS daily series · stress map, week to date'],
      ['Why did it ' + (wk < 0 ? 'fall' : 'rise') + ' this week?', (() => {
        let bigBp = null;
        for (let r = 1; r <= 9; r++) { const c = cellAt(r, wtdCol); if (c && (!bigBp || Math.abs(c[3]) > Math.abs(bigBp[1][3]))) bigBp = [r, c]; }
        return 'Week to date, ' + (wtdWiderN === 0 ? 'all nine got cheaper to insure' : wtdWiderN + ' of 9 got pricier') + '. ' + (bigBp ? SM[bigBp[0]][0] + ' moved the most in bp (' + fmt(bigBp[1][1]) + ' → ' + fmt(bigBp[1][2]) + ')' : '') + (wtdTop ? ', and ' + SM[wtdTop[0]][0] + ' moved the most against its usual week (' + Math.abs(wtdTop[1][0]).toFixed(1) + '×, ' + (wtdTop[1][0] > 0 ? 'wider' : 'tighter') + ').' : '.') + (wIdx ? ' The index went ' + wIdx[1] + ' → ' + wIdx[2] + ' over the fixed sessions; today’s ' + (prelim ? 'preliminary ' : '') + 'close is ' + v + '.' : '');
      })(), 'Figures: stress map, week to date · AI CDS daily series'],
      ['What is a CDS, in plain English?', 'Insurance on a company’s debt. The buyer pays a yearly fee quoted in basis points: ' + v + ' bp means $' + (v / 10).toFixed(1) + 'm a year to protect $1bn of debt. If the company defaults, the seller pays out.', 'Figures: today’s index level'],
      ['Who is riskiest?', widest[1] + ', by a distance: ' + fmt(widest[3]) + ' bp, about $' + (widest[3] / 10).toFixed(1) + 'm a year per $1bn, ' + mult + '× ' + tightest[1] + '. ' + (L.distress.count === 1 ? 'It is the only name at 1,000 bp or wider' : L.distress.count + ' names are at 1,000 bp or wider') + (widest[0] === 'N' ? ', and trades as high yield with points upfront.' : '.'), 'Figures: constituents, ' + lab(L.session)],
      ['How is this calculated?', 'Every 5-year CDS trade on the nine names reported under US swap rules, with index and package legs set aside. A name’s level is the median of its day; a name that didn’t trade moves with its peers and is marked estimated. The index is the equally weighted geometric mean, published with its standard error and fixed at T+1.', 'Method: ' + L.method + ', series ' + L.series]
    ];
    const q = st.q == null ? -1 : st.q;
    const computedTxt = etFmt(L.computed_at);
    const CITE = 'AI Credit Stress Index (AI CDS), ' + lab(L.session) + ' ' + year + ': ' + v + ' bp, ' + L.status + '. Method ' + L.method + ', series ' + L.series + '.';
    const tick = [
      { k: 'AI CDS', v: String(v), c: dirA(d1) + Math.abs(d1), cColor: tone(d1) },
      ...L.groups.map((g) => ({ hasIcon: true, icon: ICON[GK[g.id]], iconColor: GCOL[g.id], k: g.name.toUpperCase(), v: fmt(g.value), c: dirA(g.change) + Math.abs(g.change), cColor: tone(g.change) })),
      { hasIcon: true, icon: ICON.B, iconColor: '#A9B4C4', k: 'CDX IG', v: String(bench), c: dirA(L.benchmark.change) + Math.abs(L.benchmark.change), cColor: tone(L.benchmark.change) },
      { k: 'IG PREMIUM', v: sgn(L.premium.value), vColor: UP, c: dirA(L.premium.change) + Math.abs(L.premium.change), cColor: tone(L.premium.change) },
      { k: '≥1,000 BP', v: L.distress.count + '/' + L.distress.of, c: 'names', cColor: '#8B97A8' },
      { k: 'TRADES', v: String(L.trades) },
      { k: 'STD ERR', v: '±' + L.index.error },
      { k: 'COMPUTED', v: computedTxt.toUpperCase() }
    ].map((t) => Object.assign({ hasIcon: false, icon: '', iconColor: '', vColor: '#FFFFFF', c: '', cColor: '#8B97A8' }, t));

    return {
      showSweep: showSweep,
      srcStamp: 'FETCHED ' + new Date(S.fetched_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      sessionLabel: 'SESSION ' + LAB(L.session) + ' ' + year, statusPill: prelim ? 'PRELIM · FIXES ' + LAB(L.fixes_on) : 'FIXED · ' + LAB(L.session),
      tick: tick,
      // ask
      qs: QA.map((x, i) => ({ q: x[0], on: i === q, bg: i === q ? '#E6EBF2' : '#121821', fg: i === q ? '#0B0E13' : '#C9D1DE', line: i === q ? '#E6EBF2' : '#2B3850', pick: () => this.setState({ q: i === q ? null : i }) })),
      hasAnswer: q >= 0, askQ: q >= 0 ? QA[q][0] : '', answer: q >= 0 ? QA[q][1] : '', source: q >= 0 ? QA[q][2] : '',
      closeQ: () => this.setState({ q: null }),
      // sitrep
      closeLabel: LAB(L.session) + ' CLOSE', big: String(v), bigChg: dirA(d1) + ' ' + Math.abs(d1) + ' bp · ' + sgn(L.index.change_pct, 1) + '%', bigChgColor: tone(d1),
      usdYear: '$' + L.cover.index.toFixed(1) + 'm a year', moveSentence: moveSentence, ratioTxt: ratioTxt, sinceJune: sinceJune, blTail: blTail, points: points,
      rangeTxt: loV + '–' + hiV + ' bp', rangeSince: 'since ' + lab(sessions[0]), trades: L.trades, computedTxt: computedTxt,
      shareHref: 'https://twitter.com/intent/tweet?text=' + encodeURIComponent('Insuring AI credit costs ' + v + ' bp today: ' + ratioTxt + ' investment grade, ' + sinceJune + '.') + '&url=' + encodeURIComponent('https://beta.aistress.si/'),
      // radar
      radarTldr: 'The AI ring has ' + (v >= first ? 'pushed out' : 'pulled in') + ' from June’s ' + first + ' bp to ' + v + ', and sits ' + ratioTxt + ' out from the investment-grade ring. ' + (tightest[3] < bench ? tightest[1] + ' insures for less than investment grade; ' : '') + (L.distress.count > 0 ? widest[1] + ' is past 1,000 bp.' : 'No name is past 1,000 bp.'),
      secH: sector(-60, 60, 6, 46), secC: sector(60, 180, 6, 46), secN: sector(180, 300, 6, 46),
      rBand: f2((RAD(1000) + 46) / 2), wBand: f2(46 - RAD(1000)),
      ringPath: RINGS.map((x) => circ(RAD(x))).join(''),
      ringTicks: RINGS.map((x) => ({ t: fmt(x), left: f2(50 - RAD(x)) + '%' })),
      divPath: divPath, tickPath: tickPath,
      rJun: f2(RAD(first)), rIG: f2(RAD(bench)), rIdx: f2(RAD(v)),
      igCol: igOn ? '#FFFFFF' : '#A9B4C4', igW: igOn ? '0.75' : '0.45', idxW: idxOn ? '1.2' : '0.75',
      bandLeft: f2(pD[0]) + '%', bandTop: f2(pD[1]) + '%',
      igOn: igOn, igLeft: f2(pB[0]) + '%', igTop: f2(pB[1]) + '%', igBg: igOn ? '#E6EBF2' : 'rgba(11,14,19,0.88)', igFg: igOn ? '#0B0E13' : '#C9D1DE',
      igTag: 'CDX IG ' + bench, igAria: 'CDX IG, the investment-grade benchmark: ' + bench + ' bp',
      pickIG: () => this.setState({ r: 10 }),
      idxOn: idxOn, idxLeft: f2(pI[0]) + '%', idxTop: f2(pI[1]) + '%', idxBg: idxOn ? '#FFA455' : 'rgba(11,14,19,0.88)', idxFg: idxOn ? '#1A0A00' : '#FFA455',
      idxTag: 'AI CDS ' + v, idxAria: 'AI CDS index ring: ' + v + ' bp',
      pickIdx: () => this.setState({ r: 0 }),
      keyToday: 'AI CDS today · ' + v + ' bp', keyJune: 'AI CDS on ' + lab(sessions[0]) + ' · ' + first + ' bp', keyIG: 'CDX IG · ' + bench + ' bp',
      blips: blips, groups: groups, zones: zones,
      // feed
      feedMeta: EV.length + ' EVENTS · ' + signals.length + ' SIGNALS',
      feedTabs: feedTabs, showEvents: feed === 'events', showSignals: feed === 'signals',
      events: events, signals: signals,
      sigIntro: signals.length + ' weeks since June when a name, the index or CDX IG moved at least 2× its usual week; ' + nameSigs + ' of them single names. Newest first. Pick one to inspect it.',
      reads: reads,
      // matrix
      mapTldr: (kBig >= 0 ? 'The scare was the ' + wkLong(kBig) + ', when ' + (widerIn(kBig) === 9 ? 'all nine got pricier at once' : widerIn(kBig) + ' of 9 got pricier') + '. ' : '') + (wtdWiderN === 0 ? 'This week every name eased.' : wtdWiderN === 9 ? 'This week every name is wider.' : 'This week ' + wtdWiderN + ' of 9 are wider so far.'),
      wtdWider: wtdWiderN + ' of 9 wider', wtdNote: wtdTop ? SM[wtdTop[0]][0] + ' moved ' + Math.abs(wtdTop[1][0]).toFixed(1) + '× its usual week, ' + (wtdTop[1][0] > 0 ? 'wider' : 'tighter') : '',
      nw: NW, months: months,
      mapRows: mapRows, wkDays: wkDays,
      mtbl: mtbl, toggleMtbl: () => this.setState({ mtbl: !mtbl }), mtblLabel: mtbl ? 'HIDE TABLE' : 'SHOW AS TABLE, BY WEEK',
      mtblTitle: 'ALL NAMES · ' + wkLong(sc).toUpperCase(), mtblRows: mtblRows,
      // inspector
      entTicker: T[sr], entIcon: ICON[e[0]], entIconColor: ICOL[e[0]], entName: e[1], entKind: e[2],
      entLevel: fmt(e[3]) + ' bp', entD1: dirA(e[4]) + ' ' + sgn(e[4]) + ' bp', entD1Color: tone(e[4]),
      entUsd: '$' + (e[3] / 10).toFixed(1) + 'm a year', entXIG: sr === 10 ? 'the benchmark' : (e[3] / bench).toFixed(1) + '×',
      entTrades: e[5] == null ? 'n/a' : String(e[5]),
      entContrib: e[6] == null ? 'not in the index' : sr === 0 ? sgn(total, 1) + ' bp (' + L.move.start + '→' + L.move.end + ')' : (e[6] === 0 ? '0.0 bp' : sgn(e[6], 1) + ' bp'),
      entContribColor: e[6] == null ? FLAT : tone(e[6]),
      wkLo: fmt(wlo), wkHi: fmt(whi), wkPts: wkPts,
      hasMk: !!cell, mkF: (sc / Math.max(1, NW - 1)).toFixed(4), mkT: cell ? (wy(cell[2]) / 30).toFixed(4) : '0',
      rdWeek: rd.week, rdZ: rd.z, rdZSub: rd.zSub, rdColor: rd.color, rdGlow: rd.glow,
      rdLv: rd.lv, rdChg: rd.chg, rdU: rd.u, rdSes: rd.ses, rdHasNote: rd.hasNote, rdNote: rd.note, rdPlain: rd.plain,
      prevWk: () => this.setState({ c: Math.max(0, sc - 1) }), nextWk: () => this.setState({ c: Math.min(NW - 1, sc + 1) }),
      prevRow: () => this.setState({ r: Math.max(0, sr - 1) }), nextRow: () => this.setState({ r: Math.min(10, sr + 1) }),
      atFirstWk: sc === 0, atLastWk: sc === NW - 1, atFirstRow: sr === 0, atLastRow: sr === 10,
      // timeline
      views: [['level', 'LEVEL'], ['groups', 'GROUPS'], ['premium', 'PREMIUM']].map((x) => ({ t: x[1], on: view === x[0], bg: seg(view === x[0]).bg, fg: seg(view === x[0]).fg, pick: () => this.setState({ view: x[0] }) })),
      ranges: ['1M', '3M', 'All'].map((x) => ({ t: x.toUpperCase(), on: range === x, bg: seg(range === x).bg, fg: seg(range === x).fg, pick: () => this.setState({ range: x }) })),
      tbl: tbl, showChart: !tbl, toggleTbl: () => this.setState({ tbl: !tbl }), tblLabel: tbl ? 'SHOW AS CHART' : 'SHOW AS TABLE',
      chartTldr: tldr, lines: lines, partial: partial || 'M0 0', gridPath: gridPath || 'M0 0', pinPath: pinPath, pins: pins,
      ylabels: grid.map((g) => ({ t: fmt(g), top: (Y(g) / 140 * 100).toFixed(2) + '%' })),
      xlabels: [0, 0.25, 0.5, 0.75, 1].map((f) => ({ t: lab(sessions[s0 + Math.round(f * (len - 1))]), left: 'calc((100% - 72px) * ' + f + ')', tf: f === 0 ? 'none' : f === 1 ? 'translateX(-100%)' : 'translateX(-50%)' })),
      chartAria: view === 'groups' ? 'Group levels on a log scale' : view === 'premium' ? 'IG premium, ' + DD.p[0] + ' bp in June to ' + DD.p[N - 1] + ' bp now' : 'AI CDS from ' + first + ' to ' + v + ' bp against CDX IG from ' + b0 + ' to ' + bench + ' bp',
      tabRows: tabRows,
      backTag: firstLive > 0 ? 'BACK-CALCULATED BEFORE ' + LAB(sessions[firstLive]) : 'LIVE SERIES',
      tlSummary: 'AI CDS ' + (v >= first ? 'rose' : 'fell') + ' from ' + first + ' bp on ' + lab(sessions[0]) + ' ' + sessions[0].slice(0, 4) + ' to ' + v + ' bp on ' + lab(L.session) + ' ' + year + ', range ' + loV + '–' + hiV + ' bp; ' + partialCount + ' sessions on partial data, ' + backCount + ' sessions back-calculated. ' + ((SE.notes || []).find((n) => n.code === 'ROLL') || { text: '' }).text,
      // attribution
      attrMeta: LAB(prevIso) + ' → ' + LAB(L.session),
      attrTldr: topC ? 'Today’s ' + (total > 0 ? 'rise' : 'dip') + ' was ' + (share >= 0.5 ? 'mostly ' : 'led by ') + topC.name + ': ' + sgn(topC.contribution, 1) + ' of the ' + sgn(total, 1) + ' bp.' : 'The index did not move today.',
      attrTotal: total === 0 ? '0.0' : sgn(total, 1), attrTotalColor: tone(total), attrMove: L.move.start + '→' + L.move.end,
      wfFrom: lab(prevIso), wfStart: L.move.start, wfTo: lab(L.session), wfEnd: L.move.end,
      wfGroups: AG.map((g) => ({ t: g[1].charAt(0) + g[1].slice(1).toLowerCase(), v: g[2] === 0 ? '0.0' : sgn(g[2], 1), color: tone(g[2]) })),
      links: links, atRows: atRows, atGroups: atGroups,
      // roster
      roster: roster,
      rosterTldr: 'Same “AI” label, very different risk: ' + widest[1] + ' costs ' + mult + '× ' + tightest[1] + ' to insure. Without ' + L.influence.name + ' the index would be ' + L.influence.without + ' bp (' + sgn(L.influence.pct, 1) + '%).',
      // method
      methodMeta: L.method + ' · SERIES ' + L.series + ' · ' + L.trades + ' TRADES IN, ONE NUMBER OUT', tradesStage: '01 · ' + L.trades + ' TRADES, ' + LAB(L.session),
      errTxt: '±' + L.index.error + ' bp std error', fixNote: prelim ? lab(L.session) + ' fixes on ' + lab(L.fixes_on) + '.' : lab(L.session) + ' is fixed.',
      // data
      cite: CITE, flagStatusK: L.status.toUpperCase(), flagStatus: prelim ? lab(L.session) + '; fixes ' + lab(L.fixes_on) + '.' : lab(L.session) + '.',
      flagPartial: partialCount + ' sessions on partial data.', flagBack: backCount + ' sessions' + (firstLive > 0 ? ' before ' + lab(sessions[firstLive]) : '') + '.',
      flagRoll: kRoll >= 0 ? lab(sessions[kRoll]) + ': series 1 → 2.' : 'none yet.',
      csvHref: 'https://beta.aistress.si/#data', jsonHref: 'https://beta.aistress.si/api/series?from=2026-06-25',
      copyLabel: st.copied ? 'COPIED' : 'COPY',
      copyCite: () => { try { const p = navigator.clipboard && navigator.clipboard.writeText(CITE); if (p && p.catch) p.catch(() => {}); } catch (err) { /* clipboard unavailable */ } this.setState({ copied: true }); },
      footer: 'AI CDS · METHOD ' + L.method + ' · SERIES ' + L.series + ' · SESSION ' + LAB(L.session) + ' ' + year + ' · COMPUTED ' + computedTxt.toUpperCase() + ' · NOT INVESTMENT ADVICE'
    };
  }
}

// ---------------------------------------------------------------------------
// Boot: fetch the snapshot, render, refresh every five minutes.
// ---------------------------------------------------------------------------
async function load() {
  try {
    const r = await fetch('/api/situation-room', { cache: 'no-store' });
    if (!r.ok) throw new Error('feed returned ' + r.status);
    window.SNAP = await r.json();
    if (!comp) comp = new Component({ sweep: true });
    render();
  } catch (e) {
    if (!window.SNAP) {
      const root = document.getElementById('root');
      root.innerHTML = '<div id="boot">THE LIVE FEED IS NOT ANSWERING RIGHT NOW<br><span style="color:#8B97A8">' + String(e.message || e).replace(/</g, '&lt;') + '</span><button type="button" id="retry">TRY AGAIN</button></div>';
      document.getElementById('retry').addEventListener('click', load);
    }
  }
}
load();
setInterval(load, 5 * 60 * 1000);

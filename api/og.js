// GET /api/og -> 1200x630 PNG share card (satori draws it, resvg rasterizes it): the AI credit spread (proposed v0.3), the two
// CDS levels behind it, and the official v0.2 gap until January, plus live context.
// Used as og:image for the site and for every /s/<stamp> share link. On any failure it
// redirects to the static /og.png so a shared link never shows a broken card.
const fs = require('fs');
const path = require('path');
const { loadData, computeIndex, liveIndex, getLiveContext, fmtDay, MON, baseUrl } = require('./_acsi');

const C = { bg: '#09090a', card: '#111114', line: '#212125', line2: '#2b2b30', track: '#1b1b1f', fg: '#ededef', fg2: '#c4c4ca', muted: '#8a8a92', dim: '#5d5d65', green: '#45b08c', amber: '#d8a03d', orange: '#e2773f', red: '#e5534b' };
const BAND_C = { Calm: C.green, Elevated: C.amber, Stressed: C.orange, Distressed: C.red };

let FONTS = null;
const fonts = () => {
  if (FONTS) return FONTS;
  const f = (file) => fs.readFileSync(path.join(__dirname, '_fonts', file));
  FONTS = [
    { name: 'Inter', data: f('inter-latin-400-normal.woff'), weight: 400, style: 'normal' },
    { name: 'Inter', data: f('inter-latin-700-normal.woff'), weight: 700, style: 'normal' },
    { name: 'Inter', data: f('inter-latin-800-normal.woff'), weight: 800, style: 'normal' },
    { name: 'Mono', data: f('jetbrains-mono-latin-400-normal.woff'), weight: 400, style: 'normal' },
    { name: 'Mono', data: f('jetbrains-mono-latin-600-normal.woff'), weight: 600, style: 'normal' },
  ];
  return FONTS;
};

// Minimal element builder for satori: every div is a flex container.
const h = (type, style, ...children) => {
  const kids = children.flat().filter((c) => c !== null && c !== undefined && c !== false);
  const props = { style: type === 'div' ? Object.assign({ display: 'flex' }, style) : style };
  if (kids.length) props.children = kids.length === 1 ? kids[0] : kids;
  return { type, props };
};
const mono = (size, color, weight, extra) => Object.assign({ fontFamily: 'Mono', fontSize: size, color, fontWeight: weight || 400 }, extra || {});

const longDate = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()].toUpperCase() + ' ' + d.getUTCFullYear(); };
const stamp = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const p = (n) => String(n).padStart(2, '0');
  return d.getUTCDate() + ' ' + MON[d.getUTCMonth()].toUpperCase() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC';
};

const SIDE_W = 470, SCALE_BP = 1500;
// One CDS level on a 0 to 1,500 bp bar, with the 1,000 bp line where credit is usually called distressed.
function cdsBlock(label, bp, when) {
  const col = bp >= 1000 ? C.red : bp >= 500 ? C.orange : C.amber;
  const fill = Math.round(SIDE_W * Math.max(4, Math.min(SCALE_BP, bp || 0)) / SCALE_BP);
  const mark = Math.round(SIDE_W * 1000 / SCALE_BP);
  return h('div', { flexDirection: 'column', width: SIDE_W },
    h('div', mono(17, C.muted, 400, { letterSpacing: 2 }), label),
    h('div', { alignItems: 'flex-end', marginTop: 6 },
      h('div', { fontFamily: 'Inter', fontWeight: 800, fontSize: 76, lineHeight: 1, letterSpacing: -3, color: C.fg }, bp == null ? '—' : Math.round(bp).toLocaleString('en-US')),
      h('div', mono(20, C.dim, 400, { marginLeft: 10, marginBottom: 8 }), 'bp'),
      when ? h('div', mono(16, C.muted, 400, { marginLeft: 18, marginBottom: 10, letterSpacing: 1 }), when.toUpperCase()) : null),
    h('div', { marginTop: 14, width: SIDE_W, height: 12, borderRadius: 6, backgroundColor: C.track, position: 'relative' },
      h('div', { width: fill, height: 12, borderRadius: 6, backgroundColor: col }),
      h('div', { position: 'absolute', left: mark, top: -5, width: 2, height: 22, backgroundColor: C.red })));
}

function card(I, live, now = new Date()) {
  const LV = live && live.cds ? liveIndex(I, live.cds, now) : null;
  const official = I.G === null ? '—' : (I.G >= 0 ? '+' : '−') + Math.abs(I.G).toFixed(1);
  const logo = h('svg', { width: 24, height: 24 }, { type: 'path', props: { d: 'M5 22 L12 15 L17 18.5 L27 8', stroke: C.green, strokeWidth: 3, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } });
  logo.props.viewBox = '0 0 32 32';
  // With a live reading the card shows its spread, or that it is withheld today, with each name's latest session; it
  // never falls back to the edition's spread. Without one it shows the edition. Components are the sessions behind S.
  const useLive = !!LV, liveHasS = !!(LV && Number.isFinite(LV.S) && LV.spread_sources);
  const S = useLive ? (liveHasS ? LV.S : null) : Number.isFinite(I.S) ? I.S : null;
  const src = useLive ? (liveHasS ? LV.spread_sources : { CRWV: LV.c, ORCL: LV.o }) : I.spreadLevels;
  const cw = src ? src.CRWV : null, oc = src ? src.ORCL : null;
  const when = (p) => (p && p.date ? fmtDay(p.date) + (p.trades ? ' · ' + p.trades + (Number(p.trades) === 1 ? ' TRADE' : ' TRADES') : '') : null);
  const items = live && live.items ? live.items.filter((it) => it.k !== 'crwv' && it.k !== 'orcl') : [];
  const bottom = items.length
    ? h('div', { width: 1080, alignItems: 'center', flexWrap: 'wrap' },
        h('div', { alignItems: 'center', marginRight: 28 },
          h('div', { width: 12, height: 12, borderRadius: 6, backgroundColor: C.green, boxShadow: '0 0 0 5px rgba(69,176,140,.22)' }),
          h('div', mono(16, C.green, 600, { marginLeft: 13, letterSpacing: 1 }), 'LIVE CONTEXT')),
        items.map((it, i) => h('div', { alignItems: 'baseline', marginRight: i === items.length - 1 ? 0 : 28 },
          h('div', mono(16, C.muted, 400), it.label),
          h('div', mono(20, C.fg, 600, { marginLeft: 9 }), it.value))))
    : h('div', mono(17, C.muted, 400), 'Proposed v0.3 headline · official v0.2 reading until January · data to ' + longDate(I.asOf));

  return h('div', { width: 1200, height: 630, backgroundColor: C.bg, color: C.fg, fontFamily: 'Inter', position: 'relative' },
   h('div', { position: 'absolute', left: 60, top: 46, width: 1080, height: 542, flexDirection: 'column' },
    h('div', { width: 1080, justifyContent: 'space-between', alignItems: 'center' },
      h('div', { alignItems: 'center' },
        h('div', { width: 40, height: 40, borderRadius: 10, backgroundColor: C.card, border: '1px solid ' + C.line2, alignItems: 'center', justifyContent: 'center' }, logo),
        h('div', mono(22, C.fg, 600, { marginLeft: 14, letterSpacing: 2 }), 'ACSI'),
        h('div', mono(18, C.dim, 400, { marginLeft: 14, letterSpacing: 2 }), 'AI CREDIT STRESS INDEX')),
      h('div', mono(18, C.muted, 400), 'aistress.si')),
    h('div', { width: 1080, flexGrow: 1, marginTop: 24 },
      h('div', { flexDirection: 'column', width: 562, justifyContent: 'center' },
        h('div', mono(18, useLive ? C.green : C.muted, useLive ? 600 : 400, { letterSpacing: 2 }), useLive ? 'AI CREDIT SPREAD · CDS AS OF ' + longDate(LV.date) : 'AI CREDIT SPREAD · WEEKLY · ' + longDate(I.asOf)),
        h('div', { alignItems: 'flex-end', marginTop: 4 },
          h('div', { fontFamily: 'Inter', fontWeight: 800, fontSize: 172, lineHeight: 1, letterSpacing: -8, color: C.fg }, S === null ? '—' : Math.round(S).toLocaleString('en-US')),
          h('div', mono(28, C.muted, 400, { marginLeft: 14, marginBottom: 24 }), 'bp')),
        h('div', { fontFamily: 'Inter', fontWeight: 700, fontSize: 30, lineHeight: 1.2, letterSpacing: -1, color: C.fg2, marginTop: 10, width: 540 },
          S === null ? (LV ? 'No AI credit spread today: each name needs a CDS session of 3 or more trades in 10 days.' : 'No AI credit spread at this edition: each name needs a CDS session of 3 or more trades.') : 'Insuring CoreWeave and Oracle debt costs ' + (S / 100).toFixed(1) + '% a year, on average.'),
        h('div', mono(16, C.muted, 400, { marginTop: 14, letterSpacing: 1 }), 'PROPOSED v0.3 · OFFICIAL v0.2 GAP ' + official + ' (' + fmtDay(I.asOf).toUpperCase() + ')')),
      h('div', { width: 518, flexDirection: 'column', justifyContent: 'center', paddingLeft: 47, borderLeft: '1px solid ' + C.line },
        cdsBlock('COREWEAVE · 5Y CDS', cw && cw.bp, when(cw)),
        h('div', { height: 34 }),
        cdsBlock('ORACLE · 5Y CDS', oc && oc.bp, when(oc)))),
    h('div', { width: 1080, borderTop: '1px solid ' + C.line, paddingTop: 20, marginTop: 22 }, bottom)));
}

module.exports = async (req, res) => {
  try {
    const satori = require('satori').default || require('satori');
    const { Resvg } = require('@resvg/resvg-js');
    const I = computeIndex(loadData());
    const q = req.query || {};
    const live = q.live === '0' ? null : await getLiveContext(baseUrl(req));
    const svg = await satori(card(I, live, new Date()), { width: 1200, height: 630, fonts: fonts() });
    const buf = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    res.statusCode = 200;
    res.setHeader('content-type', 'image/png');
    // A stamped URL is not immutable storage. Never present a week-old cached live mark.
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=60');
    res.setHeader('content-length', String(buf.length));
    res.end(buf);
  } catch (e) {
    console.error('og card failed:', e && e.stack || e);
    res.statusCode = 302;
    res.setHeader('location', '/og.png');
    res.setHeader('cache-control', 'public, s-maxage=60');
    res.end();
  }
};
module.exports.card = card;

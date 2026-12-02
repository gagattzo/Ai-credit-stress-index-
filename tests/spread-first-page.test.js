// From 2 December 2026 the page shows the proposed v0.3 AI credit spread first and keeps the v0.2 gap as the official
// reading until January. These tests run the page's own code paths: the live headline, the outage fallback, the ticker
// and the share card.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const core = require('../headline');
const api = require('../api/_acsi');
const og = require('../api/og');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const load = (date) => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'e', date, 'data.js'), 'utf8'), ctx);
  return JSON.parse(JSON.stringify(ctx.window.ACSI_DATA));
};
const D = load('2026-11-27');
const I = api.computeIndex(D);  // the 27 Nov edition: spread 756 bp from its qualifying sessions
const quality = { status: 'complete', calculation_eligible: true, available_dates: ['2026-11-30', '2026-12-01'],
  missing_dates: [], invalid_dates: [], error_dates: [] };
const cds = { decoder_version: 'dtcc-attested-v3', source_quality: quality, entities: [
  { id: 'CRWV', series: [{ date: '2026-11-23', bp: 1139, trades: 4 }, { date: '2026-11-24', bp: 1373, trades: 1 }, { date: '2026-12-01', bp: 1224, trades: 4 }] },
  { id: 'ORCL', series: [{ date: '2026-11-24', bp: 365, trades: 24 }, { date: '2026-11-25', bp: 373, trades: 11 }, { date: '2026-11-30', bp: 361, trades: 9 }, { date: '2026-12-01', bp: 359, trades: 4 }] }] };
const now = new Date('2026-12-02T12:00:00Z');
const live = core.liveIndex(I, cds, now);

const node = () => ({ textContent: '', hidden: false, style: {}, classList: { add() {}, remove() {}, toggle() {} }, children: [],
  replaceChildren() { this.children = []; }, append(...v) { this.children.push(...v); }, appendChild(v) { this.children.push(v); return v; } });
const text = (n) => (typeof n === 'string' ? n : (n.textContent || '') + n.children.map(text).join(''));

test('the live headline shows the spread first and keeps the gap as the official reading', () => {
  const start = html.indexOf('  var renderAcsiLive = function');
  const end = html.indexOf('\n  (function () {', start);
  const nodes = {};
  const el = (tag, cls, t) => { const n = node(); if (t != null) n.textContent = t; return n; };
  const ctx = { console, window: { ACSI_HEADLINE: { liveIndex: (i, c) => core.liveIndex(i, c, now) } }, D, ED: D.edition[0], IDX: { ...I },
    scores: I.fin.map((r) => ({ id: r.id, side: 'financing', status: 'fresh', score_exact: r.score, score_open: r.open })),
    loanMedian: { latest_date: I.loanDate }, DAY: 86400000, LIVEIDX: null, EDITIONS: [], LIVE: {}, C: { fg2: '', green: 'g', orange: 'o' }, BAND_C: {},
    document: { body: node() }, $: (id) => nodes[id] || (nodes[id] = node()), el,
    d3: { utcFormat: () => (d) => d.toISOString().slice(0, 10), format: () => (x) => String(Math.round(x)) },
    signed1: (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1), fmtShort: (x) => x, band: () => '', drawLiveSpark() {}, swapRating() { return null; },
    showHeadlineUnavailable() { throw Error('unexpected fallback'); } };
  vm.runInNewContext(html.slice(start, end) + '\nrenderAcsiLive(' + JSON.stringify(cds) + ');', ctx);
  assert.equal(nodes['spread-num'].textContent, live.spreadText);
  assert.equal(live.spreadText, '792');
  assert.equal(nodes['hl-b'].textContent, '7.9% a year, on average.');
  assert.equal(nodes['gap-num'].textContent, ctx.signed1(live.G));
  assert.equal(nodes['spread-chg'].hidden, false);
  // a session earlier (30 Nov) the spread was (1,139 + 361) / 2 = 750 bp: CoreWeave's one-trade 24 Nov session does not
  // set it. The change is shown in bp, not in gap points.
  assert.match(text(nodes['spread-chg']), /▲ 42 bp/);
  assert.match(text(nodes['spread-lbl']), /AI CREDIT SPREAD/);
});

test('when the CDS headline is unavailable, the page shows the edition spread and says it is frozen', () => {
  const fallback = html.slice(html.indexOf('  var showHeadlineUnavailable = function'), html.indexOf('  // Loader: same-origin API'));
  const nodes = {};
  const ctx = { EDS: 756, LIVEIDX: null, IDX: { ...I }, ED: { as_of: '2026-11-27', method: 'v0.2' }, TICK_BASE: [], LIVE: {}, C: {}, BAND_C: {},
    band: () => 'Calm', gapText: () => I.gapText, document: { body: node() }, $: (id) => nodes[id] || (nodes[id] = node()), el: node, renderTicker() {} };
  vm.createContext(ctx);
  vm.runInContext(fallback + '\nshowHeadlineUnavailable();', ctx);
  assert.equal(nodes['spread-num'].textContent, '756');
  assert.equal(nodes['spread-lbl'].textContent, 'AI CREDIT SPREAD · WEEKLY 2026-11-27');
  assert.equal(nodes['spread-chg'].hidden, true);
  assert.equal(nodes['hl-b'].textContent, '7.6% a year, on average.');
  assert.equal(nodes['gap-num'].textContent, I.gapText);
});

test('the ticker leads with the spread and follows the live reading', () => {
  const ticker = html.slice(html.indexOf('  function renderTicker(items)'), html.indexOf('  // ---------- chart stats'));
  const nodes = {};
  const n2 = (tag, cls, t = '') => ({ textContent: t, style: {}, children: [], attributes: {}, setAttribute(k, v) { this.attributes[k] = v; },
    replaceChildren() { this.children = []; }, appendChild(v) { this.children.push(v); return v; } });
  const ctx = { LIVEIDX: live, IDX: { ...I }, ED: { as_of: '2026-11-27' }, C: {}, BAND_C: {}, band: () => 'Calm', signed1: (v) => String(v),
    $: (id) => nodes[id] || (nodes[id] = n2()), el: n2 };
  vm.createContext(ctx);
  vm.runInContext(ticker + "\nrenderTicker([{s:'AI credit spread',v:'873 bp',c:'proposed v0.3',n:'Weekly 2026-11-27'}]);", ctx);
  const row = nodes.ticker.children[0].children[0];
  assert.equal(row.children[0].textContent, 'AI credit spread');
  assert.equal(row.children[1].textContent, '792 bp');
  assert.equal(row.children.at(-1).textContent, 'CDS headline ' + live.date);
});

test('the page no longer sells the gap or prints a missing bond price', () => {
  assert.ok(!html.includes('Share the gap'));
  assert.ok(!html.includes('href="#c-flip"'));
  assert.ok(!html.includes('f1.price'));
  assert.ok(!html.includes('the index scores its bonds'));
  assert.ok(html.includes('Official reading until January'));
  assert.ok(html.includes('id="spread-num"'));
  for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
});

test('the share card leads with the spread, live and weekly, and names the official gap', () => {
  const flat = (t) => JSON.stringify(t);
  const liveCard = flat(og.card(I, { items: [], cds }, now));
  assert.ok(liveCard.includes('AI CREDIT SPREAD · CDS AS OF'));
  assert.ok(liveCard.includes('"792"'));
  // the official gap on the card is the weekly edition's, not the live research reading
  assert.ok(liveCard.includes('OFFICIAL v0.2 GAP +67.8 (27 NOV)'));
  assert.ok(!liveCard.includes(live.gapText));
  const weekly = flat(og.card(I, null, now));
  assert.ok(weekly.includes('AI CREDIT SPREAD · WEEKLY'));
  assert.ok(weekly.includes('"756"'));
  assert.ok(weekly.includes('"1,139"') && weekly.includes('"373"'));  // the qualifying sessions, not the one-trade print
});

test('a thin latest session is named next to the level the spread uses, and a withheld spread says so', () => {
  const start = html.indexOf('  var renderAcsiLive = function');
  const end = html.indexOf('\n  (function () {', start);
  const run = (data) => {
    const nodes = {};
    const el = (tag, cls, t) => { const n = node(); if (t != null) n.textContent = t; return n; };
    const ctx = { console, window: { ACSI_HEADLINE: { liveIndex: (i, c) => core.liveIndex(i, c, now) } }, D, ED: D.edition[0], IDX: { ...I },
      scores: I.fin.map((r) => ({ id: r.id, side: 'financing', status: 'fresh', score_exact: r.score, score_open: r.open })),
      loanMedian: { latest_date: I.loanDate }, DAY: 86400000, LIVEIDX: null, EDITIONS: [], LIVE: {}, C: { fg2: '', green: 'g', orange: 'o' }, BAND_C: {},
      document: { body: node() }, $: (id) => nodes[id] || (nodes[id] = node()), el,
      d3: { utcFormat: () => (d) => d.toISOString().slice(0, 10), format: () => (x) => String(Math.round(x)) },
      signed1: (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1), fmtShort: (x) => x, band: () => '', drawLiveSpark() {}, swapRating() { return null; },
      showHeadlineUnavailable() { throw Error('unexpected fallback'); } };
    vm.runInNewContext(html.slice(start, end) + '\nrenderAcsiLive(' + JSON.stringify(data) + ');', ctx);
    return nodes;
  };
  // CoreWeave's latest session is thin (1 trade on 1 Dec): the spread keeps 23 Nov's 4-trade level, the gap uses 1 Dec.
  const thin = structuredClone(cds);
  thin.entities[0].series = [{ date: '2026-11-23', bp: 1139, trades: 4 }, { date: '2026-12-01', bp: 1300, trades: 1 }];
  let nodes = run(thin);
  assert.equal(nodes['spread-num'].textContent, String(Math.round((1139 + 359) / 2)));
  const rows = text(nodes['lv-why']);
  assert.match(rows, /1139 bp/);
  assert.match(rows, /The official gap uses 1300 bp \(2026-12-01, 1 trade\), too thin a session for the spread/);
  // No qualifying CoreWeave session within 10 days: the spread is withheld and the headline says why.
  const none = structuredClone(cds);
  none.entities[0].series = [{ date: '2026-12-01', bp: 1300, trades: 2 }];
  nodes = run(none);
  assert.equal(nodes['spread-num'].textContent, '—');
  assert.equal(nodes['spread-chg'].hidden, true);
  assert.match(nodes['hl-a'].textContent + ' ' + nodes['hl-b'].textContent, /No AI credit spread today: each name needs a CDS session of 3 or more trades/);
  assert.notEqual(nodes['gap-num'].textContent, '—');
});

test('the share card shows a withheld live spread as withheld, never the edition number', () => {
  const thin = structuredClone(cds);
  thin.entities[0].series = [{ date: '2026-12-01', bp: 1300, trades: 2 }];  // CoreWeave: no 3-trade session in 10 days
  const c = JSON.stringify(og.card(I, { items: [], cds: thin }, now));
  assert.ok(c.includes('AI CREDIT SPREAD · CDS AS OF'));
  assert.ok(c.includes('No AI credit spread today'));
  assert.ok(!c.includes('"756"'));
  assert.ok(c.includes('1 DEC · 2 TRADES'));
});

test('the outage fallback resets both halves of the headline after a withheld reading', () => {
  const fallback = html.slice(html.indexOf('  var showHeadlineUnavailable = function'), html.indexOf('  // Loader: same-origin API'));
  const nodes = {};
  const ctx = { EDS: 756, LIVEIDX: null, IDX: { ...I }, ED: { as_of: '2026-11-27', method: 'v0.2' }, TICK_BASE: [], LIVE: {}, C: {}, BAND_C: {},
    band: () => 'Calm', gapText: () => I.gapText, document: { body: node() }, $: (id) => nodes[id] || (nodes[id] = node()), el: node, renderTicker() {} };
  vm.createContext(ctx);
  ctx.$('hl-a').textContent = 'No AI credit spread today:';
  vm.runInContext(fallback + '\nshowHeadlineUnavailable();', ctx);
  assert.equal(nodes['hl-a'].textContent + ' ' + nodes['hl-b'].textContent, 'Insuring CoreWeave and Oracle debt costs 7.6% a year, on average.');
});

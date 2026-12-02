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
const I = api.computeIndex(D);
const quality = { status: 'complete', calculation_eligible: true, available_dates: ['2026-11-30', '2026-12-01'],
  missing_dates: [], invalid_dates: [], error_dates: [] };
const cds = { decoder_version: 'dtcc-attested-v3', source_quality: quality, entities: [
  { id: 'CRWV', series: [{ date: '2026-11-24', bp: 1373, trades: 1 }, { date: '2026-12-01', bp: 1224, trades: 4 }] },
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
  // a day earlier (30 Nov) the spread was (1,373 + 361) / 2 = 867 bp; the change is shown in bp, not in gap points
  assert.match(text(nodes['spread-chg']), /▼ 75 bp/);
  assert.match(text(nodes['spread-lbl']), /AI CREDIT SPREAD/);
});

test('when the CDS headline is unavailable, the page shows the edition spread and says it is frozen', () => {
  const fallback = html.slice(html.indexOf('  var showHeadlineUnavailable = function'), html.indexOf('  // Loader: same-origin API'));
  const nodes = {};
  const ctx = { EDS: 873, LIVEIDX: null, IDX: { ...I }, ED: { as_of: '2026-11-27', method: 'v0.2' }, TICK_BASE: [], LIVE: {}, C: {}, BAND_C: {},
    band: () => 'Calm', gapText: () => I.gapText, document: { body: node() }, $: (id) => nodes[id] || (nodes[id] = node()), el: node, renderTicker() {} };
  vm.createContext(ctx);
  vm.runInContext(fallback + '\nshowHeadlineUnavailable();', ctx);
  assert.equal(nodes['spread-num'].textContent, '873');
  assert.equal(nodes['spread-lbl'].textContent, 'AI CREDIT SPREAD · WEEKLY 2026-11-27');
  assert.equal(nodes['spread-chg'].hidden, true);
  assert.equal(nodes['hl-b'].textContent, '8.7% a year, on average.');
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
  assert.ok(weekly.includes('"873"'));
  assert.ok(weekly.includes('"1,373"') && weekly.includes('"373"'));
});

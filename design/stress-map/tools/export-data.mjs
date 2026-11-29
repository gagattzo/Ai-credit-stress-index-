// Regenerates the Stress Map handoff data.
//   node design/stress-map/tools/export-data.mjs
// 1. data/illustrative/<universe>.json — the prototype's ILLUSTRATIVE dataset in the tile contract shape
//    (same numbers the canvas shows; logic lifted from source/StressMap.dc.html).
// 2. data/real-universe-skeleton.json — the real 19-group basket from data/acsi_bond_*.json,
//    statuses only. Public prices are withheld (publication_rights_unverified), so every value is null.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const repo = join(root, '..', '..');

// ---- 1. illustrative data, reusing the prototype's own code ---------------------------------
const html = readFileSync(join(root, 'source', 'StressMap.dc.html'), 'utf8');
const script = html.split('data-dc-script')[1].split('</script>')[0];
const lib = script.slice(script.indexOf('const GROUPS'), script.indexOf('class Component'));
const P = new Function(lib + '\nreturn { GROUPS, ROWS, DATES, rowsFor, series, rng, OBS, LAST };')();

const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const iso = (s) => { const [d, m] = s.split(' '); return new Date(Date.UTC(2026, MON[m], +d)).toISOString().slice(0, 10); };
const ISO_DATES = P.DATES.map(iso);
const STATUS = { f: 'fresh', c: 'carried', i: 'insufficient_history', n: 'no_eligible_price', w: 'withheld' };
const OBS_ISO = '2026-11-27', LAST_ISO = '2026-11-24';

function instruments(b) {
  const r = P.rng(b.id + 'x'), n = Math.max(1, b.b), show = Math.min(n, 6), out = [];
  for (let k = 0; k < show; k++) {
    const yr = 2028 + k * 2 + (r() < 0.5 ? 0 : 1);
    const off = Math.round((r() - 0.5) * (b.l || 400) * 0.12);
    const o = { id: `${b.id}-${k + 1}`, description: b.id === 'bgnt' ? 'Project bond · 2049' : `Senior notes · ${yr}`, maturity_year: b.id === 'bgnt' ? 2049 : yr, spread_bp: null, observation_date: null, status: 'no_eligible_trade' };
    if (b.st === 'f') {
      if (n >= 3 && k === show - 1) Object.assign(o, { status: 'excluded', status_note: '2 trades', observation_date: '2026-11-21' });
      else Object.assign(o, { status: 'eligible', spread_bp: b.l + off, observation_date: OBS_ISO });
    } else if (b.st === 'c') Object.assign(o, { status: 'carried', spread_bp: b.l + off, observation_date: LAST_ISO });
    else if (b.st === 'i') Object.assign(o, { status: 'eligible', status_note: 'new issue', spread_bp: b.l + off, observation_date: OBS_ISO });
    else if (b.st === 'w') Object.assign(o, { status: 'withheld', observation_date: '2026-11-25' });
    out.push(o);
  }
  return { instruments: out, instruments_total: n };
}

function borrower(b) {
  const s = P.series(b);
  return {
    id: b.id, display_name: b.n, segment_id: b.g, status: STATUS[b.st],
    spread_bp: b.st === 'f' || b.st === 'i' ? b.l : null,
    last_observed_spread_bp: b.st === 'c' ? b.l : null,
    change_5d_bp: b.st === 'f' ? b.d : null,
    observation_date: b.st === 'c' ? null : OBS_ISO,
    last_observed_date: b.st === 'c' ? LAST_ISO : null,
    comparison_start_date: b.st === 'f' ? ISO_DATES[24] : null,
    withheld_reason: b.st === 'w' ? b.why : null,
    bonds_count: b.b, eligible_trades: b.tr,
    window: { start: ISO_DATES[24], end: OBS_ISO, trading_days: 5 },
    history: ISO_DATES.map((d, i) => ({ date: d, spread_bp: s.v[i], kind: s.v[i] == null ? 'missing' : s.kind[i] === 'c' ? 'carried' : 'observed' })),
    ...instruments(b)
  };
}

const MODULE = { full: 'ok', small: 'ok', sparse: 'ok', unavailable: 'ok', feeddown: 'feed_unavailable', empty: 'empty' };
for (const u of Object.keys(MODULE)) {
  const rows = P.rowsFor(u);
  const total = u === 'empty' ? 20 : rows.length;
  const doc = {
    illustrative: true,
    note: 'ILLUSTRATIVE DATA for design and front-end development only. Companies are layout examples, not index constituents. Do not publish as market data.',
    universe: u, module_status: MODULE[u], method_version: 'design-illustrative',
    observation_date: u === 'feeddown' ? null : OBS_ISO,
    last_published_date: u === 'feeddown' ? LAST_ISO : null,
    last_checked: '2026-11-28T06:10:00Z',
    benchmark_label: '[benchmark]',
    coverage: { total, priced: rows.filter((r) => r.st === 'f' || r.st === 'i').length, comparable: rows.filter((r) => r.st === 'f').length },
    legend: { change_edges_bp: [10, 25, 50, 100], level_edges_bp: [150, 300, 600, 1000, 1500], provisional: true },
    trading_dates: ISO_DATES,
    segments: P.GROUPS.map(([id, label]) => ({ id, label })),
    borrowers: rows.map(borrower)
  };
  writeFileSync(join(root, 'data', 'illustrative', `${u}.json`), JSON.stringify(doc, null, 2) + '\n');
}

// ---- 2. real basket skeleton (statuses only) -----------------------------------------------
const universe = JSON.parse(readFileSync(join(repo, 'data', 'acsi_bond_universe_latest.json'), 'utf8'));
const inputs = JSON.parse(readFileSync(join(repo, 'data', 'acsi_bond_inputs_daily.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(repo, 'data', 'acsi_bond_manifest.json'), 'utf8'));

// PROPOSED segment rows from tenant_group. Needs owner review before it is shown publicly.
const segmentOf = (t) => /Neo-Cloud/i.test(t) ? 'neocloud' : /Hyperscale|CoreSite/i.test(t) ? 'hyperscale_colo' : /Core Scientific|TeraWulf|Cipher/i.test(t) ? 'miner_hpc' : 'ai_campus';
const nameOf = (t, g) => (t.match(/\(([^)]+)\)\s*$/) || [null, g])[1];

const dates = [...new Set(inputs.map((x) => x.date))].sort();
const byDate = {};
for (const x of inputs) ((byDate[x.date] ||= {})[x.issuer_group] ||= []).push(x.status);
const fresh = (d, g) => (byDate[d]?.[g] || []).includes('active');
const latest = dates[dates.length - 1], five = dates[dates.length - 6];

const groups = {};
for (const b of universe) {
  const g = (groups[b.issuer_group] ||= { issuer_group: b.issuer_group, display_name: nameOf(b.tenant_group, b.issuer_group), tenant_group: b.tenant_group, segment_id: segmentOf(b.tenant_group), bonds: [] });
  g.bonds.push({ id: b.id, description: b.description, maturity_date: b.maturity_date, is_144a: b.is_144a, status: b.status, last_trade_date: b.last_trade_date, stale_sessions: b.stale_sessions });
}
const borrowers = Object.values(groups).map((g) => {
  const st = byDate[latest]?.[g.issuer_group] || [];
  const tileStatus = st.includes('active') ? 'fresh' : st.includes('carried') ? 'carried' : 'no_eligible_price';
  return Object.assign(g, {
    collection_status_latest: tileStatus,
    comparable_5d_proxy: fresh(latest, g.issuer_group) && fresh(five, g.issuer_group),
    spread_bp: null, change_5d_bp: null,
    public_value_withheld_reason: 'publication_rights_unverified'
  });
});
const comparableByDay = dates.slice(5).map((d, i) => ({ date: d, fresh_groups: Object.keys(byDate[d] || {}).filter((g) => fresh(d, g)).length, comparable_5d_proxy: Object.keys(byDate[d] || {}).filter((g) => fresh(d, g) && fresh(dates[i], g)).length }));
writeFileSync(join(root, 'data', 'real-universe-skeleton.json'), JSON.stringify({
  note: 'Derived from data/acsi_bond_*.json in this repo. Statuses only: public prices, yields and spreads are withheld (manifest.publication_blockers). comparable_5d_proxy = a group had an active print today and five sessions earlier; it is a design estimate, not the method’s change rule. Segment ids are a proposal.',
  as_of: manifest.as_of, manifest_status: manifest.status, publication_eligible: manifest.publication_eligible,
  publication_blockers: manifest.publication_blockers, basket_size: manifest.basket_size, issuer_count: manifest.issuer_count,
  segments_proposed: [
    { id: 'neocloud', label: 'GPU neocloud' }, { id: 'miner_hpc', label: 'Miners turned HPC hosts' },
    { id: 'ai_campus', label: 'AI campus & data-center SPVs' }, { id: 'hyperscale_colo', label: 'Hyperscale & colocation' }
  ],
  coverage_by_day: comparableByDay,
  borrowers
}, null, 2) + '\n');
console.log('wrote illustrative:', Object.keys(MODULE).join(', '), '| real groups:', borrowers.length, '| latest', latest);

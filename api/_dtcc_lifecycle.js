// Bounded DTCC lifecycle reconstruction. Keep semantics aligned with harness/dtcc_lifecycle.py.
const REQUIRED_COLUMNS = [
  'Dissemination Identifier', 'Original Dissemination Identifier', 'Action type',
  'Event type', 'Event timestamp', 'Execution Timestamp', 'Expiration Date',
  'Underlying Asset Name', 'UPI Underlier Name', 'Underlier ID-Leg 1',
  'Fixed rate-Leg 1', 'Spread-Leg 1', 'Notional amount-Leg 1',
  'Notional currency-Leg 1', 'Other payment amount', 'Other payment type',
  'Other payment currency', 'UPI FISN', 'Package indicator',
  'Non-standardized term indicator', 'Post-priced swap indicator',
];
const ACTIONS = new Set(['NEWT', 'CORR', 'EROR', 'MODI', 'TERM']);
function validateColumns(columns) {
  const missing = REQUIRED_COLUMNS.filter((x) => !columns.includes(x)).sort();
  if (missing.length || new Set(columns).size !== columns.length) throw new Error(`DTCC schema mismatch: missing=${missing.join(', ')}${new Set(columns).size !== columns.length ? '; duplicate columns' : ''}`);
}
function validateRows(rows) {
  for (const row of rows) {
    if (['Package indicator', 'Non-standardized term indicator', 'Post-priced swap indicator'].some((k) => !['', 'TRUE', 'FALSE'].includes(String(row[k] || '').trim().toUpperCase()))) throw new Error('DTCC indicator outside documented blank/TRUE/FALSE domain');
  }
}
const IDENTITY_FIELDS = ['Underlying Asset Name', 'UPI Underlier Name', 'Underlier ID-Leg 1'];
function executionDay(row) {
  const d = String(row['Execution Timestamp'] || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = Date.parse(d + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null;
}
// input_impact (same as harness/dtcc_lifecycle.py): for every version of every record in a quarantined lineage, and every
// counted row with an unknown action or no identifier, the latest execution day and the number of unreadable execution
// days, keyed by impactEntity (default entityOf). A record naming no reference entity at all is UNIDENTIFIED; one that
// names another entity is left out. The headline reads this to decide whether a quarantine can touch its inputs.
function resolveLifecycle(rows, entityOf, impactEntity) {
  const variants = new Map(), edges = new Map(), counts = {}, impact = {};
  const add = (reason) => { counts[reason] = (counts[reason] || 0) + 1; };
  const edge = (id) => { if (!edges.has(id)) edges.set(id, new Set()); return edges.get(id); };
  const impactOf = impactEntity || entityOf;
  const touch = (row) => {
    const e = impactOf(row);
    const key = typeof e === 'string' && e ? e : (IDENTITY_FIELDS.some((k) => String(row[k] || '').trim()) ? null : 'UNIDENTIFIED');
    if (key === null) return;
    const x = impact[key] || (impact[key] = { latest_execution_date: null, invalid_execution_dates: 0 });
    const d = executionDay(row);
    if (d === null) x.invalid_execution_dates += 1;
    else if (x.latest_execution_date === null || d > x.latest_execution_date) x.latest_execution_date = d;
  };
  for (const row of rows) {
    const act = String(row['Action type'] || '').trim().toUpperCase();
    if (!ACTIONS.has(act)) { if (entityOf(row)) { add('unknown_action'); touch(row); } continue; }
    const id = String(row['Dissemination Identifier'] || '').trim();
    if (!id) { if (entityOf(row)) { add('missing_identifier'); touch(row); } continue; }
    if (!variants.has(id)) variants.set(id, []);
    variants.get(id).push(row);
    const parent = String(row['Original Dissemination Identifier'] || '').trim();
    edge(id);
    if (act !== 'NEWT' && parent) { edge(id).add(parent); edge(parent).add(id); }
  }
  const out = [], visited = new Set();
  let quarantined = 0, orphans = 0, cancelled = 0;
  for (const start of [...edges.keys()].sort()) {
    if (visited.has(start)) continue;
    const stack = [start], component = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (component.has(id)) continue;
      component.add(id);
      for (const v of edges.get(id)) if (!component.has(v)) stack.push(v);
    }
    component.forEach((id) => visited.add(id));
    const records = [...component].flatMap((id) => variants.get(id) || []);
    if (!records.some(entityOf)) continue;
    const reasons = new Set(), nodes = new Map();
    for (const id of component) {
      const versions = variants.get(id) || [];
      if (!versions.length) continue;
      const unique = new Set(versions.map((r) => JSON.stringify(Object.fromEntries(Object.keys(r).sort().map((k) => [k, r[k]])))));
      if (unique.size > 1) reasons.add('conflicting_identifier');
      nodes.set(id, versions[0]);
    }
    const roots = [...nodes].filter(([, r]) => r['Action type'] === 'NEWT');
    if (roots.length !== 1) reasons.add(roots.length ? 'multiple_roots' : 'orphan_lineage');
    const parents = new Map([...nodes].filter(([, r]) => r['Action type'] !== 'NEWT').map(([id, r]) => [id, String(r['Original Dissemination Identifier'] || '').trim()]));
    for (const id of nodes.keys()) {
      const seen = new Set(); let current = id;
      while (parents.has(current)) {
        if (seen.has(current)) { reasons.add('cyclic_lineage'); break; }
        seen.add(current); current = parents.get(current);
        if (!current || !nodes.has(current)) { reasons.add('orphan_lineage'); break; }
      }
    }
    if ([...nodes.values()].some((r) => r['Action type'] === 'EROR')) { cancelled += 1; if (!reasons.size) continue; }
    const prices = new Map([...nodes].filter(([, r]) => ['NEWT', 'CORR'].includes(r['Action type'])));
    const ancestor = (a, b) => { const seen = new Set(); while (parents.has(b) && !seen.has(b)) { seen.add(b); b = parents.get(b); if (b === a) return true; } return false; };
    let leaves = [...prices.keys()].filter((i) => ![...prices.keys()].some((j) => i !== j && ancestor(i, j)));
    if (leaves.length > 1) {
      const stamps = leaves.map((i) => { const s = String(prices.get(i)['Event timestamp'] || ''); return [i, /(?:Z|[+-]\d{2}:\d{2})$/.test(s) ? Date.parse(s) : NaN]; });
      if (stamps.some(([, t]) => !Number.isFinite(t)) || new Set(stamps.map(([, t]) => t)).size !== stamps.length) reasons.add('ambiguous_correction_order');
      else leaves = [stamps.sort((a, b) => b[1] - a[1])[0][0]];
    }
    if (reasons.size) { reasons.forEach(add); quarantined += 1; if (reasons.has('orphan_lineage')) orphans += 1; records.forEach(touch); continue; }
    if (leaves.length && entityOf(prices.get(leaves[0]))) out.push(prices.get(leaves[0]));
  }
  out.sort((a, b) => String(a['Execution Timestamp'] || '').localeCompare(String(b['Execution Timestamp'] || '')) || String(a['Dissemination Identifier'] || '').localeCompare(String(b['Dissemination Identifier'] || '')));
  const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return { rows: out, quality: { status: Object.keys(counts).length ? 'partial' : 'complete', issue_counts: sorted(counts),
    quarantined_lineages: quarantined, orphan_lineages: orphans, cancelled_lineages: cancelled,
    effective_trades: out.length, input_impact: sorted(impact), bounded_history: true, point_in_time_verified: false } };
}
module.exports = { REQUIRED_COLUMNS, validateColumns, validateRows, resolveLifecycle };

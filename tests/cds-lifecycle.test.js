const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ledger, slim, parseCSV, unzipFirst, sourceQuality, readSourceFile, intradayFor } = require('../api/cds')._test;
const { REQUIRED_COLUMNS } = require('../api/_dtcc_lifecycle');
const DAY = '2026-11-24';
const row = (id = '1', act = 'NEWT', parent = '', kw = {}) => ({
  'Dissemination Identifier': id, 'Action type': act, 'Original Dissemination Identifier': parent,
  'Underlying Asset Name': 'ORACLE', 'Execution Timestamp': DAY + 'T15:00:00Z',
  'Event timestamp': DAY + 'T15:00:00Z', 'Spread-Leg 1': '0.03', ...kw,
});
const build = (rows) => ledger([{ date: DAY, slim: slim(rows) }]);
const ids = (result) => [...result.values()].flat().map((r) => r['Dissemination Identifier']);

test('predecessor correction chain counts once, independent of order', () => {
  const rows = [row(), row('2', 'CORR', '1'), row('3', 'CORR', '2')];
  assert.deepEqual(ids(build(rows)), ['3']);
  assert.deepEqual(ids(build([...rows].reverse())), ['3']);
});
for (const target of ['1', '2', '3']) test(`cancel ${target} never resurrects another chain version`, () => {
  const result = build([row(), row('2', 'CORR', '1'), row('3', 'CORR', '2'), row('4', 'EROR', target)]);
  assert.deepEqual(ids(result), []); assert.equal(result.quality.cancelled_lineages, 1);
});
test('correction removing the tracked entity supersedes its old price', () => {
  assert.deepEqual(ids(build([row(), row('2', 'CORR', '1', { 'Underlying Asset Name': 'UNRELATED COMPANY' })])), []);
});
test('parallel root corrections require unambiguous event ordering', () => {
  const early = row('2', 'CORR', '1', { 'Event timestamp': DAY + 'T16:00:00Z' });
  const late = row('3', 'CORR', '1', { 'Event timestamp': DAY + 'T17:00:00Z' });
  assert.deepEqual(ids(build([late, row(), early])), ['3']);
  late['Event timestamp'] = early['Event timestamp'];
  const result = build([row(), late, early]);
  assert.deepEqual(ids(result), []); assert.equal(result.quality.issue_counts.ambiguous_correction_order, 1);
});
test('duplicate ids conflict, exact repeats deduplicate', () => {
  assert.deepEqual(ids(build([row(), row()])), ['1']);
  const result = build([row(), row('1', 'NEWT', '', { 'Spread-Leg 1': '0.04' })]);
  assert.deepEqual(ids(result), []); assert.equal(result.quality.issue_counts.conflicting_identifier, 1);
});
test('orphan and cyclic lineages are quarantined explicitly', () => {
  const orphan = build([row('2', 'CORR', 'missing')]);
  assert.deepEqual(ids(orphan), []); assert.equal(orphan.quality.issue_counts.orphan_lineage, 1);
  const cycle = build([row('2', 'CORR', '3'), row('3', 'CORR', '2')]);
  assert.deepEqual(ids(cycle), []); assert.equal(cycle.quality.issue_counts.cyclic_lineage, 1);
});
test('empty valid CSV differs from renamed or duplicated required column', () => {
  assert.deepEqual(parseCSV(REQUIRED_COLUMNS.join(',') + '\n'), []);
  assert.throws(() => parseCSV(REQUIRED_COLUMNS.map((c) => c === 'UPI FISN' ? 'RENAMED' : c).join(',') + '\n'), /UPI FISN/);
  assert.throws(() => parseCSV([...REQUIRED_COLUMNS, REQUIRED_COLUMNS[0]].join(',') + '\n'), /duplicate/);
  assert.throws(() => parseCSV(REQUIRED_COLUMNS.join(',') + '\n1\n'), /row width/);
  const values = REQUIRED_COLUMNS.map((c) => c === 'Package indicator' ? 'YES' : '');
  assert.throws(() => parseCSV(REQUIRED_COLUMNS.join(',') + '\n' + values.join(',') + '\n'), /indicator/);
});
test('partial source cannot be used to recalculate an index', () => {
  const lifecycle = build([row()]).quality;
  const q = sourceQuality([DAY, '2026-11-25'], [{ date: DAY, status: 'available' }, { date: '2026-11-25', status: 'missing' }], [{ date: DAY }], lifecycle);
  assert.equal(q.status, 'partial'); assert.equal(q.calculation_eligible, false);
  assert.deepEqual(q.missing_dates, ['2026-11-25']); assert.equal(q.point_in_time_verified, false);
});
test('invalid schema and archive are not empty successful files', async () => {
  const original = global.fetch;
  try {
    global.fetch = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('not a zip') });
    assert.equal((await readSourceFile('https://example.invalid/source')).status, 'invalid');
    global.fetch = async () => ({ ok: false, status: 500 });
    assert.equal((await readSourceFile('https://example.invalid/source')).status, 'error');
    global.fetch = async () => ({ ok: false, status: 404 });
    assert.equal((await readSourceFile('https://example.invalid/source')).status, 'missing');
    assert.equal((await intradayFor(DAY)).status, 'missing');
  } finally { global.fetch = original; }
});
test('corrupted ZIP entry fails integrity check even when it would still parse', () => {
  // Synthetic stored ZIP containing x.csv with a,b / 1,2; generated independently by Python zipfile.
  const archive = Buffer.from('UEsDBBQAAAAAAAuQfF17B5cKCAAAAAgAAAAFAAAAeC5jc3ZhLGIKMSwyClBLAQIUAxQAAAAAAAuQfF17B5cKCAAAAAgAAAAFAAAAAAAAAAAAAACAAQAAAAB4LmNzdlBLBQYAAAAAAQABADMAAAArAAAAAAA=', 'base64');
  assert.equal(unzipFirst(archive).toString(), 'a,b\n1,2\n');
  archive[39] = '9'.charCodeAt(0);
  assert.throws(() => unzipFirst(archive), /integrity/);
});

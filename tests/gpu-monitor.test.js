const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { prepareSnapshot } = require('../api/gpu-monitor');
const seed = () => JSON.parse(fs.readFileSync(require.resolve('../data/gpu/latest.json'), 'utf8'));

test('serving a snapshot preserves source timestamps and zero weight', () => {
  const input = seed(), now = Date.parse(input.checked_at) + 60000;
  const output = prepareSnapshot(input, now);
  assert.equal(output.checked_at, input.checked_at);
  assert.equal(output.rows[0].observed_at, input.rows[0].observed_at);
  assert.equal(output.delivery_status, 'current');
  assert.equal(output.index_weight, 0);
  assert.equal(output.settlement_eligible, false);
});

test('stale snapshots retain dated history but cannot expose current changes or basket level', () => {
  const input = seed();
  const output = prepareSnapshot(input, Date.parse(input.checked_at) + 3 * 3600000);
  assert.equal(output.delivery_status, 'stale');
  assert.equal(output.shadow[0].latest.price_index, null);
  assert.equal(output.rows[0].fresh, false);
  assert.deepEqual(output.rows[0].changes, { '1d': null, '7d': null, '30d': null });
  assert.equal(output.rows[0].history[0].price, input.rows[0].history[0].price);
  assert.notEqual(input.shadow[0].latest.price_index, null);
});

test('future-dated snapshot is not presented as fresh', () => {
  const input = seed();
  const output = prepareSnapshot(input, Date.parse(input.checked_at) - 3600000);
  assert.equal(output.delivery_status, 'stale');
  assert.equal(output.shadow[0].latest.price_index, null);
});

test('one stale row withholds only its fixed basket', () => {
  const input = seed(), now = Date.parse(input.checked_at) + 60000;
  input.rows.find(r => r.id === 'runpod:b200:secure').observed_at = '2020-01-01T00:00:00Z';
  const output = prepareSnapshot(input, now);
  assert.equal(output.shadow[0].latest.price_index, null);
  assert.equal(output.shadow[1].latest.price_index, 100);
});

test('malformed history cannot enter the endpoint', () => {
  assert.throws(() => prepareSnapshot({ schema_version: 1, rows: [] }));
});

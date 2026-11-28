// The DTCC parity corpus, decoded by api/cds.js and compared with the lab decoder's output. Runs in CI, never skipped.
//
// tests/fixtures/dtcc_parity is a byte-identical copy of the lab's fixture (gagattzo/acsi-lab, same path): synthetic
// records for every decoding rule (corpus.json), the lab's Python output for them (expected.json) and their hashes
// (SHA256SUMS). The cds-parity workflow also fails when this copy differs from the lab's main branch. To change a
// rule, rebuild the fixture in the lab, copy it here and update api/cds.js until this test passes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ledger, slim, levelsForDay } = require('../api/cds')._test;

const FIX = path.join(__dirname, 'fixtures', 'dtcc_parity');
const read = (name) => fs.readFileSync(path.join(FIX, name));
const corpus = JSON.parse(read('corpus.json'));
const expected = JSON.parse(read('expected.json'));
const ENTITIES = ['ORCL', 'CRWV', 'META'];
const BP = 0.1 + 1e-9; // the lab rounds halves to even, JavaScript rounds them up

function decode() {
  const files = corpus.files.map((f) => ({ date: f.date, slim: slim(f.rows) }));
  const byDay = ledger(files);
  const days = {};
  let prev = null;
  for (const d of [...byDay.keys()].filter((x) => x >= corpus.files[0].date).sort()) {
    const out = levelsForDay(byDay.get(d), d, prev, true, corpus.attestations);
    days[d] = out;
    prev = Object.assign({}, prev || {}, ...ENTITIES.filter((e) => out[e]).map((e) => ({ [e]: out[e] })));
  }
  return { days, quality: byDay.quality };
}

test('the fixture is intact and not empty', () => {
  const sums = Object.fromEntries(read('SHA256SUMS').toString().trim().split('\n').map((l) => l.split('  ').reverse()));
  assert.deepEqual(Object.keys(sums).sort(), ['corpus.json', 'expected.json']);
  for (const [name, digest] of Object.entries(sums)) assert.equal(crypto.createHash('sha256').update(read(name)).digest('hex'), digest, name);
  const rows = corpus.files.flatMap((f) => f.rows);
  assert.ok(corpus.files.length >= 5 && rows.length >= 40 && Object.keys(corpus.scenarios).length >= 30);
  const ids = new Set(rows.map((r) => r['Dissemination Identifier']));
  for (const [scenario, members] of Object.entries(corpus.scenarios)) assert.ok(members.length && members.every((m) => ids.has(m)), scenario);
  const priced = Object.values(expected.days).flatMap((d) => ENTITIES.filter((e) => d[e].level));
  assert.ok(Object.keys(expected.days).length >= 5 && priced.length >= 9);
  assert.deepEqual([...new Set(priced)].sort(), ['CRWV', 'META', 'ORCL']);
  assert.equal(expected.decoder_version, 'dtcc-attested-v3');
  assert.equal(require('../api/cds')._test.DECODER_VERSION, expected.decoder_version);
  assert.ok(corpus.attestations && corpus.attestations.marks.length >= 4);
});

test('the JavaScript decoder reproduces the lab decoder on every day, name and diagnostic', () => {
  const { days, quality } = decode();
  assert.deepEqual(Object.keys(days).sort(), Object.keys(expected.days).sort());
  const lq = expected.ledger_quality;
  for (const k of ['status', 'issue_counts', 'quarantined_lineages', 'orphan_lineages', 'cancelled_lineages', 'effective_trades', 'input_impact']) {
    assert.deepEqual(quality[k], lq[k], `ledger ${k}`);
  }
  let compared = 0;
  for (const [d, ents] of Object.entries(expected.days)) {
    for (const e of ENTITIES) {
      const want = ents[e], got = days[d][e], gq = days[d]._quality[e], where = `${d} ${e}`;
      assert.equal(!!got, !!want.level, `${where}: level present`);
      if (want.level) {
        assert.ok(Math.abs(got.bp1 - want.level.official_bp) <= BP, `${where}: ${got.bp1} vs ${want.level.official_bp}`);
        assert.equal(got.kind, want.level.official_kind, where);
        assert.equal(got.trades, want.level.official_trades, where);
        assert.equal(got.quoted, want.level.quoted_trades, where);
        assert.equal(got.sign_attested, want.level.n_sign_attested, `${where}: attested`);
        compared += 1;
      }
      const wq = want.quality;
      for (const k of ['accepted_trades', 'ambiguous', 'model_domain_errors', 'invalid_quotes', 'basket_legs', 'sign_attested']) assert.equal(gq[k], wq[k], `${where}: ${k}`);
      assert.deepEqual([...gq.reasons].sort(), [...wq.reasons].sort(), `${where}: reasons`);
      if (wq.candidate_interval_bp) {
        assert.ok(Math.abs(gq.candidate_interval_bp.low - wq.candidate_interval_bp.low) <= BP, `${where}: interval low`);
        assert.ok(Math.abs(gq.candidate_interval_bp.high - wq.candidate_interval_bp.high) <= BP, `${where}: interval high`);
      } else assert.equal(gq.candidate_interval_bp, null, `${where}: interval`);
    }
  }
  assert.ok(compared >= 9, `only ${compared} priced entity-days compared`);
});

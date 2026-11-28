// GET /api/cds
// Daily 5-year CDS levels for Oracle, CoreWeave and Meta, computed from single-name CDS trades that dealers must report and
// that DTCC publishes free of charge under the SEC's security-based swap rules (Regulation SBSR public dissemination).
// Source files: https://pddata.dtcc.com/ppd/api/report/cumulative/sec/SEC_CUMULATIVE_CREDITS_YYYY_MM_DD.zip (end of day)
// and, for days whose end-of-day file is not out yet, the intraday files
// https://pddata.dtcc.com/ppd/api/report/intraday/sec/SEC_SLICE_CREDITS_YYYY_MM_DD_N.zip (N = 1, 2, ... a few per minute).
// Method: see `method` in the response. Only eligible trades price (USD, senior, $1M or more, no package, novation,
// non-standard or post-priced terms, no basket legs); one ledger across the files fetched applies every cancellation (EROR) and
// correction (CORR) whichever later file it arrives in and prices a late report on its execution day. Trades are
// restricted to the on-the-run 5-year maturity; the daily level is the median across that day's trades. The same rules,
// with tests, run in the lab: github.com/gagattzo/acsi-lab, harness/dtcc.py.

const zlib = require('zlib');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validateColumns, validateRows, resolveLifecycle } = require('./_dtcc_lifecycle');

const TIMEOUT_MS = 12000;
const UA = 'ACSI/0.3 (AI Credit Stress Index; +https://github.com/gagattzo/ai-credit-stress-index-)';
const DAYS_BACK = 12;
const SLICE_WAVE = 40;   // intraday files fetched in parallel per wave
const SLICE_MAX = 8000;  // hard stop
const ENTITIES = [
  { id: 'ORCL', name: 'Oracle', match: 'ORACLE', red: '6EC42L' },
  { id: 'CRWV', name: 'CoreWeave', match: 'COREWEAVE', red: '239FAV' },
  { id: 'META', name: 'Meta', match: 'META PLATFORMS', red: 'UZEAAG' },
];

// Swap-implied rating: the rating whose median senior 5-year CDS sits closest on a log scale (boundaries at the
// geometric mean of neighbouring medians). Grid as published by Groundbreaker, "Mark to Swap" (20 Nov 2026), after
// Moody's Market Implied Ratings, in S&P symbols. It says what credit quality the swap prices; it is not a forecast.
const RATING_GRID = [
  ['AAA', 20], ['AA+', 26], ['AA', 34], ['AA-', 41], ['A+', 49], ['A', 58], ['A-', 68], ['BBB+', 81], ['BBB', 95],
  ['BBB-', 120], ['BB+', 151], ['BB', 190], ['BB-', 237], ['B+', 296], ['B', 370], ['B-', 488], ['CCC+', 644],
  ['CCC', 850], ['CCC-', 980],
];
// S&P issuer ratings (Oracle cut from BBB on 9 Jul 2026).
const AGENCY = { ORCL: 'BBB-', CRWV: 'B+', META: 'AA-' };

function impliedRating(bp) {
  if (!(bp > 0)) return null;
  let i = 0;
  while (i < RATING_GRID.length - 1 && bp > Math.sqrt(RATING_GRID[i][1] * RATING_GRID[i + 1][1])) i += 1;
  return { rating: RATING_GRID[i][0], below_grid: bp > RATING_GRID[RATING_GRID.length - 1][1] };
}

function ratingFor(id, bp) {
  const imp = impliedRating(bp);
  const agency = AGENCY[id] || null;
  if (!imp) return null;
  const ix = (s) => RATING_GRID.findIndex((r) => r[0] === s);
  const notches = agency ? ix(imp.rating) - ix(agency) : null;
  return { implied: imp.rating, implied_below_grid: imp.below_grid, agency, agency_by: agency ? 'S&P' : null, notches_below_agency: notches };
}

async function getBuffer(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA } });
    if (!res.ok) return { status: res.status === 404 ? 'missing' : 'error', http_status: res.status };
    return { status: 'available', buffer: Buffer.from(await res.arrayBuffer()) };
  } catch (e) {
    return { status: 'error', reason: e.name === 'AbortError' ? 'timeout' : 'transport_error' };
  } finally {
    clearTimeout(timer);
  }
}
async function readSourceFile(url) {
  const fetched = await getBuffer(url);
  if (fetched.status !== 'available') return fetched;
  try {
    return { status: 'available', rows: parseCSV(new TextDecoder('utf-8', { fatal: true }).decode(unzipFirst(fetched.buffer))) };
  } catch (e) {
    return { status: 'invalid', reason: 'source_schema_or_archive_invalid' };
  }
}

// ZIP entry integrity is checked before interpreting the source as text.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// Returns the first entry's bytes (DEFLATE or STORED) using the central directory.
function unzipFirst(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) throw new Error('bad central directory');
  if (buf.readUInt16LE(cdOffset + 8) & 1) throw new Error('encrypted source zip');
  const method = buf.readUInt16LE(cdOffset + 10);
  const expectedCrc = buf.readUInt32LE(cdOffset + 16);
  const expectedSize = buf.readUInt32LE(cdOffset + 24);
  const compSize = buf.readUInt32LE(cdOffset + 20);
  const localOffset = buf.readUInt32LE(cdOffset + 42);
  const nameLen = buf.readUInt16LE(localOffset + 26);
  const extraLen = buf.readUInt16LE(localOffset + 28);
  const start = localOffset + 30 + nameLen + extraLen;
  if (start + compSize > buf.length || expectedSize > 100 * 1024 * 1024) throw new Error('source zip bounds invalid');
  const data = buf.subarray(start, start + compSize);
  const decoded = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: 100 * 1024 * 1024 }) : null;
  if (!decoded) throw new Error('unsupported zip method ' + method);
  if (decoded.length !== expectedSize || crc32(decoded) !== expectedCrc) throw new Error('source zip integrity mismatch');
  return decoded;
}

// RFC 4180-style CSV parser (quoted fields, doubled quotes, commas and newlines inside quotes).
function parseCSV(text, validateSource = true) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (q) throw new Error('DTCC malformed CSV: unterminated quoted field');
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift() || [];
  if (validateSource) validateColumns(head);
  if (rows.some((r) => r.length !== head.length)) throw new Error('DTCC row width does not match header');
  const parsed = rows.map((r) => { const o = {}; head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; }); return o; });
  if (validateSource) validateRows(parsed);
  return parsed;
}

const DAY_MS = 86400000;
const RATE = 0.045; // fixed research-model assumption, not an independently validated ISDA curve
function lastIMM(ms) {
  const d = new Date(ms);
  for (let y = d.getUTCFullYear(); y >= d.getUTCFullYear() - 1; y -= 1) {
    for (const m of [11, 8, 5, 2]) { const c = Date.UTC(y, m, 20); if (c <= ms) return c; }
  }
  return ms;
}
// On-the-run 5-year maturity for a trade date (CDS roll dates 20 Mar / 20 Sep).
function onTheRun5Y(ms) {
  const d = new Date(ms), y = d.getUTCFullYear();
  if (ms >= Date.UTC(y, 8, 20)) return Date.UTC(y + 5, 11, 20);
  if (ms >= Date.UTC(y, 2, 20)) return Date.UTC(y + 5, 5, 20);
  return Date.UTC(y + 4, 11, 20);
}
// Simplified ISDA-style legs: flat hazard, quarterly Act/360 premiums, accrual on default, mid-period discounting.
function legs(lam, T, R = 0.4, r = RATE) {
  let prot = 0, rpv = 0, q0 = 1;
  const n = Math.max(1, Math.round(T * 4));
  for (let i = 1; i <= n; i += 1) {
    const t0 = (i - 1) / 4, t1 = i < n ? i / 4 : T, q1 = Math.exp(-lam * t1), dm = Math.exp((-r * (t0 + t1)) / 2);
    rpv += (t1 - t0) * (365 / 360) * (Math.exp(-r * t1) * q1 + 0.5 * dm * (q0 - q1));
    prot += (1 - R) * dm * (q0 - q1);
    q0 = q1;
  }
  return { prot, rpv };
}
// Upfront (fraction of notional, paid by the protection buyer when positive) -> par spread.
function upfrontSolution(upfront, C, T, accr) {
  if (![upfront, C, T, accr].every(Number.isFinite) || C <= 0 || T <= 0 || accr < 0) return { spread: null, error: 'invalid_model_input' };
  const target = upfront + C * accr;
  let lo = 0, hi = 3;
  const tol = 1e-10, L0 = legs(lo, T), L1 = legs(hi, T);
  const lower = L0.prot - C * L0.rpv, upper = L1.prot - C * L1.rpv;
  if (![target, lower, upper].every(Number.isFinite) || upper <= lower) return { spread: null, error: 'invalid_model_domain' };
  if (target < lower - tol) return { spread: null, error: 'no_nonnegative_hazard_root' };
  // Exceeding the supported hazard bracket is not proof of economic impossibility.
  if (target > upper + tol) return { spread: null, error: 'outside_model_domain' };
  for (let i = 0; i < 90; i += 1) {
    const m = (lo + hi) / 2, L = legs(m, T);
    if (L.prot - C * L.rpv < target) lo = m; else hi = m;
  }
  const L = legs((lo + hi) / 2, T);
  if (![L.prot, L.rpv].every(Number.isFinite) || L.rpv <= 0 || Math.abs(L.prot - C * L.rpv - target) > tol) return { spread: null, error: 'root_residual_failure' };
  return { spread: L.prot / L.rpv, error: null };
}
function spreadFromUpfront(upfront, C, T, accr) { return upfrontSolution(upfront, C, T, accr).spread; }
// Coupons are sometimes written in percent (1 = 1%): 0.5 or more is divided by 100, and only 0 < C <= 10% is kept.
const couponOf = (v) => { let c = Number(String(v || '').trim()); if (!(c > 0)) return null; if (c >= 0.5) c /= 100; return c <= 0.10 ? c : null; };
// Reported quotes. Units: decimals below 0.5, raw bp from 5; [0.5, 5) is unresolved and rejected rather than guessed.
// Quality: a reported quote under 10 bp is a reporting error. In a year of the tape, 34 eligible on-the-run quotes fell
// under 10 bp, all 0.81-9.0 bp on high-yield or distressed names (acsi-lab research/findings/
// 2026-11-28-decoder-choices-evidence.md). There is no ceiling. This judges reported quotes only: it never rules out
// the low-spread root of an unsigned upfront.
const DECODER_VERSION = 'dtcc-attested-v3';
const QUOTE_FLOOR = 0.001;
function quoteStatus(v) {
  let q = num(v);
  if (!(q > 0)) return { q: null, reason: 'invalid_or_unresolved_quote_units' };
  if (q >= 5) q /= 10000; else if (q >= 0.5) return { q: null, reason: 'invalid_or_unresolved_quote_units' };
  if (!(Number.isFinite(q) && q > 0)) return { q: null, reason: 'invalid_or_unresolved_quote_units' };
  if (q < QUOTE_FLOOR) return { q: null, reason: 'quote_below_10bp' };
  return { q, reason: null };
}
const quotedOf = (v) => quoteStatus(v).q;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const num = (v) => { const s = String(v == null ? '' : v).trim().replace(/[,+]/g, ''); if (!s) return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const isCdsRow = (r) => {
  const id = String(r['Underlier ID-Leg 1'] || ''), nm = `${r['Underlying Asset Name'] || ''} ${r['UPI Underlier Name'] || ''}`.toUpperCase();
  if (/^LX/i.test(id) || /\bTRS\b|DDTL/.test(nm)) return false;
  return Number(r['Fixed rate-Leg 1']) > 0 || Number(r['Spread-Leg 1']) > 0; // a standard coupon (1%/5%) or a quoted spread
};

// --- which trades may price a level (same rules and tests as acsi-lab harness/dtcc.py) ---
// Only a standard, new, USD senior single-name CDS trade of at least $1M prices a level: novations, packages,
// non-standard and post-priced terms, other currencies, other seniorities and odd lots price nothing.
const MIN_NOTIONAL = 1e6;
const STANDARD_COUPONS = [0.01, 0.05];
const flag = (v) => String(v == null ? '' : v).trim().toUpperCase() === 'TRUE';
function eligible(r) {
  // Event type is blank in older files (the field was filled later); only an explicit non-trade event (NOVA) is out.
  const ev = String(r['Event type'] || '').trim().toUpperCase();
  if (ev !== '' && ev !== 'TRAD') return false;
  if (String(r['Notional currency-Leg 1'] || '').trim().toUpperCase() !== 'USD') return false;
  const pc = String(r['Other payment currency'] || '').trim().toUpperCase();
  if (pc !== '' && pc !== 'USD') return false;
  if (['Package indicator', 'Non-standardized term indicator', 'Post-priced swap indicator'].some((k) => flag(r[k]))) return false;
  if (!String(r['UPI FISN'] || '').toUpperCase().includes('CDS CORP SN SR')) return false;
  const n = num(r['Notional amount-Leg 1']);
  return n !== null && n >= MIN_NOTIONAL;
}
const standardCoupon = (c) => STANDARD_COUPONS.find((s) => c !== null && Math.abs(c - s) < 1e-9) || null;
// Resolve validated candidate roots. A quote, previous price or upfront size cannot
// establish payment direction. Keep failure reasons: a missing numerical root is
// not proof the other sign is impossible. c/ref/pct remain only for compatibility.
function resolveUpfront(hi, lo, c, ref, pct) {
  const candidates = [hi, lo].map((x) => x && typeof x === 'object' ? x : { spread: x, error: Number.isFinite(x) && x >= 0 ? null : 'unknown_root_failure' });
  if (candidates.some((x) => (x.error !== null && x.error !== 'no_nonnegative_hazard_root') || (x.error === null && (!Number.isFinite(x.spread) || x.spread < 0)))) return { s: null, by: 'model_domain_error' };
  const valid = candidates.filter((x) => x.error === null && Number.isFinite(x.spread) && x.spread >= 0).map((x) => x.spread);
  if (!valid.length) return { s: null, by: 'model_domain_error' };
  if (valid.length === 1 || Math.abs(valid[0] - valid[1]) < 1e-9) return { s: valid[0], by: 'trade' };
  return { s: null, by: 'ambiguous' };
}
const entityOf = (r) => {
  const t = `${r['Underlying Asset Name'] || ''} ${r['UPI Underlier Name'] || ''} ${r['Underlier ID-Leg 1'] || ''}`.toUpperCase();
  const e = ENTITIES.find((x) => t.includes(x.match) || t.includes(x.red));
  return e ? e.id : null;
};

// --- the side of the coupon for a two-reading upfront (same rule and tests as acsi-lab harness/dtcc.py attested_side) ---
// api/_sign_attestations.json is a byte-identical copy of the lab's harness/sign_attestations.json: dated public 5-year
// CDS levels, one per published report. A mark decides which reading to keep only for its own name, for trades on or
// after its date, while it is the latest mark and at most max_age_days old, if it sits at least decisive_factor times
// away from the coupon, and only for readings at least min_reading_ratio apart. It never sets the level.
const ATTESTATION_SCHEMA = 'acsi-sign-attestations-v1';
const ATTESTATIONS_FILE = path.join(__dirname, '_sign_attestations.json');
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(Date.parse(d + 'T00:00:00Z')).toISOString().slice(0, 10) === d;
function validateAttestations(doc) {
  if (!doc || typeof doc !== 'object' || doc.schema !== ATTESTATION_SCHEMA) throw new Error('sign attestations: unknown schema');
  for (const [k, low] of [['max_age_days', 0], ['decisive_factor', 1], ['min_reading_ratio', 1]]) {
    if (typeof doc[k] !== 'number' || !Number.isFinite(doc[k]) || !(doc[k] > low)) throw new Error(`sign attestations: ${k} must be a number above ${low}`);
  }
  const seen = new Set();
  for (const m of doc.marks || []) {
    if (!ENTITIES.some((e) => e.id === m.entity)) throw new Error(`sign attestations: unknown entity ${m.entity}`);
    let ok = false;
    try { ok = isDay(String(m.date)); } catch (_) { ok = false; }
    if (!ok || typeof m.reported_bp !== 'number' || !Number.isFinite(m.reported_bp) || !(m.reported_bp > 0)) throw new Error('sign attestations: bad date or level');
    if (!String(m.url || '').startsWith('https://') || !String(m.reported_by || '').trim()) throw new Error('sign attestations: every mark needs reported_by and an https url');
    const key = `${m.entity} ${m.date}`;
    if (seen.has(key)) throw new Error(`sign attestations: two marks for ${key}`);
    seen.add(key);
  }
  return doc;
}
const ATTESTATIONS_BYTES = fs.readFileSync(ATTESTATIONS_FILE);
const SIGN_ATTESTATIONS = validateAttestations(JSON.parse(ATTESTATIONS_BYTES.toString('utf8')));
const ATTESTATIONS_SHA256 = crypto.createHash('sha256').update(ATTESTATIONS_BYTES).digest('hex');
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY_MS);
// hi is the reading above the coupon (protection buyer pays the upfront), lo the one below.
function attestedSide(entity, day, coupon, hi, lo, attestations) {
  const a = attestations || SIGN_ATTESTATIONS;
  const marks = a.marks.filter((m) => m.entity === entity && m.date <= day);
  if (!marks.length) return { s: null, by: 'no_public_mark', mark: null };
  const m = marks.reduce((x, y) => (y.date > x.date ? y : x));
  if (dayDiff(day, m.date) > a.max_age_days) return { s: null, by: 'public_mark_stale', mark: m.date };
  const cBp = coupon * 10000, k = a.decisive_factor;
  if (!(m.reported_bp >= k * cBp || m.reported_bp <= cBp / k)) return { s: null, by: 'public_mark_near_coupon', mark: m.date };
  if (!(hi >= a.min_reading_ratio * lo)) return { s: null, by: 'readings_near_coupon', mark: m.date };
  return { s: m.reported_bp > cBp ? hi : lo, by: 'attested_side', mark: m.date };
}
// The latest mark per name, for display next to the level it decided.
function latestMarks(attestations) {
  const a = attestations || SIGN_ATTESTATIONS, out = {};
  for (const m of a.marks) if (!out[m.entity] || m.date > out[m.entity].date) out[m.entity] = m;
  return out;
}
// Quarantine suspected basket legs among eligible on-the-run CDS rows. Matching
// payment fractions and timing are a heuristic, not proof of basket membership.
const BASKET_MS = 120000;
function basketLegs(rows) {
  const ups = [];
  for (const r of rows) {
    const e = entityOf(r);
    if (!e || !eligible(r) || !isCdsRow(r) || !standardCoupon(couponOf(r['Fixed rate-Leg 1'])) || String(r['Other payment type'] || '').trim().toUpperCase() !== 'UFRO') continue;
    const n = num(r['Notional amount-Leg 1']), amt = num(r['Other payment amount']), ex = Date.parse(r['Execution Timestamp']);
    const exp = Date.parse(`${r['Expiration Date']}T00:00:00Z`);
    if (n && n > 0 && amt && !Number.isNaN(ex) && exp === onTheRun5Y(ex)) ups.push({ p: Math.abs(amt / n), ex, e, id: r['Dissemination Identifier'] });
  }
  const out = new Set();
  for (let i = 0; i < ups.length; i += 1) {
    for (let j = i + 1; j < ups.length; j += 1) {
      const a = ups[i], b = ups[j];
      if (a.e !== b.e && Math.abs(a.p - b.p) <= 1e-6 && Math.abs(a.ex - b.ex) <= BASKET_MS) { out.add(a.id); out.add(b.id); }
    }
  }
  return out;
}
// Keep lifecycle events before entity/eligibility filtering: a correction may remove a name or invalidate a price.
function slim(rows) {
  const cancelled = new Set(rows.filter((r) => r['Action type'] === 'EROR').map((r) => r['Original Dissemination Identifier'] || r['Dissemination Identifier']));
  return { cancelled, rows };
}
// A bounded graph of original ids and correction ids, independent of file and row order.
function ledger(files, trackAll = false) {
  const resolved = resolveLifecycle(files.flatMap((f) => f.slim.rows), trackAll ? () => true : entityOf, entityOf);
  const byDay = new Map();
  for (const r of resolved.rows) {
    const d = String(r['Execution Timestamp'] || '').slice(0, 10);
    const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T00:00:00Z') : NaN;
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) { resolved.quality.issue_counts.invalid_execution_date = (resolved.quality.issue_counts.invalid_execution_date || 0) + 1; resolved.quality.status = 'partial'; continue; }
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(r);
  }
  byDay.quality = resolved.quality;
  return byDay;
}
function cleanRows(rows, fileDate) {
  return ledger([{ date: fileDate, slim: slim(rows) }], true).get(fileDate) || [];
}

function calibrate(rows) {
  // Model check on every on-the-run 5Y trade that reports both a quoted spread and an upfront (any reference entity).
  const errs = [];
  for (const r of rows) {
    if (!r['Spread-Leg 1'] || !r['Other payment amount']) continue;
    const exec = Date.parse(r['Execution Timestamp']), exp = Date.parse(`${r['Expiration Date']}T00:00:00Z`);
    if (Number.isNaN(exec) || exp !== onTheRun5Y(exec)) continue;
    const q = Number(r['Spread-Leg 1']), N = Number(String(r['Notional amount-Leg 1']).replace(/[,+]/g, ''));
    const pct = Number(r['Other payment amount']) / N;
    if (!(q > 0 && q < 1 && pct > 0)) continue;
    const T = (exp - exec - DAY_MS) / (365.25 * DAY_MS), accr = (exec + DAY_MS - lastIMM(exec)) / (360 * DAY_MS);
    const C0 = Number(r['Fixed rate-Leg 1']);
    const candidates = (C0 > 0 ? [C0] : [0.01, 0.05]).map((Cc) => spreadFromUpfront(q > Cc ? pct : -pct, Cc, T, accr)).filter(Number.isFinite);
    if (candidates.length) errs.push(Math.min(...candidates.map((s) => Math.abs(s - q))));
  }
  return errs.length ? { n: errs.length, median_abs_error_bp: Math.round(median(errs) * 10000 * 10) / 10 } : null;
}

// rows: one file's rows (cleaned here, same-day executions only) or, with cleaned = true, one ledger day.
// attestations replaces api/_sign_attestations.json (tests and the parity corpus use their own marks).
function levelsForDay(rawRows, day, prev, cleaned, attestations) {
  const rows = cleaned ? rawRows : cleanRows(rawRows, day);
  const baskets = basketLegs(rows);
  const out = { _quality: {} };
  for (const e of ENTITIES) {
    const quoted = [], ups = [];
    let nBasket = 0, nInvalid = 0, nDomain = 0;
    const reasons = new Set(), candidates = [];
    for (const r of rows) {
      const t = `${r['Underlying Asset Name'] || ''} ${r['UPI Underlier Name'] || ''} ${r['Underlier ID-Leg 1'] || ''}`.toUpperCase();
      if (!((t.includes(e.match) || t.includes(e.red)) && isCdsRow(r) && eligible(r))) continue;
      const exec = Date.parse(r['Execution Timestamp']);
      const exp = Date.parse(`${r['Expiration Date']}T00:00:00Z`);
      if (Number.isNaN(exec) || Number.isNaN(exp) || exp !== onTheRun5Y(exec)) continue;
      if (baskets.has(r['Dissemination Identifier'])) { nBasket += 1; reasons.add('suspected_basket_leg'); continue; }
      const C = couponOf(r['Fixed rate-Leg 1']);
      const stepIn = exec + DAY_MS, T = (exp - stepIn) / (365.25 * DAY_MS);
      const accr = (stepIn - lastIMM(exec)) / (360 * DAY_MS);
      const N = num(r['Notional amount-Leg 1']);
      // A blank upfront is missing, not zero: Number('') is 0, which would price the trade at its coupon.
      // Only UFRO amounts are upfronts; UWIN is the payment to close a trade.
      const ufro = String(r['Other payment type'] || '').trim().toUpperCase() === 'UFRO';
      const amt = ufro ? num(r['Other payment amount']) : null;
      const pct = ufro && N && N > 0 && amt !== null ? amt / N : null;
      const rawQuote = String(r['Spread-Leg 1'] || '').trim();
      // Zero is the source's no-quote sentinel, not a priced observation.
      if (rawQuote && num(rawQuote) !== 0) {
        const { q, reason } = quoteStatus(r['Spread-Leg 1']);
        if (q !== null) quoted.push({ s: q, exec });
        else { nInvalid += 1; reasons.add(reason); }
      } else if (pct !== null && standardCoupon(C)) {
        const Cs = standardCoupon(C);
        // DTCC upfronts are unsigned: compute both readings and resolve below.
        ups.push({ hi: upfrontSolution(Math.abs(pct), Cs, T, accr), lo: upfrontSolution(-Math.abs(pct), Cs, T, accr), exec, C: Cs });
      } else if (pct !== null) { nDomain += 1; reasons.add('unsupported_coupon'); }
      else reasons.add('missing_price');
    }
    const implied = [];
    let nAmb = 0, nAtt = 0, markUsed = null;
    for (const u of ups) {
      candidates.push(...[u.hi, u.lo].filter((x) => x.error === null).map((x) => x.spread));
      let { s, by } = resolveUpfront(u.hi, u.lo);
      if (s === null && by === 'ambiguous') {
        const a = attestedSide(e.id, day, u.C, u.hi.spread, u.lo.spread, attestations);
        if (a.s === null) { nAmb += 1; reasons.add('ambiguous_upfront_sign'); reasons.add(a.by); continue; }
        s = a.s; nAtt += 1; markUsed = a.mark;
      } else if (s === null) {
        nDomain += 1; reasons.add('model_domain_error'); [u.hi, u.lo].forEach((x) => { if (x.error && x.error !== 'no_nonnegative_hazard_root') reasons.add(x.error); });
        continue;
      }
      implied.push({ s, exec: u.exec });
    }
    const priced = quoted.concat(implied);
    if (!priced.length) reasons.add('no_accepted_price');
    out._quality[e.id] = { accepted_trades: priced.length, ambiguous: nAmb, model_domain_errors: nDomain,
      invalid_quotes: nInvalid, basket_legs: nBasket, sign_attested: nAtt,
      candidate_interval_bp: candidates.length ? { low: Math.round(Math.min(...candidates) * 100000) / 10, high: Math.round(Math.max(...candidates) * 100000) / 10 } : null,
      reasons: [...reasons].sort() };
    if (!priced.length) { out[e.id] = null; continue; }
    const vals = priced.map((x) => x.s), med = median(vals);
    // Official level: median of all priced trades. Quoted and upfront-implied medians are reported apart, with the kind.
    const bp1 = (xs) => (xs.length ? Math.round(median(xs) * 10000 * 10) / 10 : null);
    const kind = quoted.length && implied.length ? 'mixed' : quoted.length ? 'quoted' : 'upfront_implied';
    out[e.id] = { bp: Math.round(med * 10000), bp1: Math.round(med * 10000 * 10) / 10, kind, trades: vals.length, quoted: quoted.length,
      quoted_bp: bp1(quoted.map((q) => q.s)), upfront_implied_bp: bp1(implied.map((x) => x.s)),
      last_trade: new Date(Math.max(...priced.map((x) => x.exec))).toISOString(), sign_from_reference: 0, sign_attested: nAtt,
      sign_mark_date: nAtt ? markUsed : null, ambiguous: nAmb, basket_legs: nBasket,
      model_domain_errors: nDomain, invalid_quotes: nInvalid };
  }
  return out;
}

// Intraday is explicitly provisional. A hole, transport failure or hard stop can never imply a complete day.
async function intradayFor(iso) {
  const stem = `https://pddata.dtcc.com/ppd/api/report/intraday/sec/SEC_SLICE_CREDITS_${iso.replace(/-/g, '_')}_`;
  const rows = [];
  let n = 1, count = 0;
  while (n <= SLICE_MAX) {
    const batch = await Promise.all(Array.from({ length: Math.min(SLICE_WAVE, SLICE_MAX - n + 1) }, (_, i) => readSourceFile(stem + (n + i) + '.zip')));
    let sawMissing = false;
    for (const f of batch) {
      if (f.status === 'missing') { sawMissing = true; continue; }
      if (f.status !== 'available' || sawMissing) return { rows: [], slices: count, status: 'invalid', reason: sawMissing ? 'intraday_slice_gap' : 'intraday_slice_error' };
      rows.push(...f.rows); count += 1;
    }
    if (sawMissing) return { rows, slices: count, status: count ? 'provisional' : 'missing' };
    n += SLICE_WAVE;
  }
  return { rows: [], slices: count, status: 'invalid', reason: 'intraday_slice_limit' };
}

function sourceQuality(days, attempts, present, lifecycle) {
  const reasons = [];
  const invalid = attempts.filter((f) => f.status === 'invalid');
  const missing = attempts.filter((f) => f.status === 'missing');
  const errors = attempts.filter((f) => f.status === 'error');
  if (invalid.length) reasons.push('invalid_source_file');
  if (missing.length) reasons.push('requested_file_unavailable');
  if (errors.length) reasons.push('source_transport_error');
  if (present.some((f) => f.intraday)) reasons.push('intraday_provisional');
  if (lifecycle.status !== 'complete') reasons.push('lifecycle_quarantine');
  const status = invalid.length ? 'invalid' : !present.length ? 'unavailable' : reasons.length ? 'partial' : 'complete';
  return { status, calculation_eligible: status === 'complete', reasons,
    scope: 'requested_files_in_bounded_window', requested_dates: days.slice().sort(),
    available_dates: present.map((f) => f.date), missing_dates: missing.map((f) => f.date),
    invalid_dates: invalid.map((f) => f.date), error_dates: errors.map((f) => f.date),
    lifecycle, bounded_history: true, point_in_time_verified: false, settlement_eligible: false };
}

module.exports = async (req, res) => {
  const today = new Date();
  const days = [];
  for (let k = 0; k < DAYS_BACK; k += 1) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - k));
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    days.push(d.toISOString().slice(0, 10));
  }
  const attempts = await Promise.all(days.map(async (iso) => {
    const name = `SEC_CUMULATIVE_CREDITS_${iso.replace(/-/g, '_')}.zip`;
    return { date: iso, ...await readSourceFile(`https://pddata.dtcc.com/ppd/api/report/cumulative/sec/${name}`) };
  }));
  const files = attempts.map((f) => f.status === 'available' ? f : null);
  // Only ask for slices when a recent cumulative file is genuinely not published. Errors never become empty days.
  await Promise.all(days.slice(0, 2).map(async (iso) => {
    const i = days.indexOf(iso);
    if (attempts[i].status !== 'missing') return;
    const f = await intradayFor(iso);
    if (f.status === 'provisional') files[i] = { date: iso, rows: f.rows, intraday: true, slices: f.slices };
    if (f.status === 'invalid') attempts[i] = { date: iso, status: 'invalid', reason: f.reason };
  }));
  // One ledger over every file fetched: a cancellation or correction applies whichever later file it arrives in, and a
  // late report is priced on the day it was executed. The model check runs on each end-of-day file as published.
  const present = files.filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1));
  const byDay = ledger(present.map((f) => ({ date: f.date, slim: slim(f.rows) })));
  const meta = new Map(present.map((f) => [f.date, f]));
  const got = [];
  let prev = null;
  [...new Set([...byDay.keys(), ...present.map((f) => f.date)])].filter((d) => present.length && d >= present[0].date).sort().forEach((d) => {
    const f = meta.get(d) || { date: d };
    const levels = levelsForDay(byDay.get(d) || [], d, prev, true);
    levels._calibration = f.rows && !f.intraday ? calibrate(cleanRows(f.rows, d)) : null;
    got.push({ date: d, levels, intraday: !!f.intraday, slices: f.slices || null });
    prev = Object.assign({}, prev || {}, ...ENTITIES.filter((e) => levels[e.id]).map((e) => ({ [e.id]: levels[e.id] })));
  });
  const entities = ENTITIES.map((e) => {
    const series = got.filter((f) => f.levels[e.id]).map((f) => Object.assign({ date: f.date, bp: f.levels[e.id].bp, trades: f.levels[e.id].trades, kind: f.levels[e.id].kind, sign_from_reference: f.levels[e.id].sign_from_reference, sign_attested: f.levels[e.id].sign_attested },
      f.levels[e.id].sign_mark_date ? { sign_mark_date: f.levels[e.id].sign_mark_date } : {}, f.intraday ? { intraday: true } : {}));
    const latest = series[series.length - 1] || null;
    const lastFile = got.filter((f) => f.levels[e.id]).pop();
    const quality_series = got.map((f) => ({ date: f.date, ...(f.levels._quality && f.levels._quality[e.id] || {}) }));
    return { id: e.id, name: e.name, red: e.red, tenor: '5Y', latest, quality_series, rating: latest ? ratingFor(e.id, latest.bp) : null, last_trade: lastFile ? lastFile.levels[e.id].last_trade : null, series };
  });
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const anyIntraday = got.some((f) => f.intraday);
  res.setHeader('cache-control', !got.length ? 'public, s-maxage=120' : anyIntraday ? 'public, s-maxage=300, stale-while-revalidate=86400' : 'public, s-maxage=1800, stale-while-revalidate=86400');
  res.setHeader('access-control-allow-origin', '*');
  res.status(200).send(JSON.stringify({
    updated: new Date().toISOString(),
    decoder_version: DECODER_VERSION, research_only: true, settlement_eligible: false,
    source_quality: sourceQuality(days, attempts, present, byDay.quality),
    source: 'DTCC Data Repository (U.S.) LLC, SEC public dissemination of security-based swaps',
    source_url: 'https://pddata.dtcc.com/ppd/secdashboard',
    files: present.map((f) => f.date),
    intraday: got.filter((f) => f.intraday).map((f) => ({ date: f.date, files: f.slices })),
    sign_attestations: {
      file: 'api/_sign_attestations.json (copy of acsi-lab harness/sign_attestations.json)', sha256: ATTESTATIONS_SHA256,
      marks_count: SIGN_ATTESTATIONS.marks.length, marks: SIGN_ATTESTATIONS.marks, max_age_days: SIGN_ATTESTATIONS.max_age_days,
      decisive_factor: SIGN_ATTESTATIONS.decisive_factor, min_reading_ratio: SIGN_ATTESTATIONS.min_reading_ratio,
      latest: latestMarks(),
      rule: 'When an unsigned upfront has two feasible readings, one on each side of the coupon, the side comes from the name’s latest dated public 5-year CDS mark: on or before the trade day, at most max_age_days old, at least decisive_factor times away from the coupon, and only when the readings are at least min_reading_ratio apart. Otherwise the trade is ambiguous and prices nothing. The DTCC trade, not the mark, sets the level.',
    },
    calibration: (() => { const full = got.filter((f) => !f.intraday && f.levels._calibration); const f = full[full.length - 1]; return f ? Object.assign({ date: f.date }, f.levels._calibration) : null; })(),
    entities,
    rating_grid: {
      anchors_bp: RATING_GRID,
      agency: Object.keys(AGENCY).map((id) => ({ id, rating: AGENCY[id], by: 'S&P' })),
      rule: 'The swap-implied rating is the grid rating whose median 5-year CDS is closest on a log scale; boundaries at the geometric mean of neighbouring medians. The grid ends at CCC-: wider levels read CCC- or lower.',
      source: 'Groundbreaker, "Mark to Swap: How the Market is Mispricing the AI Boom" (20 Nov 2026), after Moody’s Market Implied Ratings',
      source_url: 'https://www.groundbrkr.com/p/mark-to-swap-how-the-market-is-mispricing',
    },
    method: 'Research candidate: median of eligible on-the-run 5-year USD senior trades of $1M or more, excluding reported packages, novations, non-standard and post-priced terms. Matching upfront fractions across eligible names within 120 seconds are quarantined as suspected basket legs; this heuristic does not prove basket membership. Lifecycle chains are resolved within the fetched file window; late reports, corrections and cancellations can revise history. Unsigned UFRO payments on standard 1% or 5% coupons are inverted under fixed 40% recovery and 4.5% discount-rate assumptions. When both signs are feasible, the side of the coupon comes from the name’s latest dated public 5-year CDS mark (sign_attestations), at most 21 days old, at least 1.5x away from the coupon and only for readings at least 2x apart; otherwise the trade is ambiguous and excluded. The DTCC trade sets the level; quotes, previous levels, ratings and upfront size never choose the sign. Reported quotes under 10 bp are rejected as reporting errors, with no ceiling; this quote-quality rule never rules out an upfront’s low-spread root. A numerical-domain failure is excluded, not treated as an impossible economic sign. quality_series records exclusions even when no daily price exists. This simplified model is not independently ISDA validated, and the research series is not settlement eligible. kind distinguishes quoted, upfront_implied and mixed observations. Intraday observations are provisional.',
  }));
};

// Shared with /api/tape (not a route).
module.exports.model = { spreadFromUpfront, upfrontSolution, resolveUpfront, attestedSide, quotedOf, quoteStatus, QUOTE_FLOOR, lastIMM, onTheRun5Y };
module.exports._test = { levelsForDay, ledger, slim, eligible, resolveUpfront, parseCSV, unzipFirst, impliedRating, ratingFor, sourceQuality, readSourceFile, intradayFor };
Object.assign(module.exports._test, { upfrontSolution, spreadFromUpfront, legs, quotedOf, quoteStatus, QUOTE_FLOOR, DECODER_VERSION, entityOf,
  attestedSide, validateAttestations, latestMarks, SIGN_ATTESTATIONS, ATTESTATIONS_SHA256 });

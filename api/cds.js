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
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Minimal ZIP reader: returns the first entry's bytes (DEFLATE or STORED) using the central directory.
function unzipFirst(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) throw new Error('bad central directory');
  const method = buf.readUInt16LE(cdOffset + 10);
  const compSize = buf.readUInt32LE(cdOffset + 20);
  const localOffset = buf.readUInt32LE(cdOffset + 42);
  const nameLen = buf.readUInt16LE(localOffset + 26);
  const extraLen = buf.readUInt16LE(localOffset + 28);
  const start = localOffset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + compSize);
  if (method === 0) return data;
  if (method === 8) return zlib.inflateRawSync(data);
  throw new Error('unsupported zip method ' + method);
}

// RFC 4180-style CSV parser (quoted fields, doubled quotes, commas and newlines inside quotes).
function parseCSV(text) {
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
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift() || [];
  return rows.map((r) => { const o = {}; head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; }); return o; });
}

const DAY_MS = 86400000;
const RATE = 0.045; // flat discount rate; reprices quoted-spread trades on the tape to within ~1 bp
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
function spreadFromUpfront(upfront, C, T, accr) {
  const target = upfront + C * accr;
  let lo = 1e-6, hi = 3;
  for (let i = 0; i < 90; i += 1) {
    const m = (lo + hi) / 2, L = legs(m, T);
    if (L.prot - C * L.rpv < target) lo = m; else hi = m;
  }
  const L = legs((lo + hi) / 2, T);
  return L.prot / L.rpv;
}
// Coupons are sometimes written in percent (1 = 1%): 0.5 or more is divided by 100, and only 0 < C <= 10% is kept.
const couponOf = (v) => { let c = Number(String(v || '').trim()); if (!(c > 0)) return null; if (c >= 0.5) c /= 100; return c <= 0.10 ? c : null; };
// Quoted spreads come as decimals (0.0365) or, rarely, raw bp (365). 0.5-5 is neither; 10-5,000 bp is kept.
const quotedOf = (v) => { let q = Number(String(v || '').trim()); if (!(q > 0)) return null; if (q >= 5) q /= 10000; else if (q >= 0.5) return null; return q >= 0.001 && q <= 0.5 ? q : null; };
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
// An unsigned upfront has two readings. The lower one is only plausible above this floor for its coupon: a name quoted on
// a 5% coupon does not trade at 12 bp (that is the wrong sign of a 23% upfront), and nothing trades under 10 bp.
const PLAUSIBLE_FLOOR = { '0.01': 0.001, '0.05': 0.01 };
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
// {s, by} for an unsigned upfront: by = trade (the other reading is impossible for the coupon), reference (nearer the
// day's eligible quotes, else the last official level), large_upfront (no reference; 2% or more read as wider than the
// coupon) or ambiguous (s = null: dropped).
function resolveUpfront(hi, lo, c, ref, pct) {
  if (Math.abs(hi - lo) < 1e-9) return { s: hi, by: 'trade' }; // a zero upfront: the spread is the coupon
  const floor = PLAUSIBLE_FLOOR[String(c)];
  if (floor === undefined) return { s: null, by: 'ambiguous' };
  const plausible = [hi, lo].filter((x) => x >= floor && x < 1);
  if (plausible.length === 1) return { s: plausible[0], by: 'trade' };
  if (!plausible.length) return { s: null, by: 'ambiguous' };
  if (ref !== null) return { s: plausible.reduce((a, b) => (Math.abs(b - ref) < Math.abs(a - ref) ? b : a)), by: 'reference' };
  return pct >= 0.02 ? { s: hi, by: 'large_upfront' } : { s: null, by: 'ambiguous' };
}
const entityOf = (r) => {
  const t = `${r['Underlying Asset Name'] || ''} ${r['UPI Underlier Name'] || ''} ${r['Underlier ID-Leg 1'] || ''}`.toUpperCase();
  const e = ENTITIES.find((x) => t.includes(x.match) || t.includes(x.red));
  return e ? e.id : null;
};
// Legs of one basket reported name by name: an upfront that matches, to a millionth of notional, a trade on another of
// our names executed within 120 seconds is not a single-name price. On 21 Sep 2026 six such legs priced Oracle at 145 bp;
// its other trades said 205-208 and the next day's quotes 212-215.
const BASKET_MS = 120000;
function basketLegs(rows) {
  const ups = [];
  for (const r of rows) {
    const e = entityOf(r);
    if (!e || !eligible(r) || String(r['Other payment type'] || '').trim().toUpperCase() !== 'UFRO') continue;
    const n = num(r['Notional amount-Leg 1']), amt = num(r['Other payment amount']), ex = Date.parse(r['Execution Timestamp']);
    if (n && n > 0 && amt && !Number.isNaN(ex)) ups.push({ p: Math.abs(amt / n), ex, e, id: r['Dissemination Identifier'] });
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
// What the ledger needs from one file: every cancellation id, and the new and corrected trades of our names.
function slim(rows) {
  const cancelled = new Set(rows.filter((r) => r['Action type'] === 'EROR').map((r) => r['Original Dissemination Identifier'] || r['Dissemination Identifier']));
  return { cancelled, rows: rows.filter((r) => (r['Action type'] === 'NEWT' || r['Action type'] === 'CORR') && entityOf(r)) };
}
// files: [{date, slim}] in date order. Applies every cancellation and correction in the window, whichever later file it
// arrives in, and returns the surviving trades grouped by execution date (weekdays).
function ledger(files) {
  const cancelled = new Set();
  files.forEach((f) => f.slim.cancelled.forEach((id) => cancelled.add(id)));
  const keep = new Map();
  for (const f of files) {
    for (const r of f.slim.rows) {
      const act = r['Action type'];
      const key = act === 'CORR' ? (r['Original Dissemination Identifier'] || r['Dissemination Identifier']) : r['Dissemination Identifier'];
      if (cancelled.has(key) || cancelled.has(r['Dissemination Identifier'])) continue;
      if (act === 'NEWT' && keep.has(key)) continue;
      keep.set(key, r);
    }
  }
  const byDay = new Map();
  for (const r of keep.values()) {
    const d = String(r['Execution Timestamp'] || '').slice(0, 10);
    const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T00:00:00Z') : NaN;
    if (Number.isNaN(t) || [0, 6].includes(new Date(t).getUTCDay())) continue;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(r);
  }
  return byDay;
}

// Clean one day's file: drop cancelled (EROR) trades, let corrections (CORR) replace the original record,
// keep only trades executed on the file date. (Used for the model check; levels come from the ledger.)
function cleanRows(rows, fileDate) {
  const cancelled = new Set(rows.filter((r) => r['Action type'] === 'EROR').map((r) => r['Original Dissemination Identifier'] || r['Dissemination Identifier']));
  const byId = new Map();
  for (const r of rows) {
    const act = r['Action type'];
    if (act !== 'NEWT' && act !== 'CORR') continue;
    const key = act === 'CORR' ? (r['Original Dissemination Identifier'] || r['Dissemination Identifier']) : r['Dissemination Identifier'];
    if (cancelled.has(key) || cancelled.has(r['Dissemination Identifier'])) continue;
    if (act === 'NEWT' && byId.has(key)) continue; // a correction already replaced it
    byId.set(key, r);
  }
  return [...byId.values()].filter((r) => String(r['Execution Timestamp']).slice(0, 10) === fileDate);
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
    errs.push(Math.min(...(C0 > 0 ? [C0] : [0.01, 0.05]).map((Cc) => Math.abs(spreadFromUpfront(q > Cc ? pct : -pct, Cc, T, accr) - q))));
  }
  return errs.length ? { n: errs.length, median_abs_error_bp: Math.round(median(errs) * 10000 * 10) / 10 } : null;
}

// rows: one file's rows (cleaned here, same-day executions only) or, with cleaned = true, one ledger day.
function levelsForDay(rawRows, day, prev, cleaned) {
  const rows = cleaned ? rawRows : cleanRows(rawRows, day);
  const baskets = basketLegs(rows);
  const out = {};
  for (const e of ENTITIES) {
    const quoted = [], ups = [];
    let nBasket = 0;
    for (const r of rows) {
      const t = `${r['Underlying Asset Name'] || ''} ${r['UPI Underlier Name'] || ''} ${r['Underlier ID-Leg 1'] || ''}`.toUpperCase();
      if (!((t.includes(e.match) || t.includes(e.red)) && isCdsRow(r) && eligible(r))) continue;
      const exec = Date.parse(r['Execution Timestamp']);
      const exp = Date.parse(`${r['Expiration Date']}T00:00:00Z`);
      if (Number.isNaN(exec) || Number.isNaN(exp) || exp !== onTheRun5Y(exec)) continue;
      if (baskets.has(r['Dissemination Identifier'])) { nBasket += 1; continue; }
      const C = couponOf(r['Fixed rate-Leg 1']);
      const stepIn = exec + DAY_MS, T = (exp - stepIn) / (365.25 * DAY_MS);
      const accr = (stepIn - lastIMM(exec)) / (360 * DAY_MS);
      const N = num(r['Notional amount-Leg 1']);
      // A blank upfront is missing, not zero: Number('') is 0, which would price the trade at its coupon.
      // Only UFRO amounts are upfronts; UWIN is the payment to close a trade.
      const ufro = String(r['Other payment type'] || '').trim().toUpperCase() === 'UFRO';
      const amt = ufro ? num(r['Other payment amount']) : null;
      const pct = ufro && N && N > 0 && amt !== null ? amt / N : null;
      if (num(r['Spread-Leg 1'])) {
        const q = quotedOf(r['Spread-Leg 1']);
        if (q !== null) quoted.push({ s: q, exec });
      } else if (pct !== null && standardCoupon(C)) {
        const Cs = standardCoupon(C);
        // DTCC upfronts are unsigned: compute both readings and resolve below.
        ups.push({ hi: spreadFromUpfront(Math.abs(pct), Cs, T, accr), lo: spreadFromUpfront(-Math.abs(pct), Cs, T, accr), pct: Math.abs(pct), c: Cs, exec });
      }
    }
    // Reference for two plausible readings: the day's eligible quotes (a $1 or odd-lot quote is not eligible), else the
    // last official level.
    const ref = quoted.length ? median(quoted.map((q) => q.s)) : (prev && prev[e.id] ? prev[e.id].bp1 / 10000 : null);
    const implied = [];
    let nRef = 0, nAmb = 0;
    for (const u of ups) {
      const { s, by } = resolveUpfront(u.hi, u.lo, u.c, ref, u.pct);
      if (s === null) { nAmb += 1; continue; }
      if (by !== 'trade') nRef += 1;
      implied.push({ s, exec: u.exec });
    }
    const priced = quoted.concat(implied);
    if (!priced.length) { out[e.id] = null; continue; }
    const vals = priced.map((x) => x.s), med = median(vals);
    // Official level: median of all priced trades. Quoted and upfront-implied medians are reported apart, with the kind.
    const bp1 = (xs) => (xs.length ? Math.round(median(xs) * 10000 * 10) / 10 : null);
    const kind = quoted.length && implied.length ? 'mixed' : quoted.length ? 'quoted' : 'upfront_implied';
    out[e.id] = { bp: Math.round(med * 10000), bp1: Math.round(med * 10000 * 10) / 10, kind, trades: vals.length, quoted: quoted.length,
      quoted_bp: bp1(quoted.map((q) => q.s)), upfront_implied_bp: bp1(implied.map((x) => x.s)),
      last_trade: new Date(Math.max(...priced.map((x) => x.exec))).toISOString(), sign_from_reference: nRef, ambiguous: nAmb, basket_legs: nBasket };
  }
  return out;
}

// All intraday files published so far for one day, concatenated. Files are numbered from 1 with no gaps;
// a wave whose last file is missing is the end. Returns null if there are none.
async function intradayFor(iso) {
  const stem = `https://pddata.dtcc.com/ppd/api/report/intraday/sec/SEC_SLICE_CREDITS_${iso.replace(/-/g, '_')}_`;
  const rows = [];
  let n = 1, count = 0;
  while (n <= SLICE_MAX) {
    const batch = await Promise.all(Array.from({ length: SLICE_WAVE }, (_, i) => n + i).map(async (k) => {
      const buf = await getBuffer(stem + k + '.zip');
      if (!buf) return null;
      try { return parseCSV(unzipFirst(buf).toString('utf8')); } catch (e) { return null; }
    }));
    batch.forEach((b) => { if (b) { count += 1; rows.push(...b); } });
    if (!batch[batch.length - 1]) break;
    n += SLICE_WAVE;
  }
  return count ? { rows, slices: count } : null;
}

module.exports = async (req, res) => {
  const today = new Date();
  const days = [];
  for (let k = 0; k < DAYS_BACK; k += 1) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - k));
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    days.push(d.toISOString().slice(0, 10));
  }
  const recent = days.slice(0, 2); // the two latest weekdays may not have an end-of-day file yet
  const intraday = {};
  const [files] = await Promise.all([
    Promise.all(days.map(async (iso) => {
      const name = `SEC_CUMULATIVE_CREDITS_${iso.replace(/-/g, '_')}.zip`;
      const buf = await getBuffer(`https://pddata.dtcc.com/ppd/api/report/cumulative/sec/${name}`);
      if (!buf) return null;
      try { return { date: iso, rows: parseCSV(unzipFirst(buf).toString('utf8')) }; } catch (e) { return null; }
    })),
    Promise.all(recent.map(async (iso) => { intraday[iso] = await intradayFor(iso); })),
  ]);
  recent.forEach((iso) => {
    const i = days.indexOf(iso);
    if (!files[i] && intraday[iso]) files[i] = { date: iso, rows: intraday[iso].rows, intraday: true, slices: intraday[iso].slices };
  });
  // One ledger over every file fetched: a cancellation or correction applies whichever later file it arrives in, and a
  // late report is priced on the day it was executed. The model check runs on each end-of-day file as published.
  const present = files.filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1));
  const byDay = ledger(present.map((f) => ({ date: f.date, slim: slim(f.rows) })));
  const meta = new Map(present.map((f) => [f.date, f]));
  const got = [];
  let prev = null;
  [...byDay.keys()].filter((d) => present.length && d >= present[0].date).sort().forEach((d) => {
    const f = meta.get(d) || { date: d };
    const levels = levelsForDay(byDay.get(d), d, prev, true);
    levels._calibration = f.rows && !f.intraday ? calibrate(cleanRows(f.rows, d)) : null;
    got.push({ date: d, levels, intraday: !!f.intraday, slices: f.slices || null });
    prev = Object.assign({}, prev || {}, ...ENTITIES.filter((e) => levels[e.id]).map((e) => ({ [e.id]: levels[e.id] })));
  });
  const entities = ENTITIES.map((e) => {
    const series = got.filter((f) => f.levels[e.id]).map((f) => Object.assign({ date: f.date, bp: f.levels[e.id].bp, trades: f.levels[e.id].trades, kind: f.levels[e.id].kind, sign_from_reference: f.levels[e.id].sign_from_reference }, f.intraday ? { intraday: true } : {}));
    const latest = series[series.length - 1] || null;
    const lastFile = got.filter((f) => f.levels[e.id]).pop();
    return { id: e.id, name: e.name, red: e.red, tenor: '5Y', latest, rating: latest ? ratingFor(e.id, latest.bp) : null, last_trade: lastFile ? lastFile.levels[e.id].last_trade : null, series };
  });
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const anyIntraday = got.some((f) => f.intraday);
  res.setHeader('cache-control', !got.length ? 'public, s-maxage=120' : anyIntraday ? 'public, s-maxage=300, stale-while-revalidate=86400' : 'public, s-maxage=1800, stale-while-revalidate=86400');
  res.setHeader('access-control-allow-origin', '*');
  res.status(200).send(JSON.stringify({
    updated: new Date().toISOString(),
    source: 'DTCC Data Repository (U.S.) LLC, SEC public dissemination of security-based swaps',
    source_url: 'https://pddata.dtcc.com/ppd/secdashboard',
    files: present.map((f) => f.date),
    intraday: got.filter((f) => f.intraday).map((f) => ({ date: f.date, files: f.slices })),
    calibration: (() => { const full = got.filter((f) => !f.intraday && f.levels._calibration); const f = full[full.length - 1]; return f ? Object.assign({ date: f.date }, f.levels._calibration) : null; })(),
    entities,
    rating_grid: {
      anchors_bp: RATING_GRID,
      agency: Object.keys(AGENCY).map((id) => ({ id, rating: AGENCY[id], by: 'S&P' })),
      rule: 'The swap-implied rating is the grid rating whose median 5-year CDS is closest on a log scale; boundaries at the geometric mean of neighbouring medians. The grid ends at CCC-: wider levels read CCC- or lower.',
      source: 'Groundbreaker, "Mark to Swap: How the Market is Mispricing the AI Boom" (20 Nov 2026), after Moody’s Market Implied Ratings',
      source_url: 'https://www.groundbrkr.com/p/mark-to-swap-how-the-market-is-mispricing',
    },
    method: 'Median of the day’s eligible on-the-run 5-year trades: USD, senior, $1M or more, no package, novation, non-standard or post-priced terms, and no basket legs (an upfront matching a trade on another of these names within 120 seconds). One ledger across the files fetched: cancellations and corrections apply whichever later file they arrive in, and a late report counts on its execution day, so a day can be revised until the next file is in. Quoted spreads used as reported; upfront (UFRO) payments on 1% or 5% coupons converted with a flat-hazard model (40% recovery, 4.5% rate); coupons written in percent normalised. DTCC upfronts are unsigned: a reading under 10 bp (1% coupon) or 100 bp (5% coupon) is impossible, so the trade decides alone; otherwise the reading nearer the day’s quoted median, else the previous level, is taken, and sign_from_reference counts those trades. kind says what a level rests on: quoted, upfront_implied (a model) or mixed. CoreWeave has no quoted 5-year spread, so every CoreWeave level is upfront_implied. Days marked intraday use the trades published so far that day. Same rules and tests: github.com/gagattzo/acsi-lab (harness/dtcc.py).',
  }));
};

// Shared with /api/tape (not a route).
module.exports.model = { spreadFromUpfront, lastIMM, onTheRun5Y };
module.exports._test = { levelsForDay, ledger, slim, eligible, resolveUpfront, parseCSV, unzipFirst, impliedRating, ratingFor };

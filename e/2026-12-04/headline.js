/* Shared browser/server implementation of the restored CDS headline, method v0.2.
 * Cash bonds are deliberately outside this calculator. Changes to the bond research
 * series cannot change the headline or rewrite a published weekly edition. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ACSI_HEADLINE = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY = 86400000;
  // A CDS level (F1 CoreWeave, F2 Oracle) prices a day for at most this many calendar days after its last trade day:
  // the lab method's max_carry_days (acsi-lab methods/v0.2-live.yaml). After that the headline goes dark.
  const CDS_CARRY_DAYS = 10;
  // Proposed v0.3 spread only (announced 2 Dec 2026): a CDS level sets the spread only if its session had at least this
  // many eligible trades. A thinner session leaves the name at its previous qualifying session, within the same carry
  // window; with none, the spread is withheld. The v0.2 gap keeps reading the latest session, whatever its size.
  const MIN_SPREAD_TRADES = 3;
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const age = (to, from) => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY;
  // The headline uses completed sessions only: an intraday level is provisional and never prices it.
  const completed = e => (e && Array.isArray(e.series) ? e.series : []).filter(p => !p.intraday);
  const at = (e, d) => completed(e)
    .filter(p => p.date <= d && finite(p.bp) && p.bp >= 0)
    .sort((a,b) => a.date.localeCompare(b.date)).pop() || null;
  // The sessions behind the proposed spread of the 27 Nov 2026 edition, published before the rule. Recorded on 2 Dec 2026
  // from the same DTCC data; the published edition files are not rewritten. Later editions record spread_level themselves.
  const PRE_RULE_LEVELS = {
    '2026-11-27': { CRWV: { bp: 1139, date: '2026-11-23', trades: 4 }, ORCL: { bp: 373, date: '2026-11-25', trades: 11 } },
  };
  const level = (l) => l && typeof l.bp === 'number' && Number.isFinite(l.bp) && Number(l.trades) >= MIN_SPREAD_TRADES
    ? { bp: l.bp, date: l.date, trades: Number(l.trades) } : null;
  // The proposed v0.3 spread of a weekly edition (D: an edition's data). Only defined when F1 and F2 are CDS levels.
  function editionSpread(D) {
    const ed = D && Array.isArray(D.edition) && D.edition[0] ? D.edition[0].as_of : null;
    const pick = (id, name) => {
      const r = (D && Array.isArray(D.inputs) ? D.inputs : []).find((x) => x.id === id);
      if (!r || !/default swap/i.test(r.instrument || '')) return null;
      if (r.spread_level !== undefined) return level(r.spread_level);
      if (PRE_RULE_LEVELS[ed]) return level(PRE_RULE_LEVELS[ed][name]);
      // Published before the rule and not recorded above: the CDS input counts only if its session, as shown, qualified.
      const m = /\((\d+) trades?,/.exec(r.shown || '');
      const raw = r.raw !== null && r.raw !== undefined && r.raw !== '' ? Number(r.raw) : null;
      return raw !== null && m ? level({ bp: raw, date: r.obs_date, trades: Number(m[1]) }) : null;
    };
    const c = pick('F1', 'CRWV'), o = pick('F2', 'ORCL');
    return c && o ? { S: (c.bp + o.bp) / 2, levels: { CRWV: c, ORCL: o } } : { S: null, levels: null };
  }
  const atSpread = (e, d) => completed(e)
    .filter(p => p.date <= d && finite(p.bp) && p.bp >= 0 && Number(p.trades) >= MIN_SPREAD_TRADES)
    .sort((a,b) => a.date.localeCompare(b.date)).pop() || null;
  const INPUTS = ['CRWV','ORCL'];
  // Which source problems can change the values this headline uses: the latest completed-session CDS level of each
  // input. A source flag that cannot reach them is reported as a note and does not withhold the headline. An
  // unrecognised flag, or one without the detail needed to judge it, withholds it.
  const NARROWABLE = new Set(['requested_file_unavailable','intraday_provisional','lifecycle_quarantine']);
  const MAX_PENDING_FILES = 2;
  function sourceChecks(q, used, intradayDates) {
    const block = [], notes = [];
    const incomplete = () => [{code:'source_incomplete',message:'The CDS source did not pass its completeness and integrity checks.'}];
    if (!q || !(q.calculation_eligible === false || ['partial','invalid','unavailable'].includes(q.status))) return {block,notes};
    const reasons = Array.isArray(q.reasons) ? q.reasons : null;
    if (q.status !== 'partial' || !reasons || !reasons.length || reasons.some(r => !NARROWABLE.has(r))) return {block:incomplete(),notes};
    // Completed sessions only: a day read from provisional intraday slices is not a published end-of-day file.
    const avail = Array.isArray(q.available_dates) ? q.available_dates.filter(d => typeof d === 'string' && !intradayDates.has(d)).sort() : [];
    const last = avail[avail.length - 1];
    if (!last) return {block:incomplete(),notes};
    if (reasons.includes('requested_file_unavailable')) {
      if (!Array.isArray(q.missing_dates)) return {block:incomplete(),notes};
      // DTCC publishes a file every weekday. A file missing before the latest published one is a hole; one after it
      // is a session not published yet, which leaves the latest completed observation intact.
      // Publication lag explains at most the current and the previous weekday; more is an outage or a broken fetch.
      const holes = q.missing_dates.filter(d => d < last), pending = q.missing_dates.filter(d => d > last);
      if (holes.length) block.push({code:'source_gap',message:'DTCC files are missing for '+holes.join(', ')+', before the latest published file.'});
      if (pending.length > MAX_PENDING_FILES) block.push({code:'source_stale',message:'DTCC has not published '+pending.length+' weekday files since '+last+'.'});
      else if (pending.length) notes.push({code:'current_session_pending',message:'Not yet published: '+pending.join(', ')+'. The headline uses the latest completed session.'});
    }
    if (reasons.includes('intraday_provisional')) notes.push({code:'intraday_excluded',message:'Provisional intraday trades are shown but never price the headline.'});
    if (reasons.includes('lifecycle_quarantine')) {
      const imp = q.lifecycle && q.lifecycle.input_impact;
      if (!imp || typeof imp !== 'object') return {block:incomplete(),notes};
      let touched = false;
      for (const id of INPUTS) {
        if (!used[id]) continue;  // reported separately as no_unambiguous_price
        for (const key of [id,'UNIDENTIFIED']) {
          const x = imp[key];
          if (!x) continue;
          if (!(Number(x.invalid_execution_dates) === 0) || (x.latest_execution_date != null && typeof x.latest_execution_date !== 'string')) {
            block.push({code:'lifecycle_affects_input',input:id,message:'A quarantined DTCC record'+(key==='UNIDENTIFIED'?' with no reference entity':' for '+id)+' has an unreadable execution date, so it could change '+id+'’s CDS level.'});
            touched = true;
          } else if (x.latest_execution_date && x.latest_execution_date >= used[id]) {
            block.push({code:'lifecycle_affects_input',input:id,message:'A quarantined DTCC record'+(key==='UNIDENTIFIED'?' with no reference entity':' for '+id)+' was executed on or after '+used[id]+', so it could change '+id+'’s CDS level.'});
            touched = true;
          }
        }
      }
      if (!touched) notes.push({code:'lifecycle_quarantine_outside_inputs',message:'Quarantined DTCC records were all executed before the CDS levels this headline uses, or name other entities.'});
    }
    return {block,notes};
  }
  const validEdition = E => !!E && typeof E.asOf === 'string' && finite(E.A) && Array.isArray(E.fin) && E.fin.length >= 2 && Array.isArray(E.inputs);
  // An edition's held inputs (loans, GPU rents) can price day d only if they had been observed by d and were still
  // within their windows on d. Current input availability must not silently redistribute the frozen edition weights.
  const heldInputsOk = (E, d) => E.inputs
    .filter(r => (r.side === 'asset' && r.raw != null) || (E.fin.some(f => f.id === r.id) && !['F1','F2'].includes(r.id)))
    .every(r => { const obs = r.id === 'F3' ? E.loanDate : r.obs_date; return !!obs && age(d,obs) >= 0 && age(d,obs) <= Number(r.window_days); });
  // Explain unavailable research readings. This is a data-quality gate, not a new
  // scoring method or a certification that a reading is suitable for settlement.
  function availability(I, cds, now) {
    const today = (now || new Date()).toISOString().slice(0,10), reasons = [];
    const add = (code, message, input) => reasons.push({code,message,...(input ? {input} : {})});
    if (!validEdition(I)) add('invalid_edition','The weekly input edition is invalid.');
    else if (!heldInputsOk(I,today)) add('held_inputs_expired','The loan or GPU inputs need a new dated observation.');
    let notes = [];
    if (!cds || !Array.isArray(cds.entities)) add('source_unavailable','The CDS source is unavailable.');
    else {
      const used = {};
      for (const id of INPUTS) { const p = at(cds.entities.find(e=>e.id===id),today); used[id] = p ? p.date : null; }
      const intradayDates = new Set((Array.isArray(cds.intraday) ? cds.intraday : []).map(x => x && x.date));
      const checks = sourceChecks(cds.source_quality, used, intradayDates);
      checks.block.forEach(r => reasons.push(r));
      notes = checks.notes;
      for (const id of INPUTS) {
        const entity = cds.entities.find(e=>e.id===id), p = at(entity,today);
        if (!p) add('no_unambiguous_price',id+' has no accepted, unambiguous CDS price in the available history.',id);
        else if (age(today,p.date)>CDS_CARRY_DAYS) add('stale_cds',id+' has exceeded its '+CDS_CARRY_DAYS+'-day carry window.',id);
      }
    }
    return {status:reasons.length?'unavailable':'research',calculation_eligible:!reasons.length,
      settlement_eligible:false,institutional_use_eligible:false,reasons,notes};
  }
  function timeline(I, cds, now) {
    if (!availability(I,cds,now).calculation_eligible) return [];
    const o = cds.entities.find(e => e.id === 'ORCL'), c = cds.entities.find(e => e.id === 'CRWV');
    if (!o || !c) return [];
    const today = (now || new Date()).toISOString().slice(0,10);
    const inputs = id => I.inputs.find(r => r.id === id);
    if (!heldInputsOk(I, today)) return [];
    // Each day is scored with the weekly edition that was current that day (I.editions: earlier editions, optional).
    // A later edition's loans or rents never price an earlier day; days before the first edition are not scored.
    const eds = (Array.isArray(I.editions) ? I.editions : []).filter(e => validEdition(e) && e.asOf < I.asOf)
      .concat([I]).sort((a,b) => a.asOf.localeCompare(b.asOf));
    const editionOn = d => eds.filter(e => e.asOf <= d).pop() || null;
    const dates = [...new Set([...completed(o), ...completed(c)].map(p=>p.date))]
      .filter(d => d >= eds[0].asOf && d <= today).sort();
    function point(d) {
      const E = editionOn(d);
      if (!E || !heldInputsOk(E, d)) return null;
      const inp = id => E.inputs.find(r => r.id === id);
      const po=at(o,d), pc=at(c,d);
      if (!po || !pc) return null;
      for (const p of [pc,po]) if (age(d,p.date) > CDS_CARRY_DAYS) return null;
      const score = (id, raw, cap) => {
        const r=inp(id), v=Math.max(0,100*(raw-Number(r.calm))/(Number(r.distress)-Number(r.calm)));
        return cap ? Math.min(100,v) : v;
      };
      const calc = cap => E.fin.reduce((sum,r)=>sum + (r.id==='F1' ? score('F1',pc.bp,cap) : r.id==='F2' ? score('F2',po.bp,cap) : cap ? r.score : r.open),0)/E.fin.length;
      const F=calc(false), F1=calc(true);
      // S: the proposed v0.3 headline, the equal-weighted CoreWeave and Oracle 5-year CDS spread in bp (no scoring),
      // from each name's latest qualifying session (MIN_SPREAD_TRADES) within the carry window, or null.
      const sc=atSpread(c,d), so=atSpread(o,d);
      const S = sc && so && age(d,sc.date) <= CDS_CARRY_DAYS && age(d,so.date) <= CDS_CARRY_DAYS ? (sc.bp+so.bp)/2 : null;
      return {date:d,F,G:F-E.A,G1:F1-E.A,S,sC:S===null?null:sc,sO:S===null?null:so,o:po,c:pc,edition:E.asOf,intraday:!!(po.intraday||pc.intraday)};
    }
    const chart=dates.map(d=>point(d)||{date:d,G:null});
    const pts=chart.filter(p=>p.G!==null), last=pts[pts.length-1];
    if (!last) return [];
    for (const p of [last.c,last.o]) if (age(today,p.date)>CDS_CARRY_DAYS) return [];
    // The gap goes dark above when its own inputs are too old for today; the spread is withheld when its sessions are.
    if (last.S !== null && [last.sC,last.sO].some(p => age(today,p.date) > CDS_CARRY_DAYS)) { last.S = null; last.sC = null; last.sO = null; }
    pts.chart=chart;
    pts.reference=point(I.asOf);
    return pts;
  }
  function liveIndex(I,cds,now) {
    const pts=timeline(I,cds,now); if (!pts.length) return null;
    const L=pts[pts.length-1], ref=pts.reference;
    const one=v=>(v>=0.05?'+':v<=-0.05?'\u2212':'')+Math.abs(v).toFixed(1);
    const band=s=>s<25?'Calm':s<50?'Elevated':s<75?'Stressed':'Distressed';
    return {...L, method:'v0.2', decoder_version:cds.decoder_version||null, A:I.A, pts, gapText:one(L.G),spreadText:L.S===null?'\u2014':Math.round(L.S).toLocaleString('en-US'),refS:ref?ref.S:null,spread_sources:L.S===null?null:{ORCL:{date:L.sO.date,bp:L.sO.bp,trades:Number(L.sO.trades)},CRWV:{date:L.sC.date,bp:L.sC.bp,trades:Number(L.sC.trades)}},v01G:L.G1,v01Text:one(L.G1),refG:ref?ref.G:null,refText:ref?one(ref.G):'—',closeText:one(I.G),Fb:band(L.F),state:L.G>=I.dead?'Stress sits in the debt':L.G<=-I.dead?'Stress sits in the GPUs':'Aligned',source_dates:{ORCL:L.o.date,CRWV:L.c.date},freshness:age((now||new Date()).toISOString().slice(0,10),L.date)>0?'dated':'today',status:'research',settlement_eligible:false,institutional_use_eligible:false};
  }
  return {timeline,liveIndex,availability,editionSpread,CDS_CARRY_DAYS,MAX_PENDING_FILES,MIN_SPREAD_TRADES};
});

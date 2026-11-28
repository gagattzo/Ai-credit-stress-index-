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
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const age = (to, from) => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY;
  const at = (e, d) => (e && Array.isArray(e.series) ? e.series : [])
    .filter(p => p.date <= d && finite(p.bp) && p.bp >= 0)
    .sort((a,b) => a.date.localeCompare(b.date)).pop() || null;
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
    if (!cds || !Array.isArray(cds.entities)) add('source_unavailable','The CDS source is unavailable.');
    else {
      const q = cds.source_quality;
      if (q && (q.calculation_eligible === false || ['partial','invalid','unavailable'].includes(q.status)))
        add('source_incomplete','The CDS source did not pass its completeness and integrity checks.');
      for (const id of ['CRWV','ORCL']) {
        const entity = cds.entities.find(e=>e.id===id), p = at(entity,today);
        if (!p) add('no_unambiguous_price',id+' has no accepted, unambiguous CDS price in the available history.',id);
        else if (age(today,p.date)>CDS_CARRY_DAYS) add('stale_cds',id+' has exceeded its '+CDS_CARRY_DAYS+'-day carry window.',id);
      }
    }
    return {status:reasons.length?'unavailable':'research',calculation_eligible:!reasons.length,
      settlement_eligible:false,institutional_use_eligible:false,reasons};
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
    const dates = [...new Set([...(o.series||[]), ...(c.series||[])].map(p=>p.date))]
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
      return {date:d,F,G:F-E.A,G1:F1-E.A,o:po,c:pc,edition:E.asOf,intraday:!!(po.intraday||pc.intraday)};
    }
    const chart=dates.map(d=>point(d)||{date:d,G:null});
    const pts=chart.filter(p=>p.G!==null), last=pts[pts.length-1];
    if (!last) return [];
    for (const p of [last.c,last.o]) if (age(today,p.date)>CDS_CARRY_DAYS) return [];
    pts.chart=chart;
    pts.reference=point(I.asOf);
    return pts;
  }
  function liveIndex(I,cds,now) {
    const pts=timeline(I,cds,now); if (!pts.length) return null;
    const L=pts[pts.length-1], ref=pts.reference;
    const one=v=>(v>=0.05?'+':v<=-0.05?'\u2212':'')+Math.abs(v).toFixed(1);
    const band=s=>s<25?'Calm':s<50?'Elevated':s<75?'Stressed':'Distressed';
    return {...L, method:'v0.2', decoder_version:cds.decoder_version||null, A:I.A, pts, gapText:one(L.G),v01G:L.G1,v01Text:one(L.G1),refG:ref?ref.G:null,refText:ref?one(ref.G):'—',closeText:one(I.G),Fb:band(L.F),state:L.G>=I.dead?'Stress sits in the debt':L.G<=-I.dead?'Stress sits in the GPUs':'Aligned',source_dates:{ORCL:L.o.date,CRWV:L.c.date},freshness:age((now||new Date()).toISOString().slice(0,10),L.date)>0?'dated':'today',status:'research',settlement_eligible:false,institutional_use_eligible:false};
  }
  return {timeline,liveIndex,availability,CDS_CARRY_DAYS};
});

/* Shared browser/server implementation of the restored CDS headline, method v0.2.
 * Cash bonds are deliberately outside this calculator. Changes to the bond research
 * series cannot change the headline or rewrite a published weekly edition. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ACSI_HEADLINE = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY = 86400000;
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const age = (to, from) => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY;
  const at = (e, d) => (e && Array.isArray(e.series) ? e.series : [])
    .filter(p => p.date <= d && finite(p.bp) && p.bp >= 0)
    .sort((a,b) => a.date.localeCompare(b.date)).pop() || null;
  function timeline(I, cds, now) {
    if (!I || !finite(I.A) || !Array.isArray(I.fin) || I.fin.length < 2 || !cds || !Array.isArray(cds.entities)) return [];
    const o = cds.entities.find(e => e.id === 'ORCL'), c = cds.entities.find(e => e.id === 'CRWV');
    if (!o || !c) return [];
    const today = (now || new Date()).toISOString().slice(0,10);
    const inputs = id => I.inputs.find(r => r.id === id);
    // Current input availability must not silently redistribute the frozen edition weights.
    const base = I.inputs.filter(r => (r.side === 'asset' && r.raw != null) || (I.fin.some(f=>f.id===r.id) && !['F1','F2'].includes(r.id)));
    for (const r of base) {
      const obs = r.id === 'F3' ? I.loanDate : r.obs_date;
      if (!obs || age(today,obs) < 0 || age(today,obs) > Number(r.window_days)) return [];
    }
    const dates = [...new Set([...(o.series||[]), ...(c.series||[])].map(p=>p.date))]
      .filter(d => d >= I.asOf && d <= today).sort();
    function point(d) {
      const po=at(o,d), pc=at(c,d);
      if (!po || !pc) return null;
      for (const [id,p] of [['F1',pc],['F2',po]]) if (age(d,p.date) > Number(inputs(id).window_days)) return null;
      const score = (id, raw, cap) => {
        const r=inputs(id), v=Math.max(0,100*(raw-Number(r.calm))/(Number(r.distress)-Number(r.calm)));
        return cap ? Math.min(100,v) : v;
      };
      const calc = cap => I.fin.reduce((sum,r)=>sum + (r.id==='F1' ? score('F1',pc.bp,cap) : r.id==='F2' ? score('F2',po.bp,cap) : cap ? r.score : r.open),0)/I.fin.length;
      const F=calc(false), F1=calc(true);
      return {date:d,F,G:F-I.A,G1:F1-I.A,o:po,c:pc,intraday:!!(po.intraday||pc.intraday)};
    }
    const chart=dates.map(d=>point(d)||{date:d,G:null});
    const pts=chart.filter(p=>p.G!==null), last=pts[pts.length-1];
    if (!last) return [];
    for (const [id,p] of [['F1',last.c],['F2',last.o]]) if (age(today,p.date)>Number(inputs(id).window_days)) return [];
    pts.chart=chart;
    pts.reference=point(I.asOf);
    return pts;
  }
  function liveIndex(I,cds,now) {
    const pts=timeline(I,cds,now); if (!pts.length) return null;
    const L=pts[pts.length-1], ref=pts.reference;
    const one=v=>(v>=0.05?'+':v<=-0.05?'\u2212':'')+Math.abs(v).toFixed(1);
    const band=s=>s<25?'Calm':s<50?'Elevated':s<75?'Stressed':'Distressed';
    return {...L, method:'v0.2', A:I.A, pts, gapText:one(L.G),v01G:L.G1,v01Text:one(L.G1),refG:ref?ref.G:null,refText:ref?one(ref.G):'—',closeText:one(I.G),Fb:band(L.F),state:L.G>=I.dead?'Stress sits in the debt':L.G<=-I.dead?'Stress sits in the GPUs':'Aligned',source_dates:{ORCL:L.o.date,CRWV:L.c.date},freshness:age((now||new Date()).toISOString().slice(0,10),L.date)>0?'dated':'today'};
  }
  return {timeline,liveIndex};
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {snapshot}=require('../api/index')._test;
const core=require('../headline');
const api=require('../api/_acsi');
const I=api.computeIndex(require('./fixtures/w48')());
const now=new Date('2026-11-28T12:00:00Z');
const data=()=>({decoder_version:'dtcc-strict-v1',source_quality:{status:'complete',calculation_eligible:true},entities:[
  {id:'CRWV',series:[{date:'2026-11-27',bp:1373,trades:1}]},
  {id:'ORCL',series:[{date:'2026-11-27',bp:373,trades:8}]},
]});
test('a valid research result cannot become a derivative fixing or institution-approved output',()=>{
  const r=snapshot(I,data(),now);
  assert.equal(r.status,'research');assert.ok(r.current.gap>50);
  assert.equal(r.fixing,null);assert.equal(r.settlement_eligible,false);
  assert.equal(r.institutional_use_eligible,false);assert.equal(r.mutable_research_series,true);
});
test('partial sources with plausible prices cannot silently update the headline',()=>{
  const d=data();d.source_quality={status:'partial',calculation_eligible:false};
  const r=snapshot(I,d,now);
  assert.equal(r.current,null);assert.equal(r.status,'unavailable');
  assert.equal(r.weekly_edition.gap,I.G);
  assert.ok(r.quality.reasons.some(x=>x.code==='source_incomplete'));
});
test('an unpriced required name has a specific visible reason and no reweighted headline',()=>{
  const d=data();d.entities[0].series=[];
  const r=snapshot(I,d,now);
  assert.equal(r.current,null);assert.ok(r.quality.reasons.some(x=>x.input==='CRWV'&&x.code==='no_unambiguous_price'));
});
test('source outage, stale CDS and held-input expiry have distinct reasons',()=>{
  assert.ok(core.availability(I,null,now).reasons.some(x=>x.code==='source_unavailable'));
  const d=data();d.entities[0].series[0].date='2026-11-10';
  assert.ok(core.availability(I,d,now).reasons.some(x=>x.code==='stale_cds'));
  assert.ok(core.availability(I,data(),new Date('2026-12-30')).reasons.some(x=>x.code==='held_inputs_expired'));
});

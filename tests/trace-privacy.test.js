const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('accidentally deployed private replay is rejected before any values are served',async()=>{
 const manifest={method_version:'bond-research-v1',private_candidate:true,publication_eligible:false};
 const files={
  'acsi_bond_manifest.json':manifest,
  'acsi_bond_spreads_daily.json':[{date:'2026-11-27',g_spread_issuer_capped_bp:12345.67}],
  'acsi_bond_universe_latest.json':[{id:'ACSI-BOND-01',latest_median_price:89.12345}],
 };
 const context={module:{exports:{}},__dirname:'/app/api',console:{error(){}},
  require:n=>n==='fs'?{readFileSync:p=>JSON.stringify(files[require('path').basename(p)])}:require(n)};
 vm.runInNewContext(fs.readFileSync(require.resolve('../api/trace'),'utf8'),context);
 const r={setHeader(){},status(v){this.code=v;return this;},send(v){this.body=JSON.parse(v);}};
 await context.module.exports({},r);
 assert.equal(r.code,503);assert.deepEqual(r.body.daily,[]);assert.deepEqual(r.body.universe,[]);
 assert.equal(r.body.status.publication_eligible,false);
 assert.ok(!JSON.stringify(r.body).includes('12345'));
});

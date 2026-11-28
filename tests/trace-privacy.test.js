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

async function responseFor(manifest, overrides={}) {
 const files={
  'acsi_bond_manifest.json':manifest,
  'acsi_bond_spreads_daily.json':[{date:'2026-11-27',publication_eligible:true,g_spread_issuer_capped_bp:12345.67}],
  'acsi_bond_universe_latest.json':[{id:'ACSI-BOND-01',last_trade_date:'2026-11-27',publication_eligible:true,latest_median_price:89.12345,latest_median_yield:12.345,latest_g_spread_bp:800}],
  ...overrides,
 };
 const context={module:{exports:{}},__dirname:'/app/api',console:{error(){}},
  require:n=>n==='fs'?{readFileSync:p=>JSON.stringify(files[require('path').basename(p)])}:require(n)};
 vm.runInNewContext(fs.readFileSync(require.resolve('../api/trace'),'utf8'),context);
 const r={setHeader(){},status(v){this.code=v;return this;},send(v){this.body=JSON.parse(v);}};
 await context.module.exports({},r);return r;
}
const authorized={method_version:'bond-research-v1',expected_session:'2026-11-27',
 public_market_data_authorized:true,collection_verification_status:'verified_snapshot',
 publication_authorization_status:'recorded_authorization',publication_authorization_sha256:'a'.repeat(64),
 publication_authorization_valid_from:'2026-11-27',publication_authorization_valid_through:'2026-11-27',publication_blockers:[]};

test('legacy public files cannot leak individual marks through a false publication flag',async()=>{
 for(const manifest of [{method_version:'bond-research-v1',publication_eligible:false},
                         {...authorized,publication_authorization_sha256:null},
                         {...authorized,collection_verification_status:'failed'},
                         {...authorized,publication_blockers:['publication_rights_unverified']}]) {
  const r=await responseFor(manifest);
  assert.equal(r.code,200);assert.equal(r.body.universe[0].latest_median_price,null);
  assert.equal(r.body.universe[0].latest_median_yield,null);assert.equal(r.body.universe[0].latest_g_spread_bp,null);
  assert.equal(r.body.daily[0].g_spread_issuer_capped_bp,null);
  assert.ok(!JSON.stringify(r.body).includes('89.12345'));
 }
});

test('authorized public marks require both observation and source date in rights scope',async()=>{
 const ok=await responseFor(authorized);
 assert.equal(ok.body.universe[0].latest_median_price,89.12345);
 assert.equal(ok.body.daily[0].g_spread_issuer_capped_bp,12345.67);
 const carried=await responseFor(authorized,{'acsi_bond_universe_latest.json':[
  {id:'ACSI-BOND-01',last_trade_date:'2026-11-25',publication_eligible:true,latest_median_price:89.12345}]});
 assert.equal(carried.body.universe[0].latest_median_price,null);
 const historical=await responseFor(authorized,{'acsi_bond_spreads_daily.json':[
  {date:'2026-11-25',publication_eligible:true,g_spread_issuer_capped_bp:12345.67}]});
 assert.equal(historical.body.daily[0].g_spread_issuer_capped_bp,null);
});


test('invalid calendar dates cannot authorize normalized dates',async()=>{
 const r=await responseFor({...authorized,expected_session:'2026-02-31',publication_authorization_valid_from:'2026-02-31',publication_authorization_valid_through:'2026-03-03'},
  {'acsi_bond_universe_latest.json':[{last_trade_date:'2026-02-31',publication_eligible:true,latest_median_price:89.12345}]});
 assert.equal(r.body.universe[0].latest_median_price,null);
});

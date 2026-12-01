const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const api=require('../api/_acsi');
const core=require('../headline');
const W48=require('./fixtures/w48');
const I=api.computeIndex(W48());
const cds={entities:[{id:'ORCL',latest:{date:'2026-11-27',bp:365},series:[{date:'2026-11-24',bp:365},{date:'2026-11-27',bp:365}]},{id:'CRWV',latest:{date:'2026-11-27',bp:1375},series:[{date:'2026-11-24',bp:1300},{date:'2026-11-27',bp:1375}]}]};
const now=new Date('2026-11-28T12:00:00Z');
test('browser and server use the identical calculation and dates',()=>{
 const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync(require.resolve('../headline'),'utf8'),ctx);
 const a=core.liveIndex(I,cds,now),b=ctx.ACSI_HEADLINE.liveIndex(I,cds,now);
 assert.equal(api.liveIndex,core.liveIndex);
 assert.equal(a.G,b.G);assert.equal(a.date,b.date);assert.equal(a.source_dates.CRWV,'2026-11-27');
 assert.ok(a.G>50);assert.equal(a.method,'v0.2');
});
test('missing constituent does not substitute the bond basket or redistribute weight',()=>{
 assert.equal(core.liveIndex(I,{entities:[cds.entities[0]],daily:[{g_spread_issuer_capped_bp:531}]},now),null);
 const altered={...cds,daily:[{date:'2026-11-27',g_spread_issuer_capped_bp:99999}]};
 assert.equal(core.liveIndex(I,altered,now).G,core.liveIndex(I,cds,now).G);
});
test('stale and future sources cannot produce current headline',()=>{
 assert.equal(core.liveIndex(I,cds,new Date('2027-02-01T12:00:00Z')),null);
 const future=structuredClone(cds);future.entities[1].series=[{date:'2026-12-02',bp:1500}];
 assert.equal(core.liveIndex(I,future,now),null);
});
test('a CDS level carries 10 days, as in the lab method, then the headline goes dark',()=>{
 assert.equal(core.CDS_CARRY_DAYS,10);
 const old=structuredClone(cds);old.entities[0].series=[{date:'2026-11-17',bp:340}];
 assert.equal(core.liveIndex(I,old,new Date('2026-11-27T12:00:00Z')).source_dates.ORCL,'2026-11-17');
 assert.equal(core.liveIndex(I,old,new Date('2026-11-28T12:00:00Z')),null);
});
test('out-of-order input is deterministic and frozen weekly edition remains unchanged',()=>{
 const before=JSON.stringify(I),a=core.liveIndex(I,cds,now);
 const rev=structuredClone(cds);rev.entities.forEach(e=>e.series.reverse());
 assert.equal(a.G,core.liveIndex(I,rev,now).G);assert.equal(JSON.stringify(I),before);
 assert.equal(I.gapText,'+43');
});
test('frontend contains valid JS, shared headline, and visible failure state',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(match[1]);
 assert.ok(html.includes('window.ACSI_HEADLINE.liveIndex'));
 assert.ok(html.includes('Current headline inputs unavailable'));
 assert.ok(!html.includes('Issuer-capped median'));
 assert.ok(!html.includes('CoreWeave divergence (+170'));
 assert.ok(!html.includes('traceAt('));
});
test('bond API reports artifact time, strips identifiers, and fails closed without manifest',async()=>{
 const src=fs.readFileSync(require.resolve('../api/trace'),'utf8');
 const files={
  'acsi_bond_manifest.json':{method_version:'research-v1',updated_at:'2026-11-28T07:00:00Z',source_market_date:'2026-11-27',quality_status:'incomplete',cusip:'PRIVATE'},
  'acsi_bond_spreads_daily.json':[{date:'2026-11-27',status:'incomplete',g_spread_issuer_capped_bp:null,cusip:'PRIVATE'}],
  'acsi_bond_universe_latest.json':[{id:'ACSI-BOND-01',status:'carried',latest_median_price:90,cusip:'PRIVATE'}]
 };
 const ctx={module:{exports:{}},__dirname:'/app/api',console:{error(){}},require:n=>n==='fs'?{readFileSync:p=>{const name=require('path').basename(p);if(!(name in files))throw Error('missing');return JSON.stringify(files[name]);}}:require(n)};
 vm.runInNewContext(src,ctx);
 const response=()=>({code:null,body:null,setHeader(){},status(c){this.code=c;return this;},send(s){this.body=JSON.parse(s);}});
 let r=response();await ctx.module.exports({},r);
 assert.equal(r.code,200);assert.equal(r.body.updated,'2026-11-28T07:00:00Z');assert.equal(r.body.source_market_date,'2026-11-27');
 assert.ok(!JSON.stringify(r.body).includes('PRIVATE'));
 delete files['acsi_bond_manifest.json'];r=response();await ctx.module.exports({},r);
 assert.equal(r.code,503);assert.equal(r.body.updated,null);assert.deepEqual(r.body.daily,[]);
});
test('actual homepage rendering runs without undefined c and agrees with shared server output',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const start=html.indexOf('  var renderAcsiLive = function');
 const end=html.indexOf('\n  (function () {',start);
 const nodes={};const node=()=>({textContent:'',style:{},classList:{add(){},remove(){},toggle(){}},children:[],replaceChildren(){this.children=[];},append(...v){this.children.push(...v);},appendChild(v){this.children.push(v);return v;}});
 const ctx={console,window:{ACSI_HEADLINE:{liveIndex:(i,c)=>core.liveIndex(i,c,now)}},D:W48(),ED:W48().edition[0],IDX:{...I},scores:I.fin.map(r=>({id:r.id,side:'financing',status:'fresh',score_exact:r.score,score_open:r.open})),loanMedian:{latest_date:I.loanDate},DAY:86400000,LIVEIDX:null,EDITIONS:[],LIVE:{},C:{fg2:'',green:'',orange:''},BAND_C:{},document:{body:node()},$:id=>nodes[id]||(nodes[id]=node()),el:()=>node(),d3:{utcFormat:()=>d=>d.toISOString().slice(0,10),format:()=>x=>String(Math.round(x))},signed1:x=>(x>=0?'+':'')+x.toFixed(1),fmtShort:x=>x,band:()=>'',drawLiveSpark(){},swapRating(){return null;},showHeadlineUnavailable(){throw Error('unexpected fallback');}};
 vm.runInNewContext(html.slice(start,end)+'\nrenderAcsiLive('+JSON.stringify(cds)+');',ctx);
 assert.equal(nodes['gap-num'].textContent,core.liveIndex(I,cds,now).gapText);
 assert.equal(nodes['lv-why'].children.length,2);
});
test('headline chart preserves missing points and rejects an expired latest constituent',()=>{
 const later=new Date('2026-12-08T12:00:00Z');
 const data=structuredClone(cds);
 data.entities[0].series=[{date:'2026-11-24',bp:365},{date:'2026-12-05',bp:365},{date:'2026-12-08',bp:365}];
 data.entities[1].series=[{date:'2026-11-24',bp:1375},{date:'2026-12-08',bp:1375}];
 const a=core.liveIndex(I,data,later);
 assert.equal(a.pts.chart.find(p=>p.date==='2026-12-05').G,null); // CoreWeave's last level is 11 days old that day
 data.entities[1].series.pop();
 assert.equal(core.liveIndex(I,data,later),null);
});
test('bond API preserves failed-run status without relabeling the previous source date',async()=>{
 const src=fs.readFileSync(require.resolve('../api/trace'),'utf8');
 const manifest={method_version:'bond-research-v1',updated_at:'2026-11-28T07:00:00Z',source_market_date:'2026-11-27',expected_market_date:'2026-11-30',quality_status:'source_collection_failed',status:'source_collection_failed',update_error:'Source collection incomplete',publication_eligible:false,perp_eligible:false,settlement_eligible:false};
 const ctx={module:{exports:{}},__dirname:'/app/api',console,require:n=>n==='fs'?{readFileSync:p=>JSON.stringify(p.endsWith('manifest.json')?manifest:[])}:require(n)};
 vm.runInNewContext(src,ctx);
 const r={setHeader(){},status(c){this.code=c;return this;},send(s){this.body=JSON.parse(s);}};await ctx.module.exports({},r);
 assert.equal(r.body.status.update_error,'Source collection incomplete');
 assert.equal(r.body.status.publication_eligible,false);assert.equal(r.body.status.perp_eligible,false);
 assert.equal(r.body.status.quality_status,'source_collection_failed');assert.equal(r.body.source_market_date,'2026-11-27');
});
test('actual CDS mini-spark renders its supplied series without interrupting headline updates',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const start=html.indexOf('  var miniSpark = function');
 const end=html.indexOf('\n  var drawCdsSparks',start);
 assert.ok(start>=0 && end>start);
 const points=[{t:new Date('2026-11-24'),v:1300},{t:new Date('2026-11-27'),v:1375}];
 const seen=[];
 const selection={append(){return this;},attr(){return this;},datum(value){seen.push(value);return this;}};
 const scale=()=>x=>Number(x);
 const line=()=>{const f=()=>'';f.x=()=>f;f.y=()=>f;return f;};
 const ctx={d3:{extent:(p,f)=>[Math.min(...p.map(f)),Math.max(...p.map(f))],scaleUtc:scale,scaleLinear:scale,select:()=>selection,line},points,host:{clientWidth:160,replaceChildren(){}}};
 vm.runInNewContext(html.slice(start,end)+'\nminiSpark(host,points,"#abc");',ctx);
 assert.equal(seen.length,1);
 assert.equal(seen[0],points);
});
test('ticker follows the headline, retains live CDS quotes, and resets on a later outage',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const ticker=html.slice(html.indexOf('  function renderTicker(items)'),html.indexOf('  // ---------- chart stats'));
 const fallback=html.slice(html.indexOf('  var showHeadlineUnavailable = function'),html.indexOf('  // Loader: same-origin API'));
 const nodes={};
 const node=(tag,cls,text='')=>({textContent:text,className:cls,style:{},children:[],attributes:{},classList:{remove(){}},setAttribute(k,v){this.attributes[k]=v;},replaceChildren(){this.children=[];},appendChild(v){this.children.push(v);return v;}});
 const base=[{s:'Insure Oracle debt',v:'old quote'},{s:'Debt stress',v:String(Math.round(I.F))},{s:'GPU stress',v:String(Math.round(I.A))},{s:'Stress gap',v:I.gapText}];
 const live=core.liveIndex(I,cds,now);
 const ctx={LIVEIDX:live,LIVE:{cdsTick:[{s:'Insure Oracle debt',v:'3.65%/yr'}]},IDX:{...I,state:I.state},ED:{as_of:I.asOf,method:'v0.1'},TICK_BASE:base,C:{},BAND_C:{},band:v=>v>=75?'Distressed':'Calm',signed1:v=>(v>=0?'+':'−')+Math.abs(v).toFixed(1),gapText:()=>I.gapText,document:{body:node()},$:id=>nodes[id]||(nodes[id]=node()),el:node};
 vm.createContext(ctx);vm.runInContext(ticker+fallback+'\nrenderTicker(LIVE.cdsTick.concat(TICK_BASE));',ctx);
 const entries=()=>nodes.ticker.children[0].children;
 const row=label=>entries().find(r=>r.children[0].textContent===label);
 const value=label=>row(label).children[1].textContent;
 assert.equal(value('Stress gap'),live.gapText);
 assert.equal(value('Debt stress'),live.F.toFixed(1));
 assert.equal(value('GPU stress'),live.A.toFixed(1));
 assert.equal(value('Insure Oracle debt'),'3.65%/yr');
 assert.equal(entries().filter(r=>r.children[0].textContent==='Insure Oracle debt').length,1);
 assert.equal(row('Stress gap').children.at(-1).textContent,'CDS headline '+live.date);
 vm.runInContext('showHeadlineUnavailable();',ctx);
 assert.equal(value('Stress gap'),nodes['gap-num'].textContent);
 assert.equal(value('Stress gap'),I.gapText);
 assert.equal(value('Debt stress'),String(Math.round(I.F)));
 assert.equal(row('Stress gap').children.at(-1).textContent,'Weekly '+I.asOf);
 assert.equal(nodes.ticker.children[1].attributes['aria-hidden'],'true');
});

test('an all-null bond history renders a compact preview without implying a live index',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const start=html.indexOf('  var renderTraceBasket = function');
 const end=html.indexOf('  // ---------- data download',start);
 const nodes={};
 const node=(tag,text='')=>({tag,textContent:text,style:{},children:[],hidden:false,
  set id(v){this._id=v;nodes[v]=this;},get id(){return this._id;},
  appendChild(n){this.children.push(n);return n;},replaceChildren(){this.children=[];}});
 const body=node('body'),tbody=node('tbody');
 const ctx={$:id=>nodes[id],el:(tag,cls,text)=>node(tag,text),document:{body,querySelector:()=>tbody}};
 vm.createContext(ctx);vm.runInContext(html.slice(start,end),ctx);
 const input={status:{quality_status:'collection_error',warnings:['Diagnostic limitation.']},
  daily:JSON.parse(fs.readFileSync(require.resolve('../data/acsi_bond_spreads_daily.json'),'utf8')),
  universe:[{id:'TEST',issuer:'Test issuer',status:'carried',last_trade_date:'2026-11-25'}]};
 // The fixture represents a failed launch: source coverage must not become a reading.
 input.daily=input.daily.map(p=>({...p,status:'collection_error',g_spread_equal_weighted_bp:null,g_spread_issuer_capped_bp:null}));
 ctx.renderTraceBasket(input);
 assert.match(nodes['trace-status'].textContent,/No verified basket readings/);
 assert.ok(!nodes['trace-status'].textContent.includes('collection_error'));
 assert.equal(nodes['trace-chart'].hidden,true);
 assert.equal(nodes['trace-chart'].children.length,0);
 assert.equal(nodes['trace-details'].tag,'details');
 assert.ok(!nodes['trace-details'].open);
 assert.match(nodes['trace-diagnostics'].textContent,/collection_error/);
 assert.equal(tbody.children.length,1);
 ctx.renderTraceBasket(input);
 assert.equal(body.children.length,1);
 assert.equal(tbody.children.length,1);
});

test('each past day is priced with the weekly edition current that day, never a later one',()=>{
 const later={...structuredClone(I),asOf:'2026-11-27',A:I.A+20,editions:[I]};
 const data=structuredClone(cds);
 data.entities[0].series=[{date:'2026-11-24',bp:365},{date:'2026-11-25',bp:373},{date:'2026-11-27',bp:380}];
 data.entities[1].series=[{date:'2026-11-24',bp:1300},{date:'2026-11-25',bp:1373},{date:'2026-11-27',bp:1400}];
 data.entities.forEach(e=>{e.latest=e.series.at(-1);});
 const chained=core.timeline(later,data,now),own=core.timeline(I,data,now);
 const at=(pts,d)=>pts.find(p=>p.date===d);
 assert.deepEqual(chained.map(p=>p.date),['2026-11-24','2026-11-25','2026-11-27']);
 assert.equal(at(chained,'2026-11-25').edition,'2026-11-24');
 assert.equal(at(chained,'2026-11-25').G,at(own,'2026-11-25').G);
 assert.equal(at(chained,'2026-11-27').edition,'2026-11-27');
 assert.ok(Math.abs(at(chained,'2026-11-27').F-at(chained,'2026-11-27').G-later.A)<1e-9);
 const alone={...later,editions:[]};
 assert.deepEqual(core.timeline(alone,data,now).map(p=>p.date),['2026-11-27']);
 assert.equal(core.liveIndex(later,data,now).G,core.liveIndex(alone,data,now).G);
 const ignoresLater={...I,editions:[later]};
 assert.deepEqual(core.timeline(ignoresLater,data,now).map(p=>p.G),own.map(p=>p.G));
});
test('editions manifest matches every published edition',()=>{
 const {build}=require('../build/editions');
 const onDisk=JSON.parse(fs.readFileSync(require.resolve('../e/editions.json'),'utf8'));
 assert.deepEqual(onDisk,JSON.parse(JSON.stringify(build())));
 assert.ok(onDisk.editions.some(e=>e.asOf===I.asOf));
});
test('day-by-day chart waits for five scored days and draws no stand-in week-ago line',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 assert.ok(html.includes('var enoughDays = pts.length >= 5;'));
 assert.ok(html.includes('var REF = pts.ref || null;'));
 assert.ok(!html.includes('pts.ref || pts[0]'));
 assert.ok(html.includes("getLive('/e/editions.json'"));
});

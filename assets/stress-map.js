/* AISTRESS research map. Render approved server observations; never infer a price. */
(function (global) {
  'use strict';
  const UP = ['#2A191B','#442121','#622A29','#843532','#AA403C'];
  const DOWN = ['#172723','#1C3A32','#214A3E','#275A49','#2C6B56'];
  const LEVEL = ['#1C1B1F','#2A2024','#3F2527','#5E2B2A','#843532','#AA403C'];
  const CHANGE_EDGES = [10,25,50,100], LEVEL_EDGES = [150,300,600,1000,1500];
  const NUMERIC = ['spread_bp','last_observed_spread_bp','change_5d_bp'];
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const text = s => typeof s === 'string' ? s : '';
  const count = n => Number.isInteger(n) && n >= 0 ? n : 0;
  const iso = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
  const fmt = n => finite(n) ? n.toLocaleString('en-US',{maximumFractionDigits:1}) : '—';
  const signed = n => finite(n) ? (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n)) : '—';
  const date = d => iso(d) ? new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Unavailable';
  const shortDate = d => iso(d) ? new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}) : '—';
  const band = (n, edges) => edges.filter(e => n > e).length;
  const array = a => Array.isArray(a) ? a : [];
  const direction = n => n > 0 ? '↑ Widening' : n < 0 ? '↓ Tightening' : '→ Unchanged';
  const privateNotice = doc => 'Replayed snapshot; collection is not live' + (doc.source_provenance_unverified ? ' and source provenance is unverified.' : '.');
  function normalizePayload(raw, options) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.borrowers)) throw new Error('Invalid map payload');
    if (raw.illustrative === true && !(options && options.allowIllustrative === true)) throw new Error('Illustrative data is not allowed');
    const privateResearch = raw.private_research === true || raw.private_candidate === true;
    if(privateResearch && !(options && options.allowPrivateResearch === true)) throw new Error('Private research is not allowed');
    const statuses = ['ok','feed_unavailable','publication_withheld','empty'];
    if (!statuses.includes(raw.module_status)) throw new Error('Invalid module status');
    const blocked = !privateResearch && (raw.module_status === 'publication_withheld' || raw.market_data_withheld === true);
    const feedDown = raw.module_status === 'feed_unavailable';
    const result = {
      illustrative: raw.illustrative === true, private_research:privateResearch, source_verification:text(raw.source_verification), source_provenance_unverified:raw.source_provenance_unverified===true, module_status: blocked ? 'publication_withheld' : privateResearch && raw.module_status==='publication_withheld'?'ok':raw.module_status,
      collection_status: text(raw.collection_status), method_version:text(raw.method_version),
      observation_date:iso(raw.observation_date) ? raw.observation_date : null,
      last_published_date:iso(raw.last_published_date) ? raw.last_published_date : null,
      last_checked:text(raw.last_checked), benchmark_label:text(raw.benchmark_label) || 'Treasury-relative spread proxy',
      source_url:text(raw.source_url)||text(raw.source_methodology_url), source_methodology_url:text(raw.source_methodology_url), methodology_url:text(raw.methodology_url),
      legend:{change_edges_bp:CHANGE_EDGES.slice(),level_edges_bp:LEVEL_EDGES.slice(),provisional:!raw.legend || raw.legend.provisional !== false},
      segments:array(raw.segments).filter(s=>s && typeof s.id==='string').map(s=>({id:s.id,label:text(s.label)})),
      trading_dates:array(raw.trading_dates).filter(iso),
      borrowers:[]
    };
    // Display bands are a versioned design contract, never rescaled from the sample.
    for (const key of ['change_edges_bp','level_edges_bp']) {
      const edges=raw.legend && raw.legend[key];
      const expected=key==='change_edges_bp'?4:5;
      if(Array.isArray(edges)&&edges.length===expected&&edges.every((v,i)=>finite(v)&&v>=0&&(i===0||v>edges[i-1]))) result.legend[key]=edges.slice();
    }
    const seen=new Set();
    for (const source of raw.borrowers) {
      if (!source || !text(source.id) || seen.has(source.id)) continue;
      seen.add(source.id);
      let status=['fresh','carried','insufficient_history','no_eligible_price','withheld'].includes(source.status)?source.status:'withheld';
      const row={
        id:source.id,display_name:text(source.display_name)||source.id,segment_id:text(source.segment_id),status,
        collection_status:text(source.collection_status)||text(source.collection_status_latest), level_kind:text(source.level_kind), source_dates:array(source.source_dates).filter(iso),
        observation_date:iso(source.observation_date)?source.observation_date:null,
        last_observed_date:iso(source.last_observed_date)?source.last_observed_date:null,
        comparison_start_date:iso(source.comparison_start_date)?source.comparison_start_date:null,
        withheld_reason:blocked?'Market values are withheld pending publication authorization.':text(source.withheld_reason),
        bonds_count:count(source.bonds_count),eligible_trades:count(source.eligible_trades),
        instruments_total:count(source.instruments_total),source_url:text(source.source_url),methodology_url:text(source.methodology_url),
        window:source.window&&typeof source.window==='object'?{start:iso(source.window.start)?source.window.start:null,end:iso(source.window.end)?source.window.end:null,trading_days:count(source.window.trading_days)}:null,
        evidence_window:source.evidence_window&&typeof source.evidence_window==='object'?{start:iso(source.evidence_window.start)?source.evidence_window.start:null,end:iso(source.evidence_window.end)?source.evidence_window.end:null,trading_days:count(source.evidence_window.trading_days)}:null,
        history:[],instruments:[]
      };
      NUMERIC.forEach(k=>row[k]=finite(source[k])?source[k]:null);
      if(blocked || status==='withheld') {
        row.status='withheld'; NUMERIC.forEach(k=>row[k]=null);
      } else if(status==='no_eligible_price') {
        NUMERIC.forEach(k=>row[k]=null);
      } else if(feedDown) {
        row.last_observed_spread_bp=finite(row.last_observed_spread_bp)?row.last_observed_spread_bp:row.spread_bp;
        row.last_observed_date=row.last_observed_date||row.observation_date;
        row.status=finite(row.last_observed_spread_bp)?'carried':'no_eligible_price';
        row.spread_bp=null;row.change_5d_bp=null;
      } else if(status==='carried') {
        row.spread_bp=null;row.change_5d_bp=null;
      } else if(!finite(row.spread_bp) || !row.observation_date) {
        row.status='withheld';NUMERIC.forEach(k=>row[k]=null);
        row.withheld_reason='The source did not supply an accepted current observation.';
      } else if(status==='insufficient_history'||!finite(row.change_5d_bp)||!row.comparison_start_date) {
        row.status='insufficient_history';row.change_5d_bp=null;row.last_observed_spread_bp=null;
      } else { row.last_observed_spread_bp=null; }
      // Suppression covers charts and instrument drawers as well as the tile.
      const suppress=blocked||row.status==='withheld';
      row.history=array(source.history).filter(h=>h&&iso(h.date)).map(h=>({date:h.date,
        spread_bp:!suppress&&h.kind!=='missing'&&finite(h.spread_bp)?h.spread_bp:null,
        kind:!suppress&&['observed','carried'].includes(h.kind)&&finite(h.spread_bp)?h.kind:'missing'})).sort((a,b)=>a.date.localeCompare(b.date));
      row.instruments=array(source.instruments).filter(x=>x&&typeof x==='object').map(x=>({
        id:text(x.id),description:text(x.description)||text(x.id),
        spread_bp:!suppress&&['eligible','carried'].includes(x.status)&&finite(x.spread_bp)?x.spread_bp:null,
        observation_date:iso(x.observation_date)?x.observation_date:null,
        status:suppress?'withheld':['eligible','carried','excluded','no_eligible_trade'].includes(x.status)?x.status:'withheld',
        status_note:suppress?'':text(x.status_note)
      }));
      result.borrowers.push(row);
    }
    result.coverage={total:Math.max(count(raw.coverage&&raw.coverage.total),result.borrowers.length),
      priced:result.borrowers.filter(r=>['fresh','insufficient_history'].includes(r.status)&&finite(r.spread_bp)).length,
      comparable:result.borrowers.filter(r=>r.status==='fresh'&&finite(r.change_5d_bp)).length};
    return result;
  }
  function appearance(row, mode, doc) {
    const out={background:'#111114',kind:'unavailable',main:'—',sub:'No eligible price',secondary:'',date:date(row.observation_date),colour:false};
    if(doc.module_status==='publication_withheld') {
      out.sub=['active','fresh','traded'].includes(row.collection_status)?'Traded':row.collection_status==='carried'?'Carried':row.collection_status==='no_eligible_price'?'No eligible price':'Price withheld';
      out.secondary='Values withheld';out.date=date(row.observation_date||row.last_observed_date||doc.observation_date);return out;
    }
    if(row.status==='fresh'||row.status==='insufficient_history') {
      out.kind=row.status;out.date=date(row.observation_date);
      if(mode==='level') {
        out.background=LEVEL[band(row.spread_bp,doc.legend.level_edges_bp)];out.main=fmt(row.spread_bp)+' bp';out.colour=true;
        out.sub=row.status==='fresh'?signed(row.change_5d_bp)+' bp · 5d':'Insufficient history';
        out.secondary='Current spread';
      } else if(row.status==='fresh') {
        const d=row.change_5d_bp;
        out.background=d===0?'#1D1D21':(d>0?UP:DOWN)[band(Math.abs(d),doc.legend.change_edges_bp)];
        out.main=signed(d)+' bp';out.sub=direction(d);out.secondary=fmt(row.spread_bp)+' bp current';out.colour=true;
      } else {out.sub='Insufficient history';out.secondary=fmt(row.spread_bp)+' bp current';}
    } else if(row.status==='carried') {
      out.sub=row.level_kind==='carried_composite'?'Carried composite':'Carried';out.secondary=row.level_kind==='carried_composite'?'Oldest source date':'Last observed';out.date=date(row.last_observed_date);
      if(mode==='level'&&finite(row.last_observed_spread_bp))out.main=fmt(row.last_observed_spread_bp)+' bp';
    } else if(row.status==='withheld') {out.sub='Price withheld';out.secondary='Reason in detail';}
    else out.secondary='No eligible observation';
    return out;
  }
  function node(tag, cls, content) {const n=document.createElement(tag);if(cls)n.className=cls;if(content!=null)n.textContent=content;return n;}
  function btn(label, cls, action) {const n=node('button',cls,label);n.type='button';if(action)n.addEventListener('click',action);return n;}
  function safeLink(href, label) {
    let url;try{url=new URL(href,global.location.href);}catch{return node('span','sm-muted',label+' unavailable');}
    if(url.protocol!=='https:' && !(url.origin===global.location.origin&&url.protocol==='http:'))return node('span','sm-muted',label+' unavailable');
    const a=node('a','sm-link',label);a.href=url.href;if(url.origin!==global.location.origin){a.target='_blank';a.rel='noopener noreferrer';}return a;
  }
  function svgEl(tag,attrs,content){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs||{}).forEach(([k,v])=>n.setAttribute(k,v));if(content!=null)n.textContent=content;return n;}
  function chart(row) {
    const section=node('div','sm-history');section.append(node('h4','sm-eyebrow','Spread history · bp'));
    const h=row.history.slice(-30), values=h.filter(x=>finite(x.spread_bp));
    if(!values.length){section.append(node('p','sm-placeholder','No publishable history for this borrower.'));return section;}
    const w=340,height=150,left=48,right=12,top=12,bottom=30;
    let low=Math.min(...values.map(x=>x.spread_bp)),high=Math.max(...values.map(x=>x.spread_bp));
    const padding=Math.max((high-low)*.1,3);low-=padding;high+=padding;
    const x=i=>left+(w-left-right)*i/Math.max(1,h.length-1),y=v=>top+(height-top-bottom)*(high-v)/(high-low);
    const svg=svgEl('svg',{viewBox:`0 0 ${w} ${height}`,role:'img','aria-label':`${row.display_name} spread history, ${date(h[0].date)} to ${date(h[h.length-1].date)}. Missing observations are gaps. Carried observations are dashed.`});
    [low,(low+high)/2,high].forEach(v=>{svg.append(svgEl('line',{x1:left,x2:w-right,y1:y(v),y2:y(v),class:'sm-chart-grid'}));svg.append(svgEl('text',{x:left-6,y:y(v)+4,'text-anchor':'end',class:'sm-chart-text'},fmt(v)));});
    let previous=null;
    h.forEach((p,i)=>{
      if(!finite(p.spread_bp)||p.kind==='missing'){previous=null;return;}
      if(previous){const carried=p.kind==='carried'||previous.p.kind==='carried';svg.append(svgEl('line',{x1:x(previous.i),y1:y(previous.p.spread_bp),x2:x(i),y2:y(p.spread_bp),class:carried?'sm-chart-carried':'sm-chart-observed'}));}
      svg.append(svgEl('circle',{cx:x(i),cy:y(p.spread_bp),r:2,class:p.kind==='carried'?'sm-point-carried':'sm-point-observed'}));previous={p,i};
    });
    svg.append(svgEl('text',{x:left,y:height-8,class:'sm-chart-text'},shortDate(h[0].date)));
    svg.append(svgEl('text',{x:w-right,y:height-8,'text-anchor':'end',class:'sm-chart-text'},shortDate(h[h.length-1].date)));
    section.append(svg,node('p','sm-small','Solid = observed · dashed = carried · gaps = unavailable'));return section;
  }
  function mount(root,options) {
    if(!root||!root.append)throw new Error('Stress Map root is required');
    const opts=options||{},controller=new AbortController();
    let doc=null,mode='change',selection=null,destroyed=false,width=0;
    root.classList.add('stress-map');if(!root.parentElement||!root.parentElement.classList.contains('board'))root.classList.add('board');
    root.setAttribute('aria-label','AI Credit Stress Map');
    function measure(){const next=root.clientWidth; if(next===width)return;width=next;root.dataset.layout=width>=1080?'wide':width>=600?'medium':'narrow';root.dataset.rowTiles=width<360?'true':'false';}
    const observer=global.ResizeObserver?new ResizeObserver(measure):null;if(observer)observer.observe(root);measure();
    function closeDetail(){const id=selection;selection=null;render();const tile=Array.from(root.querySelectorAll('.sm-tile')).find(t=>t.dataset.borrower===id);if(tile)tile.focus();}
    function select(id){selection=id;render();if(width<600){const back=root.querySelector('.sm-close');if(back)back.focus();root.scrollIntoView({block:'start',behavior:'instant'});}}
    function header() {
      const head=node('div','board-head sm-head');const title=node('h2',null,'AI Credit Stress Map');title.id=opts.headingId||'b10';head.append(node('span','tag','STRESS MAP'),title);
      const pill=node('span','pill','Cash bonds · Research');head.append(pill);
      if(doc&&doc.private_research)head.append(node('span','bandpill sm-private','PRIVATE RESEARCH · HISTORICAL REPLAY'));
      if(doc&&doc.illustrative)head.append(node('span','bandpill sm-illustrative','ILLUSTRATIVE DATA'));
      const save=btn('Save image','save sm-save',saveImage);save.disabled=!doc||!doc.borrowers.length;head.append(save);root.append(head);
    }
    function render() {
      if(destroyed)return;
      root.replaceChildren();root.classList.toggle('sm-sheet-open',!!selection);header();
      const body=node('div','sm-body');root.append(body);
      if(!doc){body.append(node('p','sm-loading','Loading borrower observations…'));root.setAttribute('aria-busy','true');return;}
      root.removeAttribute('aria-busy');
      const intro=node('div','sm-intro');intro.append(node('h3','sm-question','Where is credit getting more expensive?'));
      const coverage=node('div','sm-coverage');
      const asOf=doc.observation_date||doc.last_published_date;
      coverage.append(node('span',null,asOf?'Observed '+date(asOf):'Observation date unavailable'));
      coverage.append(node('strong',null,`${mode==='change'?'Comparable':'Priced'}: ${mode==='change'?doc.coverage.comparable:doc.coverage.priced} / ${doc.coverage.total} borrowers`));
      intro.append(coverage);body.append(intro);
      if(doc.private_research)body.append(node('p','sm-notice',privateNotice(doc)));
      if(doc.module_status==='publication_withheld')body.append(node('p','sm-notice','Market values are withheld pending publication authorization. The map shows collection statuses only.'));
      if(doc.module_status==='feed_unavailable'||['collection_error','paused','unavailable','failed'].includes(doc.collection_status))body.append(node('p','sm-notice','Collection is unavailable. Observation dates show the last available records; this is not a live feed.'));
      const toolbar=node('div','sm-toolbar'),controls=node('div','viewtog sm-modes');controls.setAttribute('role','group');controls.setAttribute('aria-label','Heatmap metric');
      [['change','5-day move'],['level','Current spread']].forEach(([key,label])=>{const b=btn(label,null,()=>{mode=key;render();root.querySelector(`[data-mode="${key}"]`).focus();});b.dataset.mode=key;b.setAttribute('aria-pressed',String(mode===key));controls.append(b);});
      toolbar.append(controls,node('span','sm-small',mode==='change'?'Change over five trading days':'Current Treasury-relative spread'));body.append(toolbar);
      if(doc.module_status==='empty'||!doc.borrowers.length){body.append(node('p','sm-placeholder','No eligible borrower observations are available for this date.'));return;}
      const layout=node('div','sm-layout'),map=node('div','sm-map-side');body.append(layout);layout.append(map);
      const valid=doc.borrowers.filter(r=>r.status==='fresh'&&finite(r.change_5d_bp));
      if(valid.length&&doc.module_status!=='publication_withheld') {
        const lead=valid.reduce((a,b)=>a.change_5d_bp>b.change_5d_bp?a:b);
        const line=node('div','sm-readline');
        if(mode==='change'&&lead.change_5d_bp>0)line.append(btn(`Largest widening: ${lead.display_name} ${signed(lead.change_5d_bp)} bp`,'sm-lead',()=>select(lead.id)));
        line.append(node('span','sm-small',`${valid.filter(x=>x.change_5d_bp>0).length} widening · ${valid.filter(x=>x.change_5d_bp<0).length} tightening · ${valid.filter(x=>x.change_5d_bp===0).length} unchanged`));map.append(line);
      }
      const segments=doc.segments.length?doc.segments:[{id:'',label:'Borrowers'}],assigned=new Set();
      function group(segment,rows){if(!rows.length)return;const section=node('section','sm-group');section.append(node('h4','sm-eyebrow',segment.label));const grid=node('div','sm-grid');section.append(grid);rows.forEach(row=>{assigned.add(row.id);const a=appearance(row,mode,doc);const tile=btn(null,'sm-tile',()=>select(row.id));tile.dataset.borrower=row.id;tile.dataset.kind=a.kind;tile.style.backgroundColor=a.background;tile.classList.toggle('sm-coloured',a.colour);tile.setAttribute('aria-pressed',String(selection===row.id));tile.setAttribute('aria-label',`${row.display_name}. ${a.main}. ${a.sub}. ${a.secondary}. ${a.date}. Show evidence.`);tile.append(node('span','sm-tile-name',row.display_name),node('span','sm-tile-value',a.main),node('span','sm-tile-direction',a.sub));const foot=node('span','sm-tile-foot');foot.append(node('span',null,a.secondary),node('span',null,a.date));tile.append(foot);grid.append(tile);});map.append(section);}
      segments.forEach(s=>group(s,doc.borrowers.filter(r=>r.segment_id===s.id)));
      group({label:doc.segments.length?'Other borrowers':'Borrowers'},doc.borrowers.filter(r=>!assigned.has(r.id)));
      map.append(legend());
      const detail=node('aside','sm-detail');detail.setAttribute('aria-label','Borrower evidence');layout.append(detail);
      const row=doc.borrowers.find(r=>r.id===selection);
      if(row)renderDetail(detail,row);else{detail.classList.add('sm-idle');detail.append(node('h3',null,'Follow the pressure'),node('p',null,'Select a borrower to inspect its observations, contributing bonds and source status.'),node('p','sm-small','Red means widening. Teal means tightening, not low risk. Hatched tiles are carried, unavailable or withheld.'));
      }
      const foot=node('div','sm-footer');foot.append(safeLink(doc.methodology_url||'/docs/stress-map-research-v1.md','Methodology'),node('span','sm-small',doc.benchmark_label));body.append(foot);
      if(doc.illustrative)body.append(node('p','sm-small','Illustrative figures only. Not current market observations or confirmed index constituents.'));
    }
    function legend(){
      const area=node('div','sm-legend');
      if(doc.module_status!=='publication_withheld'){
        area.append(node('div','sm-small',mode==='change'?'Tightening ← Five-day spread change → Widening':'Lower ← Current spread → Higher'));
        const bar=node('div','sm-legend-bar');const colours=mode==='change'?[...DOWN].reverse().concat(['#1D1D21'],UP):LEVEL;
        colours.forEach(c=>{const s=node('span');s.style.backgroundColor=c;bar.append(s);});area.append(bar);
        const labels=node('div','sm-legend-labels');
        const edges=mode==='change'?doc.legend.change_edges_bp:doc.legend.level_edges_bp;
        const values=mode==='change'?['≤ −'+fmt(edges[edges.length-1])+' bp','0','≥ +'+fmt(edges[edges.length-1])+' bp']:[`≤ ${fmt(edges[0])} bp`,fmt(edges[2])+' bp',fmt(edges[edges.length-1])+'+ bp'];values.forEach(v=>labels.append(node('span',null,v)));area.append(labels);
      }
      area.append(node('p','sm-small','Hatched = carried, unavailable or withheld · Equal tiles: area is not debt size or index weight.'));
      if(doc.module_status!=='publication_withheld')area.append(node('p','sm-small',doc.legend.provisional?'Fixed display bands · provisional, not risk thresholds · overflow keeps the exact value':'Fixed display bands · not risk thresholds · overflow keeps the exact value'));return area;
    }
    function renderDetail(panel,row){
      const top=node('div','sm-detail-head');const names=node('div');names.append(node('span','sm-eyebrow','BORROWER'),node('h3',null,row.display_name));top.append(names,btn(width<600?'← Back to map':'Close','sm-close',closeDetail));panel.append(top);
      const blocked=doc.module_status==='publication_withheld'||row.status==='withheld';
      const current=row.status==='carried'?row.last_observed_spread_bp:row.spread_bp;
      const metrics=node('div','sm-metrics');
      [[row.status==='carried'?(row.level_kind==='carried_composite'?'Carried composite':'Last observed spread'):'Current spread',!blocked&&finite(current)?fmt(current)+' bp':'—',date(row.last_observed_date||row.observation_date)],['5-day change',!blocked&&finite(row.change_5d_bp)?signed(row.change_5d_bp)+' bp':'—',!blocked&&finite(row.change_5d_bp)?direction(row.change_5d_bp):'Not calculated']].forEach(([label,value,sub])=>{const box=node('div','sm-metric');box.append(node('span','sm-small',label),node('strong',null,value),node('span','sm-small',sub));metrics.append(box);});panel.append(metrics);
      if(row.status==='fresh'&&row.comparison_start_date)panel.append(node('p','sm-small',`Compared ${date(row.comparison_start_date)} → ${date(row.observation_date)} · 5 trading days`));
      let reason;
      if(blocked)reason=row.withheld_reason||'No accepted publishable price is available.';
      else if(row.status==='fresh')reason=row.change_5d_bp===0?'Spread was unchanged over five trading days.':`Spread ${row.change_5d_bp>0?'widened':'tightened'} by ${fmt(Math.abs(row.change_5d_bp))} bp over five trading days.`;
      else if(row.status==='carried')reason=row.level_kind==='carried_composite'?'This composite includes carried bond marks. The date is the oldest contributing observation; no fresh change is calculated.':'This is a carried observation. No fresh change is calculated.';
      else if(row.status==='insufficient_history')reason='A current price is available, but the required five-trading-day comparison is not.';
      else reason='No eligible price is available for this borrower.';
      panel.append(node('p','sm-summary',reason),chart(row));
      const evidence=node('div','sm-evidence');evidence.append(node('h4','sm-eyebrow','EVIDENCE'),node('p',null,`${row.bonds_count} bonds · ${row.eligible_trades} eligible trades`));
      if(row.evidence_window&&row.evidence_window.start&&row.evidence_window.end)evidence.append(node('p','sm-small',`Evidence window: ${date(row.evidence_window.start)} → ${date(row.evidence_window.end)} · ${row.evidence_window.trading_days} trading ${row.evidence_window.trading_days===1?'day':'days'}`));panel.append(evidence);
      const disclosure=node('details','sm-instruments'),sum=node('summary',null,`Contributing instruments (${row.instruments_total||row.instruments.length})`);disclosure.append(sum);
      if(!row.instruments.length)disclosure.append(node('p','sm-small','Instrument evidence is unavailable.'));
      row.instruments.forEach(item=>{const line=node('div','sm-instrument');line.append(node('strong',null,item.description),node('span',null,finite(item.spread_bp)?fmt(item.spread_bp)+' bp':'—'),node('span','sm-small',date(item.observation_date)),node('span','sm-small',item.status.replaceAll('_',' ')+(item.status_note?' · '+item.status_note:'')));disclosure.append(line);});panel.append(disclosure);
      const links=node('div','sm-links');links.append(safeLink(row.source_url||doc.source_url||doc.source_methodology_url||'/api/stress-map','Source & eligibility'),safeLink(row.methodology_url||doc.methodology_url||'/docs/stress-map-research-v1.md','Methodology'));panel.append(links);
      if(doc.last_checked){const d=new Date(doc.last_checked);if(!Number.isNaN(d.getTime()))panel.append(node('p','sm-small','Last checked '+d.toLocaleString('en-GB',{timeZone:'UTC'})+' UTC'));}
    }
    function saveImage(){
      if(!doc||!doc.borrowers.length)return;
      // Export from the same normalized view: withheld fields cannot reappear here.
      const rows=doc.borrowers.slice(0,20),cols=5,tileW=216,tileH=82,gap=10,startX=40,startY=156;
      const svg=svgEl('svg',{xmlns:'http://www.w3.org/2000/svg',width:1200,height:630,viewBox:'0 0 1200 630'});
      svg.append(svgEl('rect',{width:1200,height:630,fill:'#09090A'}));
      const defs=svgEl('defs'),pattern=svgEl('pattern',{id:'sm-export-hatch',width:7,height:7,patternUnits:'userSpaceOnUse',patternTransform:'rotate(45)'});pattern.append(svgEl('line',{x1:0,y1:0,x2:0,y2:7,stroke:'#EDEDEF','stroke-opacity':'.06','stroke-width':2}));defs.append(pattern);svg.append(defs);
      const label=(x,y,s,size=16,colour='#EDEDEF')=>svgEl('text',{x,y,fill:colour,'font-family':'Arial, sans-serif','font-size':size},s);
      svg.append(label(40,40,'AISTRESS · CASH BONDS · RESEARCH',15,'#D8A03D'),label(40,84,'AI Credit Stress Map',34));
      svg.append(label(40,116,`${mode==='change'?'5-trading-day change':'Current spread'} · Observed ${date(doc.observation_date||doc.last_published_date)} · ${mode==='change'?doc.coverage.comparable:doc.coverage.priced} / ${doc.coverage.total} ${mode==='change'?'comparable':'priced'}`,16));
      if(doc.illustrative)svg.append(label(840,40,'ILLUSTRATIVE DATA',18,'#D8A03D'));
      if(doc.private_research)svg.append(label(720,40,'PRIVATE RESEARCH · HISTORICAL REPLAY',15,'#D8A03D'));
      rows.forEach((row,i)=>{const a=appearance(row,mode,doc),x=startX+(i%cols)*(tileW+gap),y=startY+Math.floor(i/cols)*(tileH+gap);svg.append(svgEl('rect',{x,y,width:tileW,height:tileH,rx:8,fill:a.background,stroke:a.colour?'none':'#3A3A41'}));if(!a.colour)svg.append(svgEl('rect',{x,y,width:tileW,height:tileH,rx:8,fill:'url(#sm-export-hatch)'}));svg.append(label(x+12,y+22,row.display_name.length>25?row.display_name.slice(0,24)+'…':row.display_name,14));svg.append(label(x+12,y+48,a.main,22),label(x+12,y+68,a.sub+(row.status==='carried'?' · '+shortDate(row.last_observed_date):''),12,'#C4C4CA'));});
      const legendText=doc.module_status==='publication_withheld'?'Market values withheld · statuses only':mode==='change'?'Teal = tightening · red = widening · bp over five trading days':'Current spread in bp · darker red = higher';
      if(doc.module_status!=='publication_withheld') {
        const edges=mode==='change'?doc.legend.change_edges_bp:doc.legend.level_edges_bp;
        let colours,captions;
        if(mode==='change') {
          colours=[...DOWN].reverse().concat(['#1D1D21'],UP);
          const positives=['0…+'+fmt(edges[0]),...edges.slice(1).map((e,i)=>'+'+fmt(edges[i])+'…+'+fmt(e)),'>+'+fmt(edges.at(-1))];
          const negatives=['<−'+fmt(edges.at(-1)),...edges.slice().reverse().slice(1).map((e,i)=>'−'+fmt(edges[edges.length-1-i])+'…−'+fmt(e)),'−'+fmt(edges[0])+'…0'];
          captions=negatives.concat(['0'],positives);
        } else {
          colours=LEVEL;
          captions=['≤ '+fmt(edges[0]),...edges.slice(1).map((e,i)=>fmt(edges[i])+'…'+fmt(e)),'> '+fmt(edges.at(-1))];
        }
        const slot=1120/colours.length;
        colours.forEach((colour,i)=>{
          svg.append(svgEl('rect',{x:40+i*slot,y:528,width:slot-2,height:8,rx:2,fill:colour}));
          const caption=label(40+(i+.5)*slot,552,captions[i],12,'#C4C4CA');caption.setAttribute('text-anchor','middle');svg.append(caption);
        });
      }
      svg.append(label(40,574,legendText+(doc.module_status==='publication_withheld'?'':' · fixed display bands (bp)'),14));
      if(doc.private_research)svg.append(label(40,138,privateNotice(doc),13,'#D8A03D'));
      svg.append(label(40,596,doc.borrowers.length>20?`First 20 of ${doc.borrowers.length} borrowers · stable universe order · subset`:'Equal tiles · carried/missing/withheld observations have no stress colour',12,'#C4C4CA'));
      svg.append(label(40,618,doc.benchmark_label,12,'#8A8A92'),label(1060,618,'aistress.si',15,'#D8A03D'));
      const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download=`aistress-map-${doc.observation_date||'unavailable'}-${mode}.svg`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    async function load(){
      try{const response=await fetch(opts.endpoint||'/api/stress-map',{signal:controller.signal,credentials:'same-origin',cache:'no-cache'});if(!response.ok)throw new Error('Feed unavailable');setData(await response.json());}
      catch(error){if(destroyed||error.name==='AbortError')return;doc={module_status:'feed_unavailable',borrowers:[],coverage:{total:0,priced:0,comparable:0},segments:[],legend:{provisional:true},benchmark_label:'Treasury-relative spread proxy'};render();const retry=btn('Retry','sm-retry',()=>{doc=null;render();load();});root.querySelector('.sm-body').append(retry);}
    }
    function setData(raw){doc=normalizePayload(raw,opts);if(selection&&!doc.borrowers.some(r=>r.id===selection))selection=null;render();return doc;}
    const escape=e=>{if(e.key==='Escape'&&selection)closeDetail();};root.addEventListener('keydown',escape);
    render();if(opts.data)setData(opts.data);else load();
    return {setData,reload:load,destroy(){destroyed=true;controller.abort();if(observer)observer.disconnect();root.removeEventListener('keydown',escape);root.replaceChildren();}};
  }
  const api={mount,normalizePayload,appearance,privateNotice};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  global.AIStressMap=api;
})(typeof window!=='undefined'?window:globalThis);

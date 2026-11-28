const fs = require('fs');
const path = require('path');
const pick = (row, fields) => Object.fromEntries(fields.filter(k => Object.hasOwn(row,k)).map(k => [k,row[k]]));
const MARKET_FIELDS = ['g_spread_equal_weighted_bp','g_spread_issuer_capped_bp','latest_median_price','latest_median_yield','latest_g_spread_bp'];
const publicAuthorized = (manifest, ...days) => {
  if (manifest.private_candidate || manifest.public_market_data_authorized !== true ||
      manifest.collection_verification_status !== 'verified_snapshot' ||
      manifest.publication_authorization_status !== 'recorded_authorization' ||
      (manifest.publication_blockers || []).length ||
      !/^[0-9a-f]{64}$/.test(manifest.publication_authorization_sha256 || '')) return false;
  const start=manifest.publication_authorization_valid_from, end=manifest.publication_authorization_valid_through;
  const iso = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  return iso(start) && iso(end) && days.length > 0 && days.every(d=>iso(d) && start<=d && d<=end);
};
const protect = (row, fields, authorized) => {
  const value=pick(row,fields);
  if (!authorized || row.publication_eligible !== true) {
    for (const key of MARKET_FIELDS) if (Object.hasOwn(value,key)) value[key]=null;
    value.publication_eligible=false; value.market_data_withheld=true;
  }
  return value;
};
const DAILY = ['date','method_version','status','publication_eligible','perp_eligible','settlement_eligible','g_spread_equal_weighted_bp','g_spread_issuer_capped_bp','active_bonds_count','active_issuers_count','bonds_traded_today','total_trades_today','coverage','carried_bonds_count'];
const BOND = ['id','issuer','issuer_group','tenant_group','description','coupon_rate','maturity_date','is_144a','last_trade_date','days_since_last_trade','latest_median_price','latest_median_yield','latest_g_spread_bp','status','settlement_eligible','eligible_trades','carry_days','eligible_prints','stale_sessions'];
DAILY.push('market_data_withheld');
BOND.push('publication_eligible','market_data_withheld');
const STATUS = ['method_version','source_market_date','expected_market_date','updated_at','generated_at','as_of','expected_session','latest_complete_date','quality_status','status','update_error','source_fetched_at','treasury_errors','basket_size','issuer_count','minimum_customer_trade_size','minimum_eligible_prints','max_carry_sessions','settlement_eligible','perp_eligible','publication_eligible','provenance','provenance_warnings','warnings','coverage','active_bonds_count','active_issuers_count','carried_bonds_count','methodology_url'];
STATUS.push('calculation_status','collection_status','collection_verification_status',
  'last_collection_attempt_at','last_successful_collection_at','publication_authorization_status',
  'publication_blockers','public_market_data_authorized','publication_authorization_valid_from','publication_authorization_valid_through','market_data_withheld','fresh_fixed_weight','carried_fixed_weight','coverage_fixed_weight');
module.exports = async (_req,res) => {
  res.setHeader('content-type','application/json; charset=utf-8');
  res.setHeader('cache-control','public, s-maxage=60, stale-while-revalidate=60');
  try {
    const read = name => JSON.parse(fs.readFileSync(path.join(__dirname,'..','data',name),'utf8'));
    const manifest=read('acsi_bond_manifest.json');
    // Copying a private replay into the public directory cannot expose its values.
    if(manifest.private_candidate===true) throw new Error('private research export');
    const status=pick(manifest,STATUS);
    // A manifest is mandatory: unversioned old exports cannot masquerade as the repaired series.
    if (!status.method_version) throw new Error('missing methodology version');
    res.status(200).send(JSON.stringify({updated:status.updated_at||status.generated_at||null,
      source_market_date:status.source_market_date||status.as_of||null,status,
      daily:read('acsi_bond_spreads_daily.json').map(r=>protect(r,DAILY,publicAuthorized(manifest,r.date))),
      universe:read('acsi_bond_universe_latest.json').map(r=>protect(r,BOND,publicAuthorized(manifest,manifest.expected_session||manifest.as_of,r.last_trade_date)))}));
  } catch (err) {
    console.error('Bond research unavailable:',err.message);
    res.status(503).send(JSON.stringify({updated:null,source_market_date:null,status:{quality_status:'unavailable',status:'unavailable',settlement_eligible:false,perp_eligible:false,publication_eligible:false,warnings:['Verified bond research output unavailable.']},daily:[],universe:[]}));
  }
};

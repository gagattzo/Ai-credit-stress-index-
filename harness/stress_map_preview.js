#!/usr/bin/env node
'use strict';
// Build an offline, private research view. Never write this output to deployed files.
const fs = require('node:fs');
const path = require('node:path');
const {buildStressMap} = require('../lib/stress-map');
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const value = flag => {
  const i = args.indexOf(flag);
  return i < 0 ? null : args[i + 1];
};
const dataDir = path.resolve(ROOT, value('--data-dir') || 'private_data/stress-map-replay');
const output = path.resolve(ROOT, value('--out') || 'private_data/stress-map-preview.html');
const privateRoot = path.join(ROOT, 'private_data') + path.sep;
if (!output.startsWith(privateRoot) || !dataDir.startsWith(privateRoot)) {
  throw new Error('Private research input and output must remain under ignored private_data/.');
}
const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const manifest = read(dataDir, 'acsi_bond_manifest.json');
if (manifest.private_candidate !== true) throw new Error('An explicitly private replay manifest is required.');
const payload = buildStressMap({
  manifest,
  universe: read(path.join(ROOT, 'config'), 'bond_universe.json'),
  universeMetadata: read(dataDir, 'acsi_bond_universe_latest.json'),
  inputs: read(dataDir, 'acsi_bond_inputs_daily.json'),
  daily: read(dataDir, 'acsi_bond_spreads_daily.json'),
  calendar: read(path.join(ROOT, 'config'), 'bond_calendar.json'),
  defaultEvents: read(path.join(ROOT, 'config'), 'default_events.json'),
}, {privateResearch: true, asOf: manifest.as_of});
if (payload.private_research !== true) throw new Error('Adapter did not identify a private research result.');
// Absolute code/documentation links also work when this offline file is opened locally.
payload.methodology_url = 'https://github.com/gagattzo/Ai-credit-stress-index-/blob/feat/stress-map-data/docs/stress-map-research-v1.md';
payload.source_methodology_url = 'https://github.com/gagattzo/Ai-credit-stress-index-/blob/main/docs/bond-research-v1.md';
const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const sourceHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const siteCss = sourceHtml.split('<style>')[1].split('</style>')[0];
const mapCss = fs.readFileSync(path.join(ROOT, 'assets/stress-map.css'), 'utf8');
const mapJs = fs.readFileSync(path.join(ROOT, 'assets/stress-map.js'), 'utf8');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>AISTRESS · Private research heatmap</title>
<style>${siteCss}\n${mapCss}\nmain.wrap { padding-top:28px; padding-bottom:28px; }</style></head>
<body><main class="wrap"><section class="board" id="stress-map" aria-labelledby="b10"><div id="stress-map-root"></div>
<noscript>Enable JavaScript to inspect this private historical research replay.</noscript></section></main>
<script type="application/json" id="stress-map-payload">${safeJson}</script>
<script>${mapJs}</script><script>window.AIStressMap.mount(document.getElementById('stress-map-root'),{data:JSON.parse(document.getElementById('stress-map-payload').textContent),allowPrivateResearch:true,allowIllustrative:false});</script>
</body></html>\n`;
fs.mkdirSync(path.dirname(output), {recursive: true});
fs.writeFileSync(output, html);
fs.writeFileSync(output.replace(/\.html$/, '') + '.json', JSON.stringify(payload, null, 2) + '\n');
console.log(JSON.stringify({output, observation_date: payload.observation_date, coverage: payload.coverage,
  private_research: payload.private_research, source_provenance_unverified: payload.source_provenance_unverified}));

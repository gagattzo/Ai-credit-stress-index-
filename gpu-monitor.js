/* Persisted hourly observations. Independent of headline.js and all settlement calculations. */
(function () {
  'use strict';
  var host = document.getElementById('gpu-monitor');
  if (!host) return;
  var data = null, selected = 'runpod:b200:secure', horizon = '1d', refreshing = false, retrievalError = false;
  var $ = function (id) { return document.getElementById(id); };
  var node = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var date = function (iso) { if (typeof iso !== 'string' || !iso) return 'unknown'; var t = new Date(iso); return isNaN(t) ? 'unknown' : t.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; };
  var number = function (v) { return typeof v === 'number' && isFinite(v); };
  var money = function (v) { return number(v) ? '$' + v.toFixed(2) : '—'; };
  var fresh = function (r) { var age = Date.now() - Date.parse(r.observed_at); return r.quality === 'observed' && age >= -60000 && age <= 7200000; };
  var stock = function (r) {
    var a = r.availability || {};
    if (Date.now() - Date.parse(a.observed_at) > 7200000) return 'Stock: stale';
    if (number(a.available_gpus)) return a.available_gpus + ' GPUs available';
    return 'Stock: ' + (a.status || 'unknown');
  };
  var label = function (r) { return r.provider + ' · ' + r.tier; };
  var changeText = function (c) { return c && number(c.pct) ? (c.pct > 0 ? '+' : '') + c.pct.toFixed(1) + '%' : 'History building'; };

  function chart(row, target) {
    var history = row.history || [], valid = history.filter(function (p) { return number(p.price); });
    if (!valid.length) { target.appendChild(node('p', null, 'No observed price history for this exact offering.')); return; }
    if (valid.length < 2) { target.appendChild(node('p', null, 'First observation: ' + money(valid[0].price) + ' on ' + date(valid[0].at) + '. Changes will appear when comparable earlier observations exist.')); return; }
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 800 160'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', row.model + ' ' + label(row) + ' advertised price history; missing observations break the line');
    var minT = Date.parse(history[0].at), maxT = Date.parse(history[history.length - 1].at);
    var minP = Math.min.apply(null, valid.map(function (p) { return p.price; }));
    var maxP = Math.max.apply(null, valid.map(function (p) { return p.price; }));
    var pad = Math.max((maxP - minP) * .15, maxP * .005, .01), lo = minP - pad, hi = maxP + pad;
    var path = '', continuous = false, previousTime = null;
    history.forEach(function (p) {
      var t = Date.parse(p.at);
      if (!number(p.price)) { continuous = false; previousTime = t; return; }
      if (previousTime != null && t - previousTime > 7200000) continuous = false;
      var x = 56 + (t - minT) / Math.max(1, maxT - minT) * 730, y = 18 + (hi - p.price) / (hi - lo) * 110;
      path += (continuous ? ' L' : ' M') + x.toFixed(2) + ',' + y.toFixed(2); continuous = true; previousTime = t;
    });
    var line = document.createElementNS(ns, 'path'); line.setAttribute('d', path); line.setAttribute('fill', 'none'); line.setAttribute('stroke', '#45b08c'); line.setAttribute('stroke-width', '2'); svg.appendChild(line);
    [[minP, 123], [maxP, 25]].forEach(function (p) { var t = document.createElementNS(ns, 'text'); t.setAttribute('x', '0'); t.setAttribute('y', p[1]); t.setAttribute('fill', '#8a8a92'); t.setAttribute('font-size', '12'); t.textContent = money(p[0]); svg.appendChild(t); });
    target.appendChild(svg); target.appendChild(node('p', null, date(history[0].at) + ' → ' + date(history[history.length - 1].at) + ' · USD per GPU-hour · advertised prices'));
  }

  function render() {
    if (!data) return;
    var age = Date.now() - Date.parse(data.checked_at), stale = !isFinite(age) || age > 7200000 || age < -60000;
    $('gm-quality').textContent = stale ? 'STALE SNAPSHOT' : data.status === 'ok' ? 'HOURLY OBSERVATIONS' : 'SOURCE GAP';
    $('gm-status').textContent = 'Last collection: ' + date(data.checked_at) + ' · ' + data.coverage.runpod_prices + '/8 RunPod prices';
    var warn = $('gm-warning');
    warn.textContent = stale ? 'The scheduled collection is late. Last observed prices are shown with their dates; current changes and basket levels are withheld.' : retrievalError || data.history_read_error ? 'The latest history could not be reached. Showing the dated saved snapshot.' : data.status !== 'ok' ? 'A source check failed or prices are missing. Successful sources remain available; missing prices are not filled into research baskets.' : '';
    warn.hidden = !warn.textContent;
    var grid = $('gm-grid'); grid.replaceChildren();
    var header = node('div', 'gm-grid-head'); ['', 'RunPod · Secure', 'RunPod · Community', 'Akash · Marketplace'].forEach(function (s) { header.appendChild(node('span', null, s)); }); grid.appendChild(header);
    ['H100 SXM', 'H200 SXM', 'B200', 'B300'].forEach(function (model) {
      var line = node('div', 'gm-row'); line.appendChild(node('div', 'gm-model', model));
      [['RunPod', 'secure'], ['RunPod', 'community'], ['Akash', 'marketplace']].forEach(function (pair) {
        var r = data.rows.find(function (r) { return r.model === model && r.provider === pair[0] && r.tier === pair[1]; });
        if (!r) return;
        var current = !stale && fresh(r), c = current && r.changes && r.changes[horizon];
        var button = node('button', 'gm-cell' + (c && c.pct > 0 ? ' up' : c && c.pct < 0 ? ' down' : '') + (!current ? ' stale' : ''));
        button.type = 'button'; button.setAttribute('aria-pressed', String(selected === r.id));
        button.setAttribute('aria-label', model + ', ' + label(r) + ', ' + (current ? money(r.usd_per_gpu_hr) : 'last observation or no current price'));
        button.appendChild(node('span', 'gm-provider', label(r)));
        var shown = number(r.usd_per_gpu_hr) ? r.usd_per_gpu_hr : r.last_good && r.last_good.usd_per_gpu_hr;
        button.appendChild(node('span', 'gm-price', money(shown)));
        button.appendChild(node('span', 'gm-change', current ? changeText(c) : number(shown) ? 'Last observed · stale' : r.quality === 'not_listed' ? 'Not listed' : 'No quoted price'));
        button.appendChild(node('span', 'gm-stock', stock(r)));
        button.addEventListener('click', function () { selected = r.id; render(); }); line.appendChild(button);
      }); grid.appendChild(line);
    });
    var row = data.rows.find(function (r) { return r.id === selected; }) || data.rows[0], detail = $('gm-detail'); detail.replaceChildren();
    detail.appendChild(node('h4', null, row.model + ' · ' + label(row)));
    detail.appendChild(node('p', null, row.price_kind + ' · ' + row.rental_terms + ' · ' + row.region));
    var at = row.quality === 'observed' ? row.observed_at : row.last_good && row.last_good.observed_at;
    detail.appendChild(node('p', null, 'Price observed: ' + date(at) + '. ' + stock(row) + '. Availability is advertised capacity, not measured utilization.'));
    var cp = fresh(row) && !stale && row.changes && row.changes[horizon];
    if (cp) detail.appendChild(node('p', null, horizon + ' matched change: ' + changeText(cp) + ' · ' + date(cp.from) + ' → ' + date(cp.to)));
    chart(row, detail);
    var a = node('a', null, 'Original provider source ↗'); a.href = row.source_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; detail.appendChild(a);
    var baskets = $('gm-shadow'); baskets.replaceChildren();
    data.shadow.forEach(function (b) {
      var box = node('div'), value = b.latest && b.latest.price_index;
      var complete = Object.keys(b.weights).every(function (id) { return data.rows.some(function (r) { return r.id === id && fresh(r); }); });
      box.appendChild(node('span', null, b.label + ' · experimental price index'));
      box.appendChild(node('b', null, !stale && complete && number(value) ? value.toFixed(2) : '—'));
      box.appendChild(node('small', null, b.baseline ? '100 at ' + date(b.baseline.at) + ' · 4 fixed models' : 'Waiting for all four models')); baskets.appendChild(box);
    });
  }

  async function load() {
    if (refreshing) return; refreshing = true;
    try {
      var r = await fetch('/api/gpu-monitor', { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('snapshot unavailable');
      var j = await r.json(); if (j.schema_version !== 1 || !Array.isArray(j.rows)) throw new Error('invalid snapshot');
      data = j; retrievalError = false;
    } catch (_) {
      retrievalError = true;
      if (!data) {
        try { var backup = await fetch('/data/gpu/latest.json', { signal: AbortSignal.timeout(5000) }); if (backup.ok) { var saved = await backup.json(); if (saved.schema_version === 1) data = saved; } } catch (_) {}
      }
    } finally {
      refreshing = false;
      if (data) render();
      else { $('gm-quality').textContent = 'UNAVAILABLE'; $('gm-status').textContent = 'No verified snapshot available. The credit index is unaffected.'; }
    }
  }
  $('gm-horizon').addEventListener('change', function (e) { horizon = e.target.value; render(); });
  load(); setInterval(function () { if (!document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { render(); load(); } });
})();

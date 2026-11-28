"""Local browser regression: API fixtures never contact market sources."""
import functools,json,pathlib,threading,http.server,os
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
threading.Thread(target=server.serve_forever,daemon=True).start()
cds={'entities':[]}
for id,bp in [('ORCL',365),('CRWV',1375)]:
 points=[{'date':d,'bp':bp,'trades':8} for d in ['2026-11-24','2026-11-27']]
 cds['entities'].append({'id':id,'name':id,'latest':points[-1],'series':points,'last_trade':'2026-11-27T20:00:00Z'})
trace={'status':{'quality_status':'awaiting_data','source_market_date':'2026-11-27','expected_market_date':'2026-11-27','method_version':'research-v1'},'daily':[],'universe':[]}
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}),args=['--no-sandbox'])
  page=browser.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.clock.install(time=__import__('datetime').datetime(2026,11,28,12,tzinfo=__import__('datetime').timezone.utc))
  def route(r):
   data=cds if r.request.url.endswith('/api/cds') else trace if r.request.url.endswith('/api/trace') else {}
   r.fulfill(status=200,content_type='application/json',body=json.dumps(data))
  page.route('**/api/**',route)
  page.goto(f'http://127.0.0.1:{server.server_port}',wait_until='networkidle')
  page.wait_for_function("document.querySelector('#gap-num').textContent !== '—'")
  print('headline',page.locator('#gap-num').inner_text())
  assert float(page.locator('#gap-num').inner_text())>50
  assert 'CoreWeave' in page.locator('#lv-why').inner_text()
  assert 'awaiting_data' in page.locator('#trace-diagnostics').inner_text()
  assert not errors,errors
  # A source outage must replace the formerly live number with an explicit dated fallback.
  page.unroute('**/api/**');page.route('**/api/**',lambda r:r.fulfill(status=503,body='{}'))
  page.reload(wait_until='networkidle');page.wait_for_function("document.querySelector('#wk-close-w').textContent.includes('unavailable')")
  assert page.locator('#gap-num').inner_text()=='+43'
  assert '2026-11-24' in page.locator('#wk-close-w').inner_text()
  assert not errors,errors
  print('browser render and visible outage fallback passed')
  browser.close()
finally:server.shutdown()

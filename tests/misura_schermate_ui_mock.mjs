// R1.51 — misura dei tempi: l'app manda i tempi di schermate e chiamate (op perf_log), senza cambiare nulla di visibile. Server web su 127.0.0.1:18933.
import { chromium, webkit } from '/Users/massimilianozubboli/cw-probe/node_modules/playwright-core/index.mjs'
const ENGINE = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium'
const perf = []; const asked = []
const user = { id: 1, name: 'Max', role: 'chef', lang: 'it', station: null }
function api(op, b) {
  asked.push(op)
  if (op === 'perf_log') { perf.push(...b.rows); return { ok: true, n: b.rows.length } }
  switch (op) {
    case 'me': return { ok: true, user }
    case 'shift': return { today: '2026-12-19', plan_date: '2026-12-19', user, items: [], messages: [], done_today: [], reports: [], people: [], my_reports: [] }
    case 'recipes': return { recipes: [] }
    case 'mre_list': return { recipes: [], pending: 0 }
  }
  return [400, 'bad_op']
}
let pass = 0, fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++ }
const browser = ENGINE === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell` })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); const pg = await ctx.newPage()
pg.on('pageerror', e => ok(false, 'errore JS: ' + e.message))
await pg.route('**/functions/v1/brigade-app-api*', async r => { const b = JSON.parse(r.request().postData() || '{}'); const out = api(b.op, b); if (Array.isArray(out)) return r.fulfill({ status: out[0], contentType: 'application/json', body: JSON.stringify({ ok: false, error: out[1] }) }); await new Promise(x => setTimeout(x, b.op === 'shift' ? 250 : 20)); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) }) })
await pg.route('**/fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }))
await pg.addInitScript(() => { localStorage.setItem('brigade-app-token', 'a'.repeat(64)); localStorage.setItem('brigade-app-lang', 'it') })
await pg.goto('http://127.0.0.1:18933/index.html'); await pg.waitForTimeout(1200)
await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await pg.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }))
await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await pg.waitForTimeout(600)
const ops = perf.filter(r => r.kind === 'op'), scr = perf.filter(r => r.kind === 'screen')
ok(ops.some(r => r.name === 'shift' && r.ms >= 200 && r.ms < 5000), 'tempo della chiamata «shift» misurato (~250 ms finti)')
ok(!perf.some(r => r.name === 'perf_log' || r.name === 'login'), 'perf_log e login non misurano se stessi')
ok(scr.length >= 1 && scr.some(r => r.name === 'today' && r.ms >= 200 && r.first === true), 'schermata «today» misurata fino all arrivo dei dati')
ok(perf.every(r => typeof r.ms === 'number' && r.ms >= 0 && r.ms < 120000), 'tutti i tempi sono numeri sensati')
ok(!JSON.stringify(perf).match(/Max|pin|token/i), 'nessun nome o dato personale nei tempi')
await browser.close(); console.log(`${pass} PASS, ${fail} FAIL`); process.exit(fail ? 1 : 0)

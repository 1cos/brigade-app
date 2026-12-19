// B-25 passo 1 — prova schermate Catering (eventi passati, Production/Shopping/Cost) con la risposta VERA di Mason (fixture). Server web su 127.0.0.1:18931.
// Uso: [BROWSER=webkit] node tests/catering_plan_ui_mock.mjs <cartella_uscita>
import { chromium, webkit } from '/Users/massimilianozubboli/cw-probe/node_modules/playwright-core/index.mjs'
import fs from 'node:fs'
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true })
const F = JSON.parse(fs.readFileSync(new URL('./catering_plan_mason_fixture.json', import.meta.url))), FA = JSON.parse(fs.readFileSync(new URL('./catering_plan_ashley_fixture.json', import.meta.url)))
const ASH = '3a9c0167-7c27-4f53-8894-a1c65f2996bd'
const ID = '7c4b3029-f4c9-4a64-a17d-c2844e54bf06'
const EV = { id: ID, name: 'Mason Rehearsal', date: '2026-10-09', time: '18:00:00', guests: 45, status: 'definite', links: 3, past: true }
const FUT = { id: '11111111-1111-1111-1111-111111111111', name: 'Evento Futuro', date: '2026-12-01', time: '12:00:00', guests: 30, status: 'definite', links: 0, past: false }
const ENGINE = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium', P = ENGINE === 'webkit' ? 'wk_' : ''
let role = 'chef'; const asked = []
const user = () => role === 'chef' ? { id: 1, name: 'Max', role: 'chef', lang: 'it', station: null } : { id: 38, name: 'Pablo', role: 'staff', lang: 'it', station: 'Salad Station' }

const FIX = JSON.parse(fs.readFileSync(new URL('./avvisi_prezzi_fixture.json', import.meta.url)))
let EMPTY = false
function api(op, b) {
  const u = user(), chef = u.role === 'chef'; asked.push(u.name + ':' + op)
  switch (op) {
    case 'me': return { ok: true, user: u }
    case 'shift': return { today: '2026-12-19', plan_date: '2026-12-19', user: u, items: [], messages: [], done_today: [], reports: [], people: [], my_reports: [] }
    case 'recipes': return { recipes: [] }
    case 'mre_list': return { recipes: [], pending: 0 }
    case 'office': return chef ? { checked_at: new Date().toISOString(), today: '2026-12-19', decisions: [], stale: [], history: [], completeness: [], invoices: { warnings: 0, invoices: 0, needs: [], queue: [], info: [], docs: [], tile: {} } } : [403, 'forbidden']
    case 'avvisi_prezzi': return chef ? (EMPTY ? Object.assign({}, FIX, { avvisi: [] }) : FIX) : [403, 'forbidden']
  }
  return [400, 'bad_op']
}
let pass = 0, fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++ }
const browser = ENGINE === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell` })
async function page(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: w < 900 })
  const pg = await ctx.newPage()
  pg.on('pageerror', e => ok(false, 'errore JS: ' + e.message))
  await pg.route('**/functions/v1/brigade-app-api*', async r => { const b = JSON.parse(r.request().postData() || '{}'); const out = api(b.op, b); if (Array.isArray(out)) return r.fulfill({ status: out[0], contentType: 'application/json', body: JSON.stringify({ ok: false, error: out[1] }) }); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) }) })
  await pg.route('**/fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }))
  await pg.addInitScript(() => { localStorage.setItem('brigade-app-token', 'a'.repeat(64)); localStorage.setItem('brigade-app-lang', 'it'); navigator.serviceWorker && (navigator.serviceWorker.register = () => Promise.resolve()) })
  await pg.goto('http://127.0.0.1:18931/index.html'); await pg.waitForTimeout(700)
  return pg
}
const H1 = pg => pg.locator('#main h1').first().textContent()
const noH = async (pg, where) => { const r = await pg.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(r[0] <= r[1], `${where}: niente scorrimento laterale`) }

for (const [dev, w, h] of [['telefono', 390, 844], ['tablet', 820, 1180], ['computer', 1440, 900]]) {
  role = 'chef'; EMPTY = false; let pg = await page(w, h)
  await pg.click('button.w[data-w="office"]'); await pg.waitForTimeout(500)
  ok(await pg.locator('button[data-a="openPrezzi"]').count() === 1, `${dev} · Ufficio: c'è la riga «Avvisi prezzi»`)
  await pg.click('button[data-a="openPrezzi"]'); await pg.waitForTimeout(600)
  ok((await H1(pg)) === 'Avvisi prezzi', `${dev} · apre la schermata Avvisi prezzi`)
  const t = await pg.locator('#main').innerText()
  ok(/Asparagus/.test(t) && /Liquid Egg/.test(t) && /Tarragon/.test(t) && /Garlic/.test(t) && /Olives/.test(t), `${dev} · i 5 ingredienti in avviso`)
  ok(/\+36\.7%/.test(t) && /-52\.4%/.test(t) && /Ultimo 1\.983/.test(t) && /Ultimo/.test(t) && /Media/.test(t), `${dev} · scarto, ultimo e media visibili`)
  ok((t.match(/Confezioni diverse nel periodo/g) || []).length === 3, `${dev} · nota «confezioni diverse» su 3 ingredienti`)
  ok(/solo lettura, nessun costo cambia/.test(t) && /\d+ ingredienti con un costo/.test(t), `${dev} · dichiara solo lettura e quanti ingredienti copre`)
  await pg.screenshot({ path: `${OUT}/${P}${dev}_avvisi.png`, fullPage: true }); await noH(pg, `${dev} avvisi`)
  EMPTY = true; await pg.evaluate(() => { try { sessionStorage.clear() } catch (e) {} })
  await pg.close()
  role = 'staff'; pg = await page(w, h)
  ok(await pg.locator('button.w[data-w="office"]').count() === 0, `${dev} · staff: nessun Ufficio`)
  await pg.close()
}
console.log(`\n${pass} PASS · ${fail} FAIL`); await browser.close(); process.exit(fail ? 1 : 0)

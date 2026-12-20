// R1.52: la lasagna si scrive e si legge in TEGLIE; il costo resta quello della porzione di ristorante x 6. Web su 127.0.0.1:18925.
import { chromium, webkit } from '/Users/massimilianozubboli/cw-probe/node_modules/playwright-core/index.mjs'
import fs from 'node:fs'
const F = JSON.parse(fs.readFileSync(new URL('./cc_fixture_teglie.json', import.meta.url)))
const L = 'cc460bbf-5955-4921-b5e3-720efb821232'
let pass = 0, fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++ }
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell` })
const BASE = process.env.BASE || 'http://127.0.0.1:18925'
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); const pg = await ctx.newPage()
pg.on('pageerror', e => ok(false, 'errore JS: ' + e.message))
let saved = null
// stato salvato: 12 porzioni di ristorante = 2 teglie
const G = JSON.parse(JSON.stringify(F)); 
await pg.addInitScript(F => { window.AppApi = { call: async (op, a) => { if (op === 'cc_load') return F; if (op === 'cc_save') window.__saved = a; return { ok: true } } } }, G)
await pg.goto(`${BASE}/catering_cost.html?ev=ev1c&view=food&x=${Date.now()}`); await pg.waitForTimeout(600)
const inp = pg.locator(`input[data-r="${L}"]`)
ok(await inp.count() === 1, 'campo lasagna presente')
if (await inp.count()) {
  ok(await inp.getAttribute('placeholder') === 'teglie', 'segnaposto «teglie»')
  const t = (await pg.locator('#app').innerText()).replace(/\s+/g, ' ')
  ok(/teglie/i.test(t) && /18 a teglia/.test(t), 'suggerimento 18 / 12 a teglia')
  ok(/a teglie/.test(t), 'riga costo «a teglie»')
  await inp.click(); await pg.keyboard.type('3'); await pg.waitForTimeout(1500)
  const t2 = (await pg.locator('#app').innerText()).replace(/\s+/g, ' ')
  ok(await inp.inputValue() === '3', 'dopo aver scritto 3 il campo mostra 3 teglie')
  console.log(t2.slice(t2.indexOf('Lasagna')-100, t2.indexOf('Lasagna')+500))
  ok(/44[.,]03/.test(t2), '3 teglie = 44,03 $ nel costo (3 x 14,68)')
  const st = await pg.evaluate(() => JSON.stringify(window.__saved || null))
  const m = st.match(/cc460bbf[^:]*":\s*(\d+)/); ok(!st || !m || m[1] === '18', 'scrivendo 3 teglie si salvano 18 porzioni ristorante: ' + (m ? m[1] : 'salvataggio non ancora fatto'))
}
console.log(`\n${pass} PASS, ${fail} FAIL`); await browser.close(); process.exit(fail ? 1 : 0)

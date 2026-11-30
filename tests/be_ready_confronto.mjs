// B-192 passo 2: be_ready (max-8 POS) AFFIANCATA alla checklist e al consumo vero. Sola lettura, nessuna scrittura.
// Dati: distinta/ricette = copia del 16/10 (~/brigade-audit-work/b52/data); vendite POS e consumi = dal vivo, estratti 30/11 (be_ready/*.txt).
import fs from 'node:fs'
import { loadC } from './checklist_dump.mjs'
import * as CL from '../supabase/functions/_shared/checklist_core.js'
import { beReady } from '../supabase/functions/_shared/be_ready_core.js'
import { load } from '../../../passo1/vendite_lib.mjs'
const C = loadC(), V = load(), D = process.env.HOME + '/brigade-audit-work/b192_assistente/be_ready/'
const PREP = { lobster: 296, shrimp: 470, gnocco: 271, arrabbiata: 233, calamari: 266, salmon: 413, branzino_whole: 316 }
const cons = {}; for (const l of fs.readFileSync(D + 'consumi.txt', 'utf8').trim().split('\n')) { const [p, s] = l.split('|'); cons[p] = Object.fromEntries(s.split(',').map(x => { const [d, q] = x.split(':'); return ['2026-' + d, Number(q)] })) }
const items = Object.values(CL.STATIONS).flatMap(s => s.items)
const days = V.open.filter(d => d >= '2026-11-12' && d <= '2026-11-28')
const rows = []
for (const day of days) {
  const data = { today: day, bom: C.bom, recipes: C.recipes, yields: C.yields, sales: V.sales.filter(s => s.date < day), openDates: V.open.filter(d => d < day) }
  const br = beReady(Object.assign({ items }, data))
  for (const st of Object.values(CL.STATIONS)) {
    const ck = CL.stationPriorities(Object.assign({}, data, { station: Object.keys(CL.STATIONS).find(k => CL.STATIONS[k] === st) }))
    for (const c of ck.items) { const b = br.items.find(x => x.key === c.key); const real = PREP[c.key] ? (cons[PREP[c.key]][day] ?? 0) : null
      rows.push({ day, key: c.key, unit: c.unit, real, checklist: c.qty, be_ready: b.qty, stretta: b.tight ? b.tight.qty : null, samples: b.samples }) }
  }
}
fs.writeFileSync(D + 'confronto_righe.json', JSON.stringify(rows, null, 1))
const keys = [...new Set(rows.map(r => r.key))]
const stat = (rs, f) => { const v = rs.filter(r => r.real != null && f(r) != null); if (!v.length) return null
  return { n: v.length, coperto: Math.round(100 * v.filter(r => f(r) >= r.real).length / v.length), corto_grosso: Math.round(100 * v.filter(r => r.real > 0 && f(r) < 0.8 * r.real).length / v.length), spreco_tot: Math.round(100 * v.reduce((a, r) => a + Math.max(f(r) - r.real, 0), 0) / Math.max(1, v.reduce((a, r) => a + r.real, 0))) } }
const tab = []
for (const k of [...keys, 'TUTTE']) { const rs = k === 'TUTTE' ? rows : rows.filter(r => r.key === k); tab.push({ voce: k, checklist: stat(rs, r => r.checklist), be_ready: stat(rs, r => r.be_ready), stretta: stat(rs, r => r.stretta) }) }
console.log(JSON.stringify(tab))
console.log('giorni', days.length, days.join(' '))

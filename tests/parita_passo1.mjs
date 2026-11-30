// B-192 passo 1: foto dell'output della Cucina (checklist 3 stazioni × tutti i giorni di servizio + schede ingrediente con fornitore).
// Uso: node tests/parita_passo1.mjs <file_uscita.json>  — prima e dopo lo spostamento delle regole: i due file devono essere identici.
import fs from 'node:fs'
import crypto from 'node:crypto'
import { loadC } from './checklist_dump.mjs'
import * as CL from '../supabase/functions/_shared/checklist_core.js'
import { load, cardFor } from './knowledge_dump.mjs'
const C = loadC(), out = { checklist: {}, ingredienti: {} }
const days = [...new Set(C.openDates)].sort().filter(d => d >= '2026-09-25')
for (const st of Object.keys(CL.STATIONS)) for (const d of days) {
  const r = CL.stationPriorities(Object.assign({}, C, { today: d, station: st }))
  out.checklist[st + '|' + d] = { chef: r, cook: CL.forCook ? CL.forCook(r) : null }
}
const all = load()
for (const ing of all.ingredients) for (const chef of [true, false]) { try { out.ingredienti[ing.id + '|' + chef] = cardFor(all, ing.id, chef) } catch (e) { out.ingredienti[ing.id + '|' + chef] = 'ERR ' + e.message } }
out.margini = { MARGINS: CL.MARGINS, DEFAULT: CL.DEFAULT_MARGIN }
const s = JSON.stringify(out); fs.writeFileSync(process.argv[2], s)
console.log('giorni', days.length, 'schede checklist', Object.keys(out.checklist).length, 'schede ingrediente', Object.keys(out.ingredienti).length, 'sha256', crypto.createHash('sha256').update(s).digest('hex'))

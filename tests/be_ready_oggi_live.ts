// Parte A (B-192): be_ready con il codice INSTALLATO (v68) su una copia di sola lettura dei dati vivi del 30/11; Chef fittizio. Tempo = solo calcolo, senza rete.
import * as KIT from '../supabase/functions/brigade-app-api/kitchen.ts'
import { makeSvc } from './live_dump_svc.ts'
const { svc, writes, data } = makeSvc(Deno.args[0])
const chef = { id: 1, role: 'chef' } as any
const NOW = new Date('2026-11-30T15:00:00Z')
const t0 = performance.now(); const r: any = await KIT.beReadyOp(chef, {}, svc, { now: NOW }); const ms = Math.round(performance.now() - t0)
console.log(JSON.stringify({ ms, writes: writes.length, day: r.day, items: r.items.map((i: any) => ({ key: i.key, unit: i.unit, samples: i.samples, need: i.need, qty: i.qty, tight: i.tight, per_recipe: i.per_recipe, series: i.series })) }))

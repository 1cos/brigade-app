// B-192 passo 3 (su COPIA): checklist PASTA vecchia vs alimentata da be_ready, voce per voce, stessi giorni. Dati: copia di sola lettura dei dati vivi 30/11.
import * as KIT from '../supabase/functions/brigade-app-api/kitchen.ts'
import * as CL from '../supabase/functions/_shared/checklist_core.js'
import { makeSvc } from './live_dump_svc.ts'
const { svc, writes } = makeSvc(Deno.args[0]); const chef = { id: 1, role: 'chef' } as any
const days = ['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27', '2026-11-28', '2026-11-30']
const flat = (o: any, p = '', out: Record<string, string> = {}) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) flat(o[k], p + '.' + k, out); else out[p] = JSON.stringify(o); return out }
const rows: any[] = [], unexpected: string[] = [], cookDiff: string[] = []
const OK = /^\.(need|qty|pieces)$|^\.why\.(method|margin|day\..*|round|notes\..*)$|^\.status$/   // differenze attese dal cambio di calcolo
for (const day of days) {
  const NOW = new Date(day + 'T17:00:00Z')
  const a: any = await KIT.smartChecklist(chef, { station: 'pasta', day }, svc, { now: new Date('2026-12-01T17:00:00Z'), feed: false })
  const b: any = await KIT.smartChecklist(chef, { station: 'pasta', day }, svc, { now: new Date('2026-12-01T17:00:00Z'), feed: true })
  for (const ca of a.items) { const cb = b.items.find((x: any) => x.key === ca.key)
    const fa = flat(ca), fb = flat(cb); const ks = new Set([...Object.keys(fa), ...Object.keys(fb)])
    for (const k of ks) if (fa[k] !== fb[k] && !OK.test(k)) unexpected.push(`${day} ${ca.key} ${k}: ${fa[k]} → ${fb[k]}`)
    rows.push({ day, key: ca.key, unit: ca.unit, prima: ca.qty, dopo: cb.qty, vero: ca.actual, variante: cb.why.method.startsWith('90th') ? 'P90' : 'max' }) }
  // vista cuoco: stessa forma (stesse chiavi), cambia solo il numero
  const ka = CL.forCook(a, 1), kb = CL.forCook(b, 1)
  const sh = (x: any) => JSON.stringify(x.items.map((c: any) => Object.keys(c).sort()))
  if (sh(ka) !== sh(kb)) cookDiff.push(day + ' forma diversa')
}
// interruttore spento = identico a oggi
const off1: any = await KIT.smartChecklist(chef, { station: 'pasta', day: '2026-11-24' }, svc, { now: new Date('2026-12-01T17:00:00Z') })
const off2: any = await KIT.smartChecklist(chef, { station: 'pasta', day: '2026-11-24' }, svc, { now: new Date('2026-12-01T17:00:00Z'), feed: false })
// altre stazioni non toccate
const ov1: any = await KIT.smartChecklist(chef, { station: 'oven', day: '2026-11-24' }, svc, { now: new Date('2026-12-01T17:00:00Z'), feed: false })
const ov2: any = await KIT.smartChecklist(chef, { station: 'oven', day: '2026-11-24' }, svc, { now: new Date('2026-12-01T17:00:00Z'), feed: true })
console.log(JSON.stringify({ rows, unexpected, cookDiff, interruttore_spento_identico: JSON.stringify(off1.items) === JSON.stringify(off2.items), oven_identico_con_feed: JSON.stringify(ov1.items) === JSON.stringify(ov2.items), scritture: writes.length }))

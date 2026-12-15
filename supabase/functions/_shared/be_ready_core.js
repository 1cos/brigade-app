// B-192 passo 2 — «Be Ready With» = MAX-8 SOLO POS (formula chiusa da Max il 29/11/2026). SOLA LETTURA, funzione pura.
// Per ogni voce della checklist: il massimo, fra gli ultimi 8 stessi giorni della settimana con vendite POS, della quantità
// di preparazione = (porzioni vendute del piatto, o del modificatore) × quantità per porzione della distinta ufficiale.
// Giorni chiusi (nessuna vendita nel giorno) esclusi per costruzione; i «finito/86» NON sono visibili qui (dichiarato).
// NON alimenta la checklist: è un calcolo AFFIANCATO per il confronto. La variante stretta (p90) è solo parallela.
import { dishesFor } from './checklist_core.js'
import { BE_READY } from './kitchen_config.js'

const dow = iso => new Date(iso + 'T12:00:00Z').getUTCDay()
const r1 = x => Math.round(x * 10) / 10
function perDay(dishes, sales) {
  const idx = { item: {}, modifier: {} }
  for (const s of sales) { const m = idx[s.kind === 'modifier' ? 'modifier' : 'item'], k = String(s.name || '').trim().toLowerCase(); (m[k] = m[k] || {})[s.date] = (m[k][s.date] || 0) + (Number(s.qty) || 0) }
  return dishes.map(d => { const src = d.addon ? idx.modifier : idx.item, per = {}
    ;[...new Set(d.pos_names.map(n => n.trim().toLowerCase()))].forEach(n => { Object.entries(src[n] || {}).forEach(([dt, q]) => { per[dt] = (per[dt] || 0) + q }) })
    return { d, per } })
}
function pct(sorted, p) { if (!sorted.length) return null; const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo) }

/** data: { today, items (voci checklist), bom, recipes, yields, sales [{date,kind,name,qty}], openDates }. Usa solo i giorni PRIMA di today. */
export function beReady(data, cfg = BE_READY) {
  const open = [...new Set(data.openDates || [])].filter(x => x < data.today && dow(x) === dow(data.today)).sort().slice(-cfg.samples)
  const out = []
  for (const it of data.items) {
    const dishes = dishesFor(it.target, data.bom || [], data.recipes || [], data.yields || [])
      .map(d => (it.as_modifier || []).includes(d.recipe_id) ? Object.assign({}, d, { addon: true }) : d)
      .map(d => { const c = (it.chef_per_portion || {})[d.recipe_id]; return c && d.per_portion == null ? Object.assign({}, d, { per_portion: c.qty }) : d })
    const rows = perDay(dishes, data.sales || [])
    const soldMissing = rows.filter(r => r.d.per_portion == null && Object.keys(r.per).length)
    const series = open.map(dt => ({ date: dt, amount: rows.reduce((a, r) => a + (r.d.per_portion != null ? (r.per[dt] || 0) * r.d.per_portion : 0), 0), portions: rows.reduce((a, r) => a + (r.per[dt] || 0), 0) }))
    const amts = series.map(s => s.amount), sorted = [...amts].sort((a, b) => a - b)
    const need = soldMissing.length || !amts.length ? null : Math.max(...amts)
    const tightOn = cfg.tight.keys.includes(it.key), tightNeed = need == null ? null : pct(sorted, 0.9)
    const round = n => n == null ? null : n > 0 ? r1(Math.max(1, Math.ceil(n / it.step - 1e-9)) * it.step) : 0
    out.push({ key: it.key, what: it.what, unit: it.unit, day: data.today, samples: series.length, series: series.map(s => ({ date: s.date, amount: r1(s.amount), portions: s.portions })),
      need: need == null ? null : r1(need), qty: round(need),
      tight: tightOn ? { rule: cfg.tight.rule, approved: !!cfg.tight.approved, need: tightNeed == null ? null : r1(tightNeed), qty: round(tightNeed) } : null,
      per_recipe: rows.filter(r => r.d.per_portion != null).map(r => ({ title: r.d.title, max_portions: Math.max(0, ...open.map(dt => r.per[dt] || 0)) })),
      not_counted: soldMissing.map(r => r.d.title) })
  }
  return { method: `max of the last ${cfg.samples} same weekdays, POS only`, day: data.today, items: out }
}

/** Passo 3: il numero che la checklist usa al posto del suo calcolo. Per ogni voce: P90 se la variante stretta e approvata per quella voce,
 *  altrimenti massimo pieno. dayOf(item) = il giorno per cui la checklist chiede (stesso giorno di servizio). Funzione pura, sola lettura. */
export function demandMap(data, dayOf, cfg = BE_READY) {
  const out = {}
  for (const it of data.items) {
    const day = dayOf(it), r = beReady(Object.assign({}, data, { today: day, items: [it] }), cfg).items[0]
    const tight = r.tight && r.tight.approved && r.tight.need != null
    out[it.key] = { need: tight ? r.tight.need : r.need, variant: tight ? 'p90' : 'max8', day, series: r.series }
  }
  return out
}

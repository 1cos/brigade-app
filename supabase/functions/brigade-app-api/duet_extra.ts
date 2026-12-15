// B-133b — Strumenti di SOLA LETTURA aggiunti per Claude Duet: turni, banchetti (elenco, dettaglio, novità), prezzi da fatture, vendite per piatto.
// Nessuna scrittura. Niente contatti dei clienti, niente importi dei contratti (per gli importi c'è tripleseat_importi), niente pagamenti.
// deno-lint-ignore-file no-explicit-any
import { SHARED } from '../_shared/kitchen_config.js'
import * as PN from '../_shared/pos_names.js'
const must = <T>(r: { data: T | null; error: unknown }) => { if (r.error) throw r.error; return r.data as T }
export class DuetError extends Error { constructor(public status: number, public code: string) { super(code) } }
const bad = (c: string) => new DuetError(400, c)
const D = (x: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : null)
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const todayChicago = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
const days = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00Z').getTime() - new Date(a + 'T12:00:00Z').getTime()) / 86400000)

/** Chi lavora: da 7shifts (letto ogni 15 minuti in turni_oggi). Giorno singolo `date` oppure intervallo `from`–`to` (max 31 giorni). Default oggi. */
export async function turni(b: any, svc: any) {
  const t = todayChicago()
  const from = D(b?.date) || D(b?.from) || t, to = D(b?.date) || D(b?.to) || from
  if (days(from, to) < 0 || days(from, to) > 30) throw bad('intervallo_max_31_giorni')
  const gi = must(await svc.from('turni_giorni').select('giorno,pubblicati,bozze,letto_il').gte('giorno', from).lte('giorno', to).order('giorno')) as any[]
  const rows = must(await svc.from('turni_oggi').select('giorno,inizio,fine,ruolo,reparto,nome,stato,letto_il').gte('giorno', from).lte('giorno', to).neq('stato', 'cancellato').order('inizio').limit(2000)) as any[]
  const horizonRows = must(await svc.from('turni_giorni').select('giorno').gt('pubblicati', 0).order('giorno', { ascending: false }).limit(1)) as any[]
  const horizon = horizonRows[0]?.giorno || null
  const out = []
  for (let i = 0; i <= days(from, to); i++) {
    const d = addDays(from, i), g = gi.find(x => x.giorno === d), r = rows.filter(x => x.giorno === d)
    const published = g ? g.pubblicati > 0 : r.length > 0
    out.push({ data: d, stato: published ? 'pubblicato' : (g && g.bozze > 0) || !horizon || d > horizon ? 'non_ancora_pubblicato' : 'nessun_turno',
      turni: r.map(x => ({ nome: x.nome || null, ruolo: x.ruolo || '', reparto: x.reparto || null, inizio: x.inizio, fine: x.fine, aperto: x.stato === 'aperto', modificato: x.stato === 'modificato' })) })
  }
  const letto = [...gi.map(g => g.letto_il), ...rows.map(r => r.letto_il)].filter(Boolean).sort().pop() || null
  return { ok: true, fonte: '7shifts (letto da Brigade)', letto_il: letto, ultimo_giorno_pubblicato: horizon, giorni: out,
    nota: 'Un giorno «non_ancora_pubblicato» NON significa che nessuno lavora: i turni non sono ancora usciti su 7shifts. Gli orari sono in UTC (Chicago = UTC-6 in inverno).' }
}

const clip = (v: unknown, n: number) => (v == null ? null : String(v).slice(0, n))

async function menuOf(tsIds: number[], svc: any) {
  if (!tsIds.length) return {}
  const vers = must(await svc.from('event_document_versions').select('ts_event_id,ts_document_id,version_no,received_at,lines').in('ts_event_id', tsIds).eq('is_test', false).order('version_no', { ascending: false }).limit(2000)) as any[]
  const latest: Record<string, any> = {}
  vers.forEach(v => { if (!latest[v.ts_document_id]) latest[v.ts_document_id] = v })
  const byEv: Record<string, any> = {}
  Object.values(latest).forEach((v: any) => {
    const lines = (Array.isArray(v.lines) ? v.lines : []).filter((l: any) => l.kitchen !== false).sort((a: any, b: any) => (Number(a.position) || 0) - (Number(b.position) || 0))
      .map((l: any) => ({ sezione: l.section || '', nome: l.name || '', dettagli: clip(l.details, 600) || '', quantita: l.quantity ?? null }))
    const e = (byEv[v.ts_event_id] ||= { righe: [], versione: 0, ricevuto_il: null })
    e.righe.push(...lines); e.versione = Math.max(e.versione, v.version_no); e.ricevuto_il = [e.ricevuto_il, v.received_at].filter(Boolean).sort().pop()
  })
  return byEv
}

/** Elenco banchetti per intervallo di date (da `from` a `to`, max 62 giorni; default da oggi a +14). Filtro facoltativo `q` sul nome. Solo ciò che serve alla cucina: niente contatti, niente importi. */
export async function eventi(b: any, svc: any) {
  const t = todayChicago()
  const from = D(b?.from) || D(b?.date) || t, to = D(b?.to) || D(b?.date) || addDays(from, 14)
  if (days(from, to) < 0 || days(from, to) > 61) throw bad('intervallo_max_62_giorni')
  let q = svc.from('events').select('id,name,event_date,event_time,guest_count,status,menu_type,service_style,location,room_name,tripleseat_id,notes,updated_at').gte('event_date', from).lte('event_date', to)
  if (b?.q) q = q.ilike('name', `%${String(b.q).replace(/[%,]/g, ' ').slice(0, 60)}%`)
  const ev = must(await q.order('event_date').order('event_time').limit(200)) as any[]
  const menus = await menuOf([...new Set(ev.map(e => Number(e.tripleseat_id)).filter(Boolean))], svc)
  return { ok: true, da: from, a: to, eventi: ev.map(e => ({ id: e.id, tripleseat_id: e.tripleseat_id, nome: e.name, data: e.event_date, ora: e.event_time, ospiti: e.guest_count, stato: e.status,
    tipo_menu: e.menu_type, servizio: e.service_style, luogo: e.room_name || e.location, note: clip(e.notes, 800), aggiornato_il: e.updated_at,
    menu_tripleseat: e.tripleseat_id && menus[e.tripleseat_id] ? { versione: menus[e.tripleseat_id].versione, ricevuto_il: menus[e.tripleseat_id].ricevuto_il, righe: menus[e.tripleseat_id].righe.length } : null })),
    nota: 'Elenco breve: per menu e portate complete di un evento usa lo strumento «evento».' }
}

/** Dettaglio completo di un banchetto: `id` (Brigade) oppure `tripleseat_id`. Menu per portata (sezione), ospiti, note cucina, istruzioni speciali, piatti collegati alle ricette di Brigade. Niente contatti né importi. */
export async function evento(b: any, svc: any) {
  const id = String(b?.id || ''), ts = b?.tripleseat_id ? String(b.tripleseat_id) : ''
  if (!id && !ts) throw bad('serve_id_o_tripleseat_id')
  let q = svc.from('events').select('id,name,event_date,event_time,guest_count,status,menu_type,service_style,location,room_name,tripleseat_id,notes,updated_at,last_synced_at,event_recipes')
  q = id ? q.eq('id', id) : q.eq('tripleseat_id', ts)
  const e = (must(await q.limit(1)) as any[])[0]
  if (!e) throw new DuetError(404, 'non_trovato')
  const tid = Number(e.tripleseat_id) || null
  const menus = tid ? await menuOf([tid], svc) : {}
  const kn = tid ? (must(await svc.from('tripleseat_kitchen_notes').select('special_instructions,kitchen_notes,setup,letto_il,cambiato_il').eq('ts_event_id', tid).order('letto_il', { ascending: false }).limit(1)) as any[])[0] : null
  const sh = tid ? (must(await svc.from('tripleseat_shadow_events').select('fetched_at,payload').eq('ts_event_id', tid).order('fetched_at', { ascending: false }).limit(1)) as any[])[0] : null
  const p = sh?.payload || {}
  const rec = (Array.isArray(e.event_recipes) ? e.event_recipes : []).map((r: any) => ({ recipe_id: r.recipe_id || null, nome: r.name || r.title || null, quantita: r.quantity ?? r.qty ?? null }))
  const porte: Record<string, any[]> = {}
  ;(menus[tid as number]?.righe || []).forEach((r: any) => { (porte[r.sezione || '(senza sezione)'] ||= []).push({ nome: r.nome, dettagli: r.dettagli, quantita: r.quantita }) })
  return { ok: true, evento: { id: e.id, tripleseat_id: tid, nome: e.name, data: e.event_date, ora: e.event_time, ospiti: e.guest_count, ospiti_garantiti: p.guaranteed_guest_count ?? null, stato: e.status,
      tipo_menu: e.menu_type, servizio: e.service_style, luogo: e.room_name || e.location, descrizione: clip(p.description, 1500), note: clip(e.notes, 2000), aggiornato_il: e.updated_at, letto_da_tripleseat_il: e.last_synced_at },
    menu_per_portata: porte, menu_versione: menus[tid as number]?.versione ?? null, menu_ricevuto_il: menus[tid as number]?.ricevuto_il ?? null,
    note_cucina: kn ? { istruzioni_speciali: clip(kn.special_instructions, 3000), note_cucina: clip(kn.kitchen_notes, 3000), allestimento: clip(kn.setup, 2000), cambiato_il: kn.cambiato_il } : null,
    piatti_collegati_a_ricette_brigade: rec,
    nota: 'Dati letti da Tripleseat e copiati in Brigade (sola lettura). Per importi: strumento tripleseat_importi. Contatti del cliente non esposti.' }
}

/** Novità sui banchetti da `since` (data-ora ISO, es. quella ricevuta nella risposta precedente come «adesso»): nuovi, modificati, menu cambiato, cancellati. Duet deve chiamarlo a intervalli: il connettore non può avvisare da solo. */
export async function eventiNovita(b: any, svc: any) {
  const since = new Date(String(b?.since || ''))
  if (isNaN(since.getTime())) throw bad('since_non_valido')
  const s = since.toISOString(), adesso = new Date().toISOString()
  const cols = 'id,name,event_date,guest_count,status,tripleseat_id,created_at,updated_at'
  const ch = must(await svc.from('events').select(cols).gt('updated_at', s).gte('event_date', addDays(todayChicago(), -1)).order('updated_at', { ascending: false }).limit(100)) as any[]
  const nuovi = ch.filter(e => new Date(e.created_at) > since), canc = ch.filter(e => /cancel/i.test(e.status || '') && new Date(e.created_at) <= since)
  const mod = ch.filter(e => !nuovi.includes(e) && !canc.includes(e))
  const dv = must(await svc.from('event_document_versions').select('ts_event_id,version_no,received_at').gt('received_at', s).gt('version_no', 1).eq('is_test', false).order('received_at', { ascending: false }).limit(100)) as any[]
  const menuCambiato = [...new Set(dv.map(v => v.ts_event_id))]
  const f = (e: any) => ({ id: e.id, tripleseat_id: e.tripleseat_id, nome: e.name, data: e.event_date, ospiti: e.guest_count, stato: e.status, aggiornato_il: e.updated_at })
  const run = (must(await svc.from('events_sync_runs').select('finished_at,outcome,health').order('started_at', { ascending: false }).limit(1)) as any[])[0] || null
  return { ok: true, adesso, since: s, nuovi: nuovi.map(f), modificati: mod.map(f), cancellati: canc.map(f), menu_cambiato_tripleseat_ids: menuCambiato,
    ultimo_controllo_tripleseat: run, nota: 'Salva «adesso» e usalo come since alla prossima chiamata. Il controllo con Tripleseat è periodico: una modifica compare dopo il prossimo giro.' }
}

/** Prezzi pagati nelle fatture: righe per ingrediente (`ingredient_id`), per testo (`q`, nella descrizione) e/o per date. Niente totali di fattura, pagamenti o dati bancari. */
export async function prezziFatture(b: any, svc: any) {
  const from = D(b?.from), to = D(b?.to), iid = b?.ingredient_id ? String(b.ingredient_id) : '', qq = b?.q ? String(b.q).replace(/[%,]/g, ' ').trim().slice(0, 60) : ''
  if (!iid && !qq && !(from && to)) throw bad('serve_ingredient_id_oppure_q_oppure_from_e_to')
  const lim = Math.min(Math.max(Number(b?.limit) || 50, 1), 200)
  let q = svc.from('invoice_lines').select('invoice_date,vendor,vendor_sku,raw_description,ingredient_id,qty,purchase_unit,pack_description,unit_price,cost_per_100g,price_anomaly,anomaly_note')
  if (iid) q = q.eq('ingredient_id', iid); if (qq) q = q.ilike('raw_description', `%${qq}%`); if (from) q = q.gte('invoice_date', from); if (to) q = q.lte('invoice_date', to)
  const rows = must(await q.order('invoice_date', { ascending: false }).limit(lim)) as any[]
  return { ok: true, righe: rows.map(r => ({ data: r.invoice_date, fornitore: r.vendor, codice: r.vendor_sku, descrizione: r.raw_description, ingredient_id: r.ingredient_id, quantita: r.qty, unita_acquisto: r.purchase_unit,
    confezione: r.pack_description, prezzo_unitario: r.unit_price, costo_per_100g: r.cost_per_100g, prezzo_anomalo: !!r.price_anomaly, nota: r.anomaly_note })), max: lim,
    nota: 'Prezzo attuale di un ingrediente: strumento «ingredient». Costo di ricette: «recipe_cost».' }
}

/** Vendite per piatto (TouchBistro, giornaliere) tra `from` e `to` (default ultimi 7 giorni, max 92). Filtri facoltativi: `item` (testo nel nome), `group` (gruppo di menu). Aggregato per piatto. */
export async function venditePiatti(b: any, svc: any) {
  const last = (must(await svc.from('pos_sales_by_item').select('sale_date').eq('is_historical', false).order('sale_date', { ascending: false }).limit(1)) as any[])[0]?.sale_date || null
  const to = D(b?.to) || last || todayChicago(), from = D(b?.from) || addDays(to, -6)
  if (days(from, to) < 0 || days(from, to) > 91) throw bad('intervallo_max_92_giorni')
  let q = svc.from('pos_sales_by_item').select('sale_date,menu_item,menu_group,sales_category,quantity,net_sales,voids,void_quantity').eq('is_historical', false).gte('sale_date', from).lte('sale_date', to)
  if (b?.item) q = q.ilike('menu_item', `%${String(b.item).replace(/[%,]/g, ' ').slice(0, 60)}%`); if (b?.group) q = q.ilike('menu_group', `%${String(b.group).replace(/[%,]/g, ' ').slice(0, 60)}%`)
  const rows = must(await q.limit(10000)) as any[]
  const agg: Record<string, any> = {}
  rows.forEach(r => { const a = (agg[r.menu_item] ||= { piatto: r.menu_item, gruppo: r.menu_group, categoria: r.sales_category, quantita: 0, vendite_nette: 0, giorni: new Set() }); a.quantita += Number(r.quantity) || 0; a.vendite_nette += Number(r.net_sales) || 0; a.giorni.add(r.sale_date) })
  const piatti = Object.values(agg).map((a: any) => ({ ...a, quantita: Math.round(a.quantita * 100) / 100, vendite_nette: Math.round(a.vendite_nette * 100) / 100, giorni: a.giorni.size })).sort((x: any, y: any) => y.quantita - x.quantita).slice(0, 300)
  return { ok: true, da: from, a: to, ultimo_giorno_disponibile: last, righe_lette: rows.length, piatti, nota: rows.length >= 10000 ? 'Limite righe raggiunto: restringi le date.' : 'Vendite nette in dollari; quantità in pezzi venduti.' }
}

/** B-132 (01/12, Max: «inseriamo questi 3»): scarichi di magazzino calcolati dal POS, SOLA LETTURA. Filtri: from, to (max 31 giorni, default ultimi 7 giorni chiusi), item (nome piatto POS), source, target (nome del prep/ingrediente scaricato). Niente metadata interni. */
export async function scarichi(b: any, svc: any) {
  const last = (must(await svc.from('stock_deductions').select('business_date').order('business_date', { ascending: false }).limit(1)) as any[])[0]?.business_date || null
  const to = D(b?.to) || D(b?.date) || last || todayChicago(), from = D(b?.date) || D(b?.from) || addDays(to, -6)
  if (days(from, to) < 0 || days(from, to) > 30) throw bad('intervallo_max_31_giorni')
  const clean = (x: unknown) => String(x).replace(/[%,()]/g, ' ').slice(0, 60)
  let q = svc.from('stock_deductions').select('business_date,item_type,pos_item_name,source,quantity,unit,portions_sold,calculation_path,confidence,warning,target_name,prep_task_id').gte('business_date', from).lte('business_date', to)
  if (b?.item) q = q.ilike('pos_item_name', `%${clean(b.item)}%`)
  if (b?.source) q = q.eq('source', clean(b.source).trim())
  if (b?.target) q = q.ilike('target_name', `%${clean(b.target)}%`)
  const rows: any[] = []
  for (let o = 0; o < 5000; o += 1000) {   // il database restituisce al massimo 1000 righe per volta
    const part = must(await q.order('business_date').order('pos_item_name').order('target_name').range(o, o + 999)) as any[]
    rows.push(...part); if (part.length < 1000) break
  }
  return { ok: true, da: from, a: to, ultimo_giorno_con_scarichi: last, righe: rows.length, scarichi: rows, nota: rows.length >= 5000 ? 'Limite righe raggiunto: restringi date o filtri.' : 'Quantità nell\'unità indicata; source = da dove nasce lo scarico (direct_recipe, bom_chain, pos_modifier).' }
}

/** B-132 (01/12, richiesta di Muse «voglio che tu lo faccia»): collegare una riga fattura NON collegata a un articolo di catalogo ESISTENTE. Cambia solo ingredient_id e match_status; mai importi, quantità, prezzi, articoli. Registrato in muse_fattura_link_log (chi, quando, prima/dopo); annullabile con fattura_scollega (solo collegamenti fatti da qui). Massimo 100 collegamenti ogni 24 ore. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function fatturaCollega(b: any, svc: any, who: string) {
  const line = String(b?.line || '').trim().toLowerCase(), ing = String(b?.ingredient || '').trim().toLowerCase()
  if (!UUID.test(line) || !UUID.test(ing)) throw bad('line_o_ingredient_non_valido')
  const since = new Date(Date.now() - 86400000).toISOString()
  const { count } = await svc.from('muse_fattura_link_log').select('id', { count: 'exact', head: true }).eq('action', 'collega').gte('created_at', since)
  if ((count ?? 0) >= 100) throw new DuetError(429, 'limite_100_collegamenti_al_giorno')
  const l = (must(await svc.from('invoice_lines').select('id,match_status,ingredient_id,vendor,raw_description,line_total').eq('id', line).maybeSingle()) as any)
  if (!l) throw new DuetError(404, 'riga_non_trovata')
  if (l.match_status !== 'unmatched' || l.ingredient_id) throw new DuetError(409, 'riga_gia_collegata')
  const a = (must(await svc.from('ingredients').select('id,name').eq('id', ing).maybeSingle()) as any)
  if (!a) throw new DuetError(404, 'articolo_non_trovato')
  const up = must(await svc.from('invoice_lines').update({ ingredient_id: ing, match_status: 'matched' }).eq('id', line).eq('match_status', 'unmatched').is('ingredient_id', null).select('id')) as any[]
  if (!up.length) throw new DuetError(409, 'riga_gia_collegata')
  must(await svc.from('muse_fattura_link_log').insert({ line_id: line, action: 'collega', ingredient_before: null, ingredient_after: ing, signed_by: who }))
  return { ok: true, line, ingredient: ing, articolo: a.name, riga: l.raw_description, fornitore: l.vendor, stato: 'matched', nota: 'Solo il collegamento: importi, quantita e prezzi non toccati. Per annullare: fattura_scollega.' }
}
export async function fatturaScollega(b: any, svc: any, who: string) {
  const line = String(b?.line || '').trim().toLowerCase()
  if (!UUID.test(line)) throw bad('line_non_valido')
  const last = ((must(await svc.from('muse_fattura_link_log').select('id,action,ingredient_after').eq('line_id', line).order('id', { ascending: false }).limit(1)) as any[]))[0]
  if (!last || last.action !== 'collega') throw new DuetError(409, 'nessun_collegamento_da_annullare')
  const l = (must(await svc.from('invoice_lines').select('id,match_status,ingredient_id').eq('id', line).maybeSingle()) as any)
  if (!l || l.ingredient_id !== last.ingredient_after) throw new DuetError(409, 'riga_cambiata_dopo_il_collegamento')
  const up = must(await svc.from('invoice_lines').update({ ingredient_id: null, match_status: 'unmatched' }).eq('id', line).eq('ingredient_id', last.ingredient_after).select('id')) as any[]
  if (!up.length) throw new DuetError(409, 'riga_cambiata_dopo_il_collegamento')
  must(await svc.from('muse_fattura_link_log').insert({ line_id: line, action: 'scollega', ingredient_before: last.ingredient_after, ingredient_after: null, signed_by: who }))
  return { ok: true, line, stato: 'unmatched' }
}

/* ---------- B-132 (01/12, Max: «ok per gli alias al POS»): alias delle scritte a mano sulle regole modificatore ATTIVE ----------
   Un alias = una scritta a mano GIÀ comparsa nei dati POS (nome esatto) che da ora vale come una regola esistente. Mai regole nuove, mai quantità cambiate.
   Regole permanenti di Max (29/11): il balsamico scritto a mano non si aggancia mai; «on the side / on side / OTS» mai; «Half» solo sulle regole (Half) e viceversa.
   Registro muse_pos_alias_log (regola, azione, alias, firma, data); annullo = pos_alias_rimuovi (solo alias aggiunti da qui). Massimo 50 aggiunte ogni 24 ore. */
const norm1 = (s: unknown) => String(s ?? '').trim()
// D7 (B-192 passo 4): le scritte vietate e le regole Half vivono in ../_shared/pos_names.js (UNA sola copia). Interruttore SHARED.pos_names=false = codice di prima.
const VIETATI: [RegExp, string][] = [[/balsamic/i, 'balsamico_mai_in_automatico'], [/\bon\s+(the\s+)?side\b|\bots\b/i, 'on_the_side_mai_in_automatico']]
function aliasBlockLegacy(rule: string, alias: string): string | null {
  for (const [re, why] of VIETATI) if (re.test(alias)) return why
  const aHalf = /\bhalf\b|\b1\/2\b/i.test(alias), rHalf = /\(half\)/i.test(rule)
  if (aHalf && !rHalf) return 'half_va_solo_sulle_regole_half'
  if (!aHalf && rHalf) return 'regola_half_vuole_alias_half'
  return null
}
export function aliasBlock(rule: string, alias: string): string | null { return SHARED.pos_names ? (PN.aliasBlock(rule, alias) as string | null) : aliasBlockLegacy(rule, alias) }
export async function posRegole(_b: any, svc: any) {
  const r = must(await svc.from('pos_modifier_depletion_rules').select('id,modifier_canonical,modifier_aliases,usage_mode,qty_per_modifier,unit,parent_items_only,active').eq('active', true).order('modifier_canonical')) as any[]
  return { ok: true, regole: r.map(x => ({ id: x.id, nome: x.modifier_canonical, quantita: x.qty_per_modifier, unita: x.unit, solo_per_piatti: x.parent_items_only || null, alias: x.modifier_aliases || [] })), nota: 'Solo regole attive. Per aggiungere una scritta: pos_alias_aggiungi {rule, alias}.' }
}
export async function posScritte(b: any, svc: any) {
  const nd = Math.min(120, Math.max(1, Math.floor(Number(b?.days)) || 30)), from = addDays(todayChicago(), -nd)
  const rules = must(await svc.from('pos_modifier_depletion_rules').select('modifier_canonical,modifier_aliases').eq('active', true)) as any[]
  const known = new Set<string>(); rules.forEach(x => { known.add(norm1(x.modifier_canonical)); (x.modifier_aliases || []).forEach((a: string) => known.add(norm1(a))) })
  const agg: Record<string, { usi: number; giorni: Set<string> }> = {}
  for (let o = 0; o < 30000; o += 1000) {
    const part = must(await svc.from('pos_modifiers').select('sale_date,modifier,quantity_sold').eq('is_historical', false).gte('sale_date', from).order('sale_date').order('id').range(o, o + 999)) as any[]
    part.forEach(r => { const n = norm1(r.modifier); if (!n || known.has(n)) return; const a = (agg[n] ||= { usi: 0, giorni: new Set() }); a.usi += Number(r.quantity_sold) || 0; a.giorni.add(r.sale_date) })
    if (part.length < 1000) break
  }
  const min = Math.max(1, Math.floor(Number(b?.min_usi)) || 1)
  const lista = Object.entries(agg).map(([nome, a]) => ({ nome, usi: a.usi, giorni: a.giorni.size, vietato: aliasBlock('', nome) && /balsamic|side|ots/i.test(nome) ? aliasBlock('', nome) : null })).filter(x => x.usi >= min).sort((x, y) => y.usi - x.usi).slice(0, 200)
  return { ok: true, da: from, scritte_non_coperte: lista, nota: 'Nomi POS esatti non coperti da nessuna regola attiva. «vietato» = regola permanente di Max (non agganciare).' }
}
export async function posAliasAggiungi(b: any, svc: any, who: string) {
  const rule = String(b?.rule || '').trim().toLowerCase(), alias = norm1(b?.alias)
  if (!UUID.test(rule) || !alias || alias.length > 80) throw bad('rule_o_alias_non_valido')
  const { count } = await svc.from('muse_pos_alias_log').select('id', { count: 'exact', head: true }).eq('action', 'aggiungi').gte('created_at', new Date(Date.now() - 86400000).toISOString())
  if ((count ?? 0) >= 50) throw new DuetError(429, 'limite_50_alias_al_giorno')
  const rules = must(await svc.from('pos_modifier_depletion_rules').select('id,modifier_canonical,modifier_aliases,active,updated_at')) as any[]
  const r = rules.find(x => x.id === rule)
  if (!r) throw new DuetError(404, 'regola_non_trovata')
  if (!r.active) throw new DuetError(409, 'regola_non_attiva')
  const blk = aliasBlock(r.modifier_canonical, alias); if (blk) throw new DuetError(422, blk)
  for (const x of rules) if (norm1(x.modifier_canonical) === alias || (x.modifier_aliases || []).some((a: string) => norm1(a) === alias)) throw new DuetError(409, 'gia_in_una_regola')
  const seen = must(await svc.from('pos_modifiers').select('id').eq('modifier', alias).limit(1)) as any[]
  if (!seen.length) throw new DuetError(422, 'scritta_mai_comparsa_nei_dati')
  const next = [...(r.modifier_aliases || []), alias]
  const up = must(await svc.from('pos_modifier_depletion_rules').update({ modifier_aliases: next }).eq('id', rule).eq('active', true).eq('updated_at', r.updated_at).select('id')) as any[]
  if (!up.length) throw new DuetError(409, 'regola_cambiata_riprova')
  must(await svc.from('muse_pos_alias_log').insert({ rule_id: rule, action: 'aggiungi', alias, signed_by: who }))
  return { ok: true, regola: r.modifier_canonical, alias, alias_totali: next.length, nota: 'Vale dai prossimi giri notturni. Per annullare: pos_alias_rimuovi.' }
}
export async function posAliasRimuovi(b: any, svc: any, who: string) {
  const rule = String(b?.rule || '').trim().toLowerCase(), alias = norm1(b?.alias)
  if (!UUID.test(rule) || !alias) throw bad('rule_o_alias_non_valido')
  const last = (must(await svc.from('muse_pos_alias_log').select('action').eq('rule_id', rule).eq('alias', alias).order('id', { ascending: false }).limit(1)) as any[])[0]
  if (!last || last.action !== 'aggiungi') throw new DuetError(409, 'nessun_alias_da_annullare')
  const r = (must(await svc.from('pos_modifier_depletion_rules').select('id,modifier_aliases,updated_at').eq('id', rule).maybeSingle()) as any)
  if (!r || !(r.modifier_aliases || []).includes(alias)) throw new DuetError(409, 'alias_non_presente')
  const next = (r.modifier_aliases as string[]).filter(a => a !== alias)
  const up = must(await svc.from('pos_modifier_depletion_rules').update({ modifier_aliases: next }).eq('id', rule).eq('updated_at', r.updated_at).select('id')) as any[]
  if (!up.length) throw new DuetError(409, 'regola_cambiata_riprova')
  must(await svc.from('muse_pos_alias_log').insert({ rule_id: rule, action: 'rimuovi', alias, signed_by: who }))
  return { ok: true, alias, alias_totali: next.length }
}

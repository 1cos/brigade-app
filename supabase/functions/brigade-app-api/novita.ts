// NOVITÀ DA TRIPLESEAT (Max 16/12/2026, compiti 071-072). Le schede le crea il database ogni 2 ore (novita_scan, tabella tripleseat_novita).
// Qui: elenco (una scheda per evento) e decisione di Max. «Sì» scrive SOLO ciò che Max ha accettato (le persone nel conto salvato, nuova versione, mai sovrascritta);
// «No» chiude senza cambiare niente; «Dopo» lascia la scheda in fondo all'elenco. Niente cambia mai da solo. Solo Chef.
type U = { id: number; name: string; role: string }
export class NovitaError extends Error { constructor(public status: number, public code: string) { super(code) } }
const chef = (u: U) => { if (u.role !== 'chef') throw new NovitaError(403, 'forbidden') }
const rpc = async (svc: any, fn: string, args?: any) => { const r = await svc.rpc(fn, args); if (r.error) throw new Error(`${fn}: ${r.error.message}`); return r.data }
const must = <T>(r: { data: T | null; error: any }) => { if (r.error) throw new Error(r.error.message); return r.data as T }
const NMAX = 220

/** chiave dell'evento nel Food Cost: la chiave curata a mano se c'è, altrimenti l'id dell'evento */
async function eventKey(svc: any, eventId: string): Promise<{ key: string; curated: boolean }> {
  const c = must(await svc.from('catering_cost_events').select('key').eq('brigade_event_id', eventId).maybeSingle()) as any
  return c ? { key: c.key, curated: true } : { key: eventId, curated: false }
}
/** stessa firma della pagina: documenti più recenti, «idDocvVersione» ordinati */
async function menuHash(svc: any, tsEventId: string): Promise<string | null> {
  const rows = must(await svc.from('event_document_versions').select('ts_document_id,version_no,is_test').eq('ts_event_id', Number(tsEventId))) as any[]
  const last: Record<string, number> = {}
  for (const r of rows) if (!r.is_test && (last[r.ts_document_id] == null || r.version_no > last[r.ts_document_id])) last[r.ts_document_id] = r.version_no
  const h = Object.entries(last).map(([d, v]) => `${d}v${v}`).sort().join(',')
  return h || null
}
const fmtTime = (t: any) => (t ? String(t).slice(0, 5) : '')

export async function lista(u: U, svc: any) {
  chef(u)
  const rows = must(await svc.from('tripleseat_novita').select('*').in('stato', ['nuova', 'dopo']).gte('event_date', new Date(Date.now() - 86400000).toISOString().slice(0, 10)).order('received_at', { ascending: false })) as any[]
  const latest: any[] = rows.length ? await rpc(svc, 'cp_latest_states') : []
  const stateBy = new Map<string, any>(latest.map((r: any) => [r.event_key, r]))
  rows.sort((a, b2) => (a.received_at < b2.received_at ? 1 : a.received_at > b2.received_at ? -1 : b2.id - a.id))   // dalla più recente
  const groups = new Map<string, any[]>()
  for (const r of rows) { const k = r.event_id || ('x' + r.id); (groups.get(k) || groups.set(k, []).get(k)!).push(r) }
  const items: any[] = []
  for (const [, cards] of groups) {
    const head = cards[0]                                        // la più recente
    const { key, curated } = head.event_id ? await eventKey(svc, head.event_id) : { key: '', curated: false }
    const st = stateBy.get(key) || null
    const prop = cards.find((c) => c.proposta && c.proposta.guests != null)?.proposta || null
    const sg = st && st.state ? Number(st.state.guests) : null
    const ospiti = cards.find((c) => c.kind === 'ospiti')?.summary?.ospiti || null
    let etichetta = 'Già allineato', tone = 'ok', testo = '', domanda = '', bottoni: any[] = [{ d: 'si', t: 'Ho visto' }]
    const cosa: string[] = []
    if (prop) cosa.push(`persone ${ospiti ? ospiti.da + ' → ' + ospiti.a : 'nel menu: ' + prop.guests}`)
    if (prop && st && sg !== prop.guests) {
      etichetta = 'Da decidere'; tone = 'warn'
      testo = `Il menu nuovo è già in Brigade. Il conto salvato (versione ${st.ver}) ha ${sg} ospiti; Tripleseat ora dice ${prop.guests}.`
      domanda = `Metto ${prop.guests} persone nel conto di ${head.event_name}? (I piatti e le quantità già scritte non cambiano.)`
      bottoni = [{ d: 'si', t: 'Sì, aggiorna Brigade' }, { d: 'no', t: 'No, lascia così' }, { d: 'dopo', t: 'Decido dopo' }]
    } else if (curated) {
      etichetta = 'Da decidere'; tone = 'warn'
      testo = 'Questo evento è curato a mano: i suoi piatti non cambiano da soli quando cambia Tripleseat.'
      domanda = 'Vuoi che qualcuno riguardi i piatti di questo evento?'
      bottoni = [{ d: 'si', t: 'Sì, segna da riguardare' }, { d: 'no', t: 'No, lascia così' }, { d: 'dopo', t: 'Decido dopo' }]
    } else if (st) {
      testo = `Brigade ha già questo menu: la pagina Food Cost lo legge da sola. Il conto salvato (versione ${st.ver}) non cambia.`; domanda = 'Niente da aggiornare.'
    } else {
      testo = 'Brigade ha già questo menu: la pagina Food Cost lo legge da sola. Per questo evento non c\'è un conto salvato, quindi non c\'è niente da cambiare.'; domanda = 'Niente da aggiornare.'
    }
    items.push({ ids: cards.map((c) => c.id), event_id: head.event_id, name: head.event_name, date: head.event_date, time: fmtTime(head.event_time), stato_scheda: cards.some((c) => c.stato === 'nuova') ? 'nuova' : 'dopo',
      versions: cards.filter((c) => c.kind === 'menu').map((c) => ({ n: c.version_no, at: c.received_at, ...c.summary })), ospiti, etichetta, tone, testo, domanda, bottoni, cosa })
  }
  items.sort((a, b) => (a.stato_scheda === b.stato_scheda ? 0 : a.stato_scheda === 'nuova' ? -1 : 1) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { ok: true, items, count: items.length, checked_at: new Date().toISOString() }
}

export async function decidi(u: U, b: any, svc: any) {
  chef(u)
  const id = Number(b?.id), dec = b?.decisione
  if (!Number.isInteger(id) || id < 1) throw new NovitaError(400, 'bad_id')
  if (dec !== 'si' && dec !== 'no' && dec !== 'dopo') throw new NovitaError(400, 'bad_decision')
  const card = must(await svc.from('tripleseat_novita').select('*').eq('id', id).maybeSingle()) as any
  if (!card) throw new NovitaError(404, 'not_found')
  if (card.stato !== 'nuova' && card.stato !== 'dopo') throw new NovitaError(409, 'already_decided')
  const group = card.event_id ? must(await svc.from('tripleseat_novita').select('*').eq('event_id', card.event_id).in('stato', ['nuova', 'dopo'])) as any[] : [card]
  const ids = group.map((g) => g.id)
  let esito = dec === 'no' ? 'nessun cambiamento' : dec === 'dopo' ? 'rimandata' : 'visto', saved: any = null
  if (dec === 'si' && card.event_id) {
    const prop = group.slice().sort((a, b2) => (a.received_at < b2.received_at ? 1 : -1)).find((g) => g.proposta && g.proposta.guests != null)?.proposta
    const { key, curated } = await eventKey(svc, card.event_id)
    const latest: any[] = await rpc(svc, 'cp_latest_states')
    const st = latest.find((r: any) => r.event_key === key)
    if (prop && st && Number(st.state?.guests) !== Number(prop.guests)) {
      const g = Number(prop.guests); if (!Number.isInteger(g) || g < 0 || g > NMAX) throw new NovitaError(400, 'bad_guests')
      const ev = must(await svc.from('events').select('tripleseat_id').eq('id', card.event_id).maybeSingle()) as any
      const mh = ev?.tripleseat_id ? await menuHash(svc, String(ev.tripleseat_id)) : null
      const next: any = { ...st.state, guests: g }; if (mh) next.mh = mh      // il menu nuovo è «visto»: spegne l'avviso «menu cambiato»
      const r = await rpc(svc, 'cp_save_state', { p_key: key, p_state: next, p_base: st.ver, p_by: 'Duet', p_note: `Novità da Tripleseat: ospiti ${st.state?.guests} → ${g} (sì di Max dalla pagina Novità)`.slice(0, 200) })
      if (!r.ok) throw new NovitaError(409, 'conflict')           // qualcuno ha salvato nel frattempo: la scheda resta
      saved = { key, ver: r.ver }; esito = `ospiti ${st.state?.guests} → ${g} nel conto (versione ${r.ver})`
    } else if (curated) esito = 'segnato da riguardare'
  }
  const upd = { stato: dec, decided_by: u.name, decided_at: new Date().toISOString(), esito }
  const r2 = await svc.from('tripleseat_novita').update(upd).in('id', ids).in('stato', ['nuova', 'dopo'])
  if (r2.error) throw new Error(r2.error.message)
  return { ok: true, decisione: dec, esito, saved, schede: ids.length }
}

export async function novita(u: U, b: any, svc: any) {
  switch (b?.op) {
    case 'novita_lista': return await lista(u, svc)
    case 'novita_decidi': return await decidi(u, b, svc)
  }
  throw new NovitaError(400, 'bad_op')
}

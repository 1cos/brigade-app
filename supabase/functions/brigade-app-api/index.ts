// brigade-app-api — the ONLY door of the new Brigade app (reserved: Max + Pablo).
// The app ships no Supabase key. Every call carries the app session token; the server
// resolves identity from app_sessions + app_access and decides what each user may see or write.
// R1: reads are live Brigade data (read-only); writes go ONLY to app_events with mode='test'.
// R1.3 (B-49): Master Recipe Engine lab ops 'mre_*' (mre.ts) — writes ONLY to schema mre, under role mre_app.
// R1.4 (B-25 module 1): 'office' = Decisions, L'Ufficio and invoices (office.ts) — read only, Chef only.
// R1.7 (B-25, Chef 16/10): 'mre_prepare_edit' = Edit on any recipe → isolated lab copy (mre.ts), never the official recipe.
// R1.6 (B-25 module 2): 'completeness' (Chef), 'ingredients' / 'ingredient' (all; prices Chef only) — kitchen.ts, read only.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import * as MRE from './mre.ts'
import * as OFFICE from './office.ts'
import * as KITCHEN from './kitchen.ts'
import * as SERVICE from './service.ts'
import * as P from './planner_core.ts'                     // B-25 Planner 14 giorni (solo regole di visibilità e stato giorno)
import * as CP from './catering_plan.ts'                   // B-25 passo 1: Catering Production/Shopping/Cost, solo lettura, solo Chef
import * as DX from './duet_extra.ts'                       // B-133b: letture per Claude Duet
import * as CC from './catering_cost.ts'
import * as NV from './novita.ts'                              // «Novità da Tripleseat» (16/12/2026, solo Chef)                   // B-99c «Food cost catering» (solo Chef)
import { resumi } from '../_shared/tec_resumo.js'

const BUILD = 'api-r1.18+b91+b99c+b25cat4+qm1+b193+s2guard+nov1+dm1+mc1+wm1+lp2'
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const PEPPER = Deno.env.get('BRIGADE_RATE_PEPPER') ?? ''
const ORIGINS = ['https://1cos.github.io', 'http://localhost:8791', 'http://127.0.0.1:8791']
const TZ = 'America/Chicago'
const UNITS = ['kg', 'g', 'lb', 'oz', 'L', 'ml', 'qt', 'gal', 'each', 'pz', 'portion', 'pan', '1/2 pan', '1/3 pan', '1/4 pan', '1/6 pan', '1/9 pan', 'deli', 'quart', 'pint', 'bag', 'tray', 'batch']

const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

type User = { id: number; name: string; lang: string | null; station: string | null; role: 'chef' | 'staff'; session_id: string; muse?: boolean; duet?: boolean }   // B-63: nel database c'è anche 'assistente' (bloccato sotto)
// B-63: il ruolo «assistente» (T.E.C. per Max) può usare SOLO queste operazioni. Tutto il resto: 403.
const TEC_OPS = new Set(['me', 'tec_leggi', 'tec_prova', 'tec_salva_bozza', 'tec_proposta_nuova', 'sb', 'tec_cucina'])   // B-86: 'sb' = monitor camerieri a voce; B-91: 'tec_cucina' = letture della cucina (sola lettura)

// MUSE (B-132, specifica di Max 23/11): chiave API dedicata, ruolo assistente «Muse». Può SOLO queste operazioni: letture + salvataggio vero (reversibile) di ricette, Food Cost Catering e monitor. Mai cancellare, mai Tripleseat, mai contabilità, mai utenti/PIN. Fuori elenco: 403.
const MUSE_OPS = new Set(['me', 'recipes', 'recipe', 'recipe_tree', 'recipe_cost', 'ingredients', 'ingredient', 'catering', 'catering_plan', 'tec_cucina',
  'mre_list', 'mre_recipe', 'mre_ingredients', 'mre_publications', 'mre_prepare_edit', 'mre_new', 'mre_salva', 'mre_restore_official',
  'cc_load', 'cc_history', 'cc_recipe', 'cc_save', 'sb', 'tripleseat_importi',
  // B-132 (01/12, Max: «non limitiamo troppo Muse»): stesse LETTURE di Duet, sola lettura
  'planner', 'turni', 'eventi', 'evento', 'eventi_novita', 'novita_lista', 'prezzi_fatture', 'vendite_piatti',
  // 01/12 (Max «inseriamo questi 3»): scarichi POS, be_ready, turni fino a 30 giorni (planner con days)
  'scarichi', 'be_ready',
  // 01/12 (richiesta di Muse, Max «voglio che tu lo faccia»): collegare righe fattura non collegate a un articolo esistente (registro + annullo)
  'fattura_collega', 'fattura_scollega',
  // 01/12 (Max: «deve saper scrivere e pubblicare»): tutto il percorso ricette (bozza, anteprima, pubblica, traduzioni, controlli, abbinamenti acquisti) + letture cucina
  'mre_publish', 'mre_publish_preview', 'mre_save_draft', 'mre_discard', 'mre_check_diffs', 'mre_production', 'mre_suggest', 'mre_decide', 'mre_review',
  'mre_purchase_match', 'mre_match_decide', 'mre_translate', 'knowledge', 'knowledge_gaps', 'completeness', 'smart_checklist', 'cucina_oggi',   // B-192 passo 5 (01/12): aggregata di sola lettura, stessi dati di smart_checklist/be_ready (gia' leggibili da Muse e Duet)
  // 01/12 (Max «ok per gli alias al POS»): regole modificatore, scritte non coperte, alias con registro e annullo
  'pos_regole', 'pos_scritte', 'pos_alias_aggiungi', 'pos_alias_rimuovi'])
// DUET (B-133b): le operazioni di Muse + sola lettura su turni, banchetti, novità, prezzi da fatture, vendite. Muse NON le ha.
// S2: letture e scritture riservate a Chef e agenti (Muse/Duet). Mai a staff/assistente.
const AGENT_ONLY_OPS = new Set(['turni', 'scarichi', 'eventi', 'evento', 'eventi_novita', 'prezzi_fatture', 'vendite_piatti',
  'fattura_collega', 'fattura_scollega', 'pos_regole', 'pos_scritte', 'pos_alias_aggiungi', 'pos_alias_rimuovi', 'tripleseat_importi'])
const DUET_OPS = new Set([...MUSE_OPS])   // dal 01/12 Muse e Duet hanno le stesse operazioni
class HttpError extends Error { constructor(public status: number, public code: string) { super(code) } }
const deny = (code = 'unauthorized') => new HttpError(401, code)
const bad = (code: string) => new HttpError(400, code)
const forbid = () => new HttpError(403, 'forbidden')

function cors(origin: string) {
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey, x-muse-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  }
}

async function sha256hex(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('')
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
// Start of the CDT/CST day in UTC (Chicago is UTC-5 in summer, UTC-6 in winter; 06:00Z covers both safely for "today" filters)
const dayStartUTC = (d: string) => d + 'T05:00:00Z'
const must = <T>(r: { data: T | null; error: unknown }) => { if (r.error) throw r.error; return r.data as T }

/* ---------- identity ---------- */
async function auth(req: Request): Promise<User> {
  const h = req.headers.get('authorization') || ''
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!/^[0-9a-f]{64}$/.test(tok)) throw deny()
  const hash = await sha256hex(tok)
  const now = new Date()
  const s = must(await svc.from('app_sessions').select('id,user_id,expires_at,absolute_expires_at,revoked_at,last_seen_at').eq('token_hash', hash).maybeSingle()) as any
  if (!s || s.revoked_at || new Date(s.expires_at) <= now || new Date(s.absolute_expires_at) <= now) throw deny('session_expired')
  const a = must(await svc.from('app_access').select('app_role').eq('user_id', s.user_id).maybeSingle()) as any
  if (!a) throw deny('not_allowed')
  const u = must(await svc.from('users').select('id,name,lang,default_station,active').eq('id', s.user_id).maybeSingle()) as any
  if (!u || !u.active) throw deny('user_inactive')
  // slide the 30-day window at most once an hour
  if (now.getTime() - new Date(s.last_seen_at).getTime() > 3600_000) {
    const exp = new Date(Math.min(now.getTime() + 30 * 86400_000, new Date(s.absolute_expires_at).getTime()))
    await svc.from('app_sessions').update({ last_seen_at: now.toISOString(), expires_at: exp.toISOString() }).eq('id', s.id)
  }
  return { id: u.id, name: u.name, lang: u.lang, station: u.default_station, role: a.app_role, session_id: s.id }
}

/** MUSE: chiave API nell'intestazione X-Muse-Key. Si confronta l'impronta (sha256) con il segreto MUSE_KEY_HASH, a tempo costante. Chiave sbagliata → 401 senza dire perché; dopo 5 sbagli al giorno dallo stesso indirizzo → 429. */
async function museAuth(req: Request, key: string): Promise<User> {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'no-ip'
  const day = new Date().toISOString().slice(0, 10)
  const netKey = (await sha256hex(`${PEPPER}::muse:${ip}:${day}`)).slice(0, 48)
  const since = new Date(Date.now() - 86400_000).toISOString()
  const prev = await svc.from('brigade_login_attempts').select('id', { count: 'exact', head: true }).eq('bucket_type', 'net').eq('identifier_hash', netKey).eq('success', false).gte('attempted_at', since)
  if ((prev.count || 0) >= 5) throw new HttpError(429, 'too_many')
  const want = (Deno.env.get('MUSE_KEY_HASH') || '').toLowerCase(), got = await sha256hex(key.trim())
  let diff = want.length === got.length ? 0 : 1
  for (let i = 0; i < got.length; i++) diff |= (want.charCodeAt(i) || 0) ^ got.charCodeAt(i)
  if (!want || diff !== 0) {
    await svc.rpc('brigade_check_and_record_attempt', { p_net_key: netKey, p_install_key: null, p_success: false })      // il tentativo sbagliato resta nel registro
    throw deny()
  }
  const id = Number(Deno.env.get('MUSE_USER_ID') || '0')
  if (!Number.isInteger(id) || id <= 0) throw deny()
  return { id, name: 'Muse', lang: 'it', station: null, role: 'assistente' as unknown as 'chef', session_id: 'muse', muse: true }
}

/** DUET (B-133): accesso di Claude Duet tramite connettore. Il lasciapassare (header X-Duet-Token, messo dalla funzione brigade-mcp) si confronta per impronta con la tabella duet_oauth; stessi permessi di Muse (elenco MUSE_OPS), firma «Duet». */
async function duetAuth(token: string): Promise<User> {
  if (!/^[0-9a-f]{64}$/.test(token)) throw deny()
  const r = must(await svc.from('duet_oauth').select('id,expires_at,revoked_at').eq('kind', 'access').eq('hash', await sha256hex(token)).maybeSingle()) as any
  if (!r || r.revoked_at || new Date(r.expires_at) <= new Date()) throw deny()
  return { id: 9002, name: 'Duet', lang: 'it', station: null, role: 'assistente' as unknown as 'chef', session_id: 'duet', muse: true, duet: true }
}

async function login(req: Request, body: any) {
  const pin = body?.pin
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) { await new Promise(r => setTimeout(r, 100)); return { ok: false } }
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'no-ip'
  const day = new Date().toISOString().slice(0, 10)
  const netKey = (await sha256hex(`${PEPPER}::net:${ip}:${day}`)).slice(0, 48)
  const inst = typeof body?.install_id === 'string' && body.install_id.length >= 8 && body.install_id.length <= 128 ? (await sha256hex(`${PEPPER}::install:${body.install_id}:${day}`)).slice(0, 48) : null
  // same attempt limiter as Brigade's login
  const rate = await svc.rpc('brigade_check_and_record_attempt', { p_net_key: netKey, p_install_key: inst, p_success: false })
  // fail-closed (audit 15/12/2026): se il limitatore non risponde, NON si lascia provare il PIN
  if (rate.error || (rate.data as any)?.cooldown === true) return { ok: false, error: 'cooldown' }
  const r = await svc.rpc('app_login', { p_pin: pin, p_user_agent: req.headers.get('user-agent') })
  if (r.error || !(r.data as any)?.ok) return { ok: false }
  EdgeRuntime.waitUntil(svc.rpc('brigade_check_and_record_attempt', { p_net_key: netKey, p_install_key: inst, p_success: true }).then(() => {}, () => {}))
  return { ok: true, token: (r.data as any).token, user: (r.data as any).user }
}

/* ---------- reads ---------- */
async function latestPlan() {
  const t = today()
  const rows = must(await svc.from('prep_suggestions_daily').select('suggestion_date').gte('suggestion_date', addDays(t, -7)).lte('suggestion_date', t).limit(5000)) as any[]
  const n: Record<string, number> = {}
  rows.forEach(r => { n[r.suggestion_date] = (n[r.suggestion_date] || 0) + 1 })
  const date = Object.keys(n).filter(d => n[d] >= 50).sort().pop() || null
  if (!date) return { date: null, rows: [] as any[] }
  const list = must(await svc.from('prep_suggestions_daily').select('prep_task_id,status,planned_output,output_unit,current_stock,stock_unit,reason').eq('suggestion_date', date).limit(2000)) as any[]
  return { date, rows: list }
}

const reasonEN = (s: string) => { const p = String(s || '').split('|'); if (/^(red|yellow|green|orange|grey|gray|blue)$/.test(p[0])) p.shift(); return (p.length >= 3 ? p[1] : p[0] || '').trim() }

async function shift(u: User) {
  const t = today(), since = dayStartUTC(t)
  const [plan, prep, evToday, msgs, people] = await Promise.all([
    latestPlan(),
    svc.from('prep_tasks').select('id,name,category,unit,container,recipe_id,current_stock,done,in_progress,note').not('archived', 'is', true).limit(2000).then(must) as Promise<any[]>,
    svc.from('app_events').select('id,created_at,user_id,kind,prep_task_id,qty,unit,text,ref_id').gte('created_at', since).in('kind', ['prep_start', 'prep_done', 'count']).order('created_at').then(must) as Promise<any[]>,
    svc.from('app_events').select('id,created_at,user_id,text,to_user_id').eq('kind', 'chef_message').gte('created_at', new Date(Date.now() - 7 * 86400_000).toISOString()).order('created_at', { ascending: false }).limit(50).then(must) as Promise<any[]>,
    svc.from('app_access').select('user_id,app_role').then(must) as Promise<any[]>,
  ])
  const names = await peopleNames(people.map(p => p.user_id))
  const byPrep: Record<number, any> = {}; prep.forEach(p => { byPrep[p.id] = p })
  const mine = (p: any) => u.role === 'chef' || p.category === u.station
  const status = (id: number) => {
    const ev = evToday.filter(e => e.prep_task_id === id)
    const done = ev.filter(e => e.kind === 'prep_done').pop()
    const start = ev.filter(e => e.kind === 'prep_start').pop()
    const count = ev.filter(e => e.kind === 'count').pop()
    return {
      started: start && (!done || start.created_at > done.created_at) ? { at: start.created_at, by: names[start.user_id] || '' } : null,
      done: done ? { at: done.created_at, by: names[done.user_id] || '', qty: done.qty, unit: done.unit } : null,
      count: count ? { at: count.created_at, by: names[count.user_id] || '', qty: count.qty, unit: count.unit } : null,
    }
  }
  const items = plan.rows.filter(r => byPrep[r.prep_task_id] && mine(byPrep[r.prep_task_id]) && ['do_first', 'prep_today', 'count_first'].includes(r.status))
    .map(r => { const p = byPrep[r.prep_task_id]; return { id: p.id, name: p.name, station: p.category, unit: p.unit, container: p.container, recipe_id: p.recipe_id, stock: p.current_stock, plan: r.status, qty: r.planned_output, qty_unit: r.output_unit || p.unit, reason: reasonEN(r.reason), app: status(p.id) } })
  const rank: Record<string, number> = { do_first: 0, prep_today: 1, count_first: 2 }
  items.sort((a, b) => rank[a.plan] - rank[b.plan] || a.name.localeCompare(b.name))
  const reads = new Set((must(await svc.from('app_events').select('ref_id').eq('kind', 'message_read').eq('user_id', u.id).limit(500)) as any[]).map(x => x.ref_id))
  const messages = msgs.filter(m => u.role === 'chef' || m.to_user_id == null || m.to_user_id === u.id)
    .map(m => ({ id: m.id, at: m.created_at, from: names[m.user_id] || 'Chef', to: m.to_user_id == null ? 'all' : (names[m.to_user_id] || ''), text: m.text, read: reads.has(m.id) || m.user_id === u.id }))
  const out: any = { build: BUILD, today: t, plan_date: plan.date, user: pub(u), items, messages,
    done_today: evToday.filter(e => e.kind === 'prep_done' && (u.role === 'chef' || e.user_id === u.id)).map(e => ({ at: e.created_at, by: names[e.user_id] || '', name: byPrep[e.prep_task_id]?.name || 'Prep', qty: e.qty, unit: e.unit })) }
  if (u.role === 'chef') {
    out.people = people.filter(p => p.user_id !== u.id).map(p => ({ id: p.user_id, name: names[p.user_id] || '' }))
    const rep = must(await svc.from('app_events').select('id,created_at,user_id,text,prep_task_id').eq('kind', 'report').order('created_at', { ascending: false }).limit(30)) as any[]
    const rread = new Set((must(await svc.from('app_events').select('ref_id').eq('kind', 'report_read').limit(500)) as any[]).map(x => x.ref_id))
    out.reports = rep.map(r => ({ id: r.id, at: r.created_at, from: names[r.user_id] || '', text: r.text, prep: byPrep[r.prep_task_id]?.name || null, read: rread.has(r.id) }))
  } else {
    const rep = must(await svc.from('app_events').select('id,created_at,text').eq('kind', 'report').eq('user_id', u.id).order('created_at', { ascending: false }).limit(10)) as any[]
    out.my_reports = rep.map(r => ({ id: r.id, at: r.created_at, text: r.text }))
  }
  return out
}

async function peopleNames(ids: number[]) {
  const rows = ids.length ? must(await svc.from('users').select('id,name').in('id', ids)) as any[] : []
  const m: Record<number, string> = {}; rows.forEach(r => { m[r.id] = r.name }); return m
}
const pub = (u: User) => ({ id: u.id, name: u.name, lang: u.lang, station: u.station, role: u.role })

async function recipes() {
  return must(await svc.from('recipes').select('id,title,category').order('title').limit(3000))
}

/* Recipe card = Brigade's BR-UI02 card (PREP | COST | STRUCTURE), same data and same FC05 cost engine.
   Staff never receive price, cost or margin fields: they are stripped here, server-side. */
const BOM_COLS = 'bom_id,parent_recipe_id,quantity,unit,notes,component_type,item_id,sub_recipe_id,sort_order,prep_task_id,ingredients(name,name_it,name_es),recipes!recipe_bom_sub_recipe_id_fkey(id,title,base_servings,base_weight_g,base_weight,weight_unit,serving_weight_g,serving_qty,serving_unit,yield_text)'
const MONEY = /price|cost|margin|revenue|markup/i
function stripMoney(o: any) { const x: any = {}; Object.keys(o || {}).forEach(k => { if (!MONEY.test(k)) x[k] = o[k] }); return x }
const isUuid = (id: string) => /^[0-9a-f-]{36}$/.test(id)

async function recipe(u: User, id: string) {
  if (!isUuid(id)) throw bad('bad_id')
  const [r, steps, bom, preps, usedIn] = await Promise.all([
    svc.from('recipes').select('*').eq('id', id).maybeSingle().then(must),
    svc.from('recipe_steps').select('*').eq('recipe_id', id).order('step_number').then(must),
    svc.from('recipe_bom').select(BOM_COLS).eq('parent_recipe_id', id).order('sort_order').then(must),
    svc.from('prep_tasks').select('id,name,unit').eq('recipe_id', id).not('archived', 'is', true).then(must),
    svc.from('recipe_bom').select('parent_recipe_id').eq('sub_recipe_id', id).then(must),
  ]) as any[]
  if (!r) throw new HttpError(404, 'not_found')
  const parents = [...new Set(usedIn.map((x: any) => x.parent_recipe_id))]
  const used = parents.length ? must(await svc.from('recipes').select('id,title').in('id', parents).order('title')) : []
  const rec = u.role === 'chef' ? r : stripMoney(r)
  return { recipe: rec, steps: steps.map(stripMoney), bom, preps, used_in: used, can_cost: u.role === 'chef' }
}

// STRUCTURE: the sub-recipe BOMs at every level (max 6) and the names of linked preps — reads only.
async function recipeTree(u: User, id: string) {
  if (!isUuid(id)) throw bad('bad_id')
  const byParent: Record<string, any[]> = {}
  let frontier = [id]
  for (let depth = 0; depth < 7 && frontier.length; depth++) {
    const ask = frontier.filter(x => !(x in byParent))
    if (!ask.length) break
    const rows = must(await svc.from('recipe_bom').select(BOM_COLS).in('parent_recipe_id', ask).order('sort_order')) as any[]
    ask.forEach(x => { byParent[x] = [] })
    rows.forEach(r => byParent[r.parent_recipe_id].push(r))
    frontier = [...new Set(rows.filter(r => r.component_type === 'RECIPE' && r.sub_recipe_id).map(r => r.sub_recipe_id))]
  }
  const prepIds = [...new Set(Object.values(byParent).flat().map((r: any) => r.prep_task_id).filter((x: any) => x != null))]
  const preps = prepIds.length ? must(await svc.from('prep_tasks').select('id,name').in('id', prepIds)) : []
  return { byParent, preps }
}

// COST: FC05 engine (food_cost.recipe_breakdown) via app_recipe_cost — Chef only.
async function recipeCost(u: User, id: string) {
  if (u.role !== 'chef') throw forbid()
  if (!isUuid(id)) throw bad('bad_id')
  const r = await svc.rpc('app_recipe_cost', { p_recipe_id: id })
  if (r.error) throw r.error
  return { ok: true, breakdown: r.data }
}

async function prepDetail(u: User, id: number) {
  const p = must(await svc.from('prep_tasks').select('id,name,category,unit,container,recipe_id,current_stock,note').eq('id', id).not('archived', 'is', true).maybeSingle()) as any
  if (!p) throw new HttpError(404, 'not_found')
  const plan = await latestPlan()
  const r = plan.rows.find(x => x.prep_task_id === id)
  const ev = must(await svc.from('app_events').select('created_at,user_id,kind,qty,unit').eq('prep_task_id', id).in('kind', ['prep_start', 'prep_done', 'count']).gte('created_at', new Date(Date.now() - 2 * 86400_000).toISOString()).order('created_at', { ascending: false }).limit(20)) as any[]
  const names = await peopleNames([...new Set(ev.map(e => e.user_id))])
  const rec = p.recipe_id ? must(await svc.from('recipes').select('id,title').eq('id', p.recipe_id).maybeSingle()) as any : null
  const y = p.recipe_id ? must(await svc.from('recipe_yield').select('yield_qty,yield_dim,portions').eq('id', p.recipe_id).maybeSingle()) as any : null
  return { prep: p, plan_date: plan.date, plan: r ? { status: r.status, qty: r.planned_output, unit: r.output_unit || p.unit, reason: reasonEN(r.reason) } : null, recipe: rec, yield: y, history: ev.map(e => ({ at: e.created_at, by: names[e.user_id] || '', kind: e.kind, qty: e.qty, unit: e.unit })), units: UNITS }
}

/* B-25 Planner (Max GO 22/11/2026): 14 giorni da 7shifts (turni_oggi, cucina BOH, nessuna paga). Lo Chef vede tutti i turni; lo staff SOLO i propri
   (nessuna visibilità sui colleghi). Un giorno senza turni pubblicati NON è «libero»: oltre l'ultimo giorno pubblicato (o con sole bozze) è «non ancora pubblicato». */
async function planner(u: User, body: any = {}) {
  const nd = Math.min(30, Math.max(1, Math.floor(Number(body?.days)) || 14))   // 14 giorni di serie; fino a 30 su richiesta
  const t = today(), end = addDays(t, nd - 1), isChef = u.role === 'chef'
  const sn = must(await svc.from('users').select('schedule_name').eq('id', u.id).maybeSingle()) as any
  const me = P.norm(sn?.schedule_name)
  const gi = must(await svc.from('turni_giorni').select('giorno,pubblicati,bozze,letto_il').gte('giorno', t).lte('giorno', end).order('giorno')) as any[]
  const rows = must(await svc.from('turni_oggi').select('giorno,inizio,fine,ruolo,nome,stato,letto_il').gte('giorno', t).lte('giorno', end).neq('stato', 'cancellato').order('inizio')) as any[]
  const days = P.buildDays(t, gi, rows, me, isChef, nd)
  const readAt = [...gi.map(g => g.letto_il), ...rows.map(r => r.letto_il)].filter(Boolean).sort().pop() || null
  return { ok: true, today: t, scope: isChef ? 'all' : 'mine', linked: isChef || !!me, read_at: readAt, days }
}

async function catering(u: User) {
  const t = today()
  const ev = must(await svc.from('events').select('id,name,event_date,event_time,guest_count,status,event_recipes,tripleseat_id').gte('event_date', t).lte('event_date', addDays(t, 14)).order('event_date')) as any[]
  const ids = [...new Set(ev.flatMap(e => (Array.isArray(e.event_recipes) ? e.event_recipes : []).map((r: any) => r.recipe_id).filter(Boolean)))]
  const recs = ids.length ? must(await svc.from('recipes').select('id,title,category').in('id', ids)) as any[] : []
  const rN: any = {}; recs.forEach(r => { rN[r.id] = r })
  // TS08: the current menu is the Tripleseat document (webhook + API reconcile, TS06), latest version per document.
  // events.event_recipes is an old Brigade copy that nothing updates any more: sent apart, labelled as old.
  const tsIds = [...new Set(ev.map(e => Number(e.tripleseat_id)).filter(Boolean))]
  const vers = tsIds.length ? must(await svc.from('event_document_versions').select('ts_event_id,ts_document_id,version_no,received_at,lines').in('ts_event_id', tsIds).eq('is_test', false).order('version_no', { ascending: false })) as any[] : []
  const latest: any = {}
  vers.forEach(v => { if (!latest[v.ts_document_id]) latest[v.ts_document_id] = v })
  const tsMenu = (tsId: any) => {
    const docs = Object.values(latest).filter((v: any) => String(v.ts_event_id) === String(tsId)).sort((a: any, b: any) => a.ts_document_id - b.ts_document_id)
    if (!docs.length) return null
    // kitchen lines only, and only kitchen fields: no prices (never stored), no admin data
    // Food sections first (as on the Kitchen Sheet), then the others in document order; position inside a section
    const rank = (all: any[]) => { const o: any = {}; all.forEach((l: any, i: number) => { const k = l.section || ''; if (!(k in o)) o[k] = (/food|cibo|menu/i.test(k) ? 0 : 1000) + i }); return o }
    const lines = docs.flatMap((v: any) => { const all = (Array.isArray(v.lines) ? v.lines : []).filter((l: any) => l.kitchen !== false); const r = rank(all)
      return all.sort((a: any, b: any) => r[a.section || ''] - r[b.section || ''] || (Number(a.position) || 0) - (Number(b.position) || 0)) })
      .map((l: any) => ({ section: l.section || '', name: l.name || '', details: l.details || '', qty: l.quantity ?? null }))
    const at = docs.map((v: any) => v.received_at).sort().pop()
    return { lines, version: Math.max(...docs.map((v: any) => v.version_no)), received_at: at }
  }
  // only what to cook: name, date, guests, dishes — no client contacts, no prices
  return { events: ev.map(e => ({ id: e.id, name: e.name, date: e.event_date, time: e.event_time, guests: e.guest_count, status: e.status,
    ts_menu: e.tripleseat_id ? tsMenu(e.tripleseat_id) : null,
    dishes: (Array.isArray(e.event_recipes) ? e.event_recipes : []).map((r: any) => ({ recipe_id: r.recipe_id || null, name: (rN[r.recipe_id] || {}).title || r.name || r.title || 'Dish', qty: r.quantity ?? r.qty ?? null })) })) }
}

/* ---------- writes (R1: app_events, mode=test) ---------- */
async function act(u: User, b: any) {
  const kind = b?.kind
  const key = typeof b?.client_key === 'string' && /^[0-9a-f-]{36}$/.test(b.client_key) ? b.client_key : null
  const row: any = { user_id: u.id, kind, mode: 'test', client_key: key }
  const qty = (min: number) => { const q = Number(b?.qty); if (!isFinite(q) || q < min || q > 100000) throw bad('bad_qty'); return Math.round(q * 1000) / 1000 }
  const unit = (allowed: string[]) => { const x = String(b?.unit || ''); if (!allowed.includes(x)) throw bad('bad_unit'); return x }
  const prepId = async () => { const id = Number(b?.prep_task_id); if (!Number.isInteger(id)) throw bad('bad_prep'); const p = must(await svc.from('prep_tasks').select('id,unit,category').eq('id', id).maybeSingle()) as any; if (!p) throw bad('bad_prep'); return p }
  if (kind === 'prep_start') { row.prep_task_id = (await prepId()).id }
  else if (kind === 'prep_done' || kind === 'count') {
    const p = await prepId(); row.prep_task_id = p.id
    row.qty = qty(kind === 'count' ? 0 : 0.001)        // count can be 0 (nothing left); production must be > 0
    row.unit = unit([...UNITS, p.unit].filter(Boolean))
  } else if (kind === 'report') {
    const t = String(b?.text || '').trim(); if (t.length < 2 || t.length > 1000) throw bad('bad_text')
    row.text = t
    if (b?.prep_task_id != null) row.prep_task_id = (await prepId()).id
  } else if (kind === 'chef_message') {
    if (u.role !== 'chef') throw forbid()
    const t = String(b?.text || '').trim(); if (t.length < 1 || t.length > 1000) throw bad('bad_text')
    row.text = t
    if (b?.to_user_id != null) {
      const to = Number(b.to_user_id)
      const ok = must(await svc.from('app_access').select('user_id').eq('user_id', to).maybeSingle())
      if (!ok) throw bad('bad_recipient')
      row.to_user_id = to
    }
  } else if (kind === 'message_read' || kind === 'report_read') {
    if (kind === 'report_read' && u.role !== 'chef') throw forbid()
    if (!/^[0-9a-f-]{36}$/.test(String(b?.ref_id || ''))) throw bad('bad_ref')
    row.ref_id = b.ref_id
  } else throw bad('bad_kind')
  const r = await svc.from('app_events').insert(row).select('id,created_at').single()
  if (r.error) {
    if ((r.error as any).code === '23505' && key) { const x = must(await svc.from('app_events').select('id,created_at').eq('client_key', key).single()); return { ok: true, event: x, repeated: true } }
    throw r.error
  }
  return { ok: true, event: r.data, mode: 'test' }
}


/* ---------- B-91: letture di Brigade 2.0 per T.E.C. — SOLA LETTURA, riassunte ---------- */
async function tecCucina(u: User, body: any) {
  if ((u.role as string) !== 'assistente' && u.role !== 'chef') throw forbid()
  const as = { ...u, role: 'chef' } as any          // le stesse letture che vede lo Chef; nessuna scrittura esiste in queste funzioni
  const cosa = String(body?.cosa || '')
  let r: unknown
  if (cosa === 'completezza') r = await KITCHEN.completeness(as, svc)
  else if (cosa === 'conoscenza') r = await KITCHEN.knowledgeGaps(as, svc)
  else if (cosa === 'checklist') r = await KITCHEN.smartChecklist(as, { station: body?.station }, svc)
  else if (cosa === 'ufficio') r = await OFFICE.office(as, svc)
  else throw bad('bad_cosa')
  return { ok: true, cosa, risultato: resumi(r) }
}

/* ---------- Muse (24/11, Max): importi dei BEO di Tripleseat — SOLA LETTURA, da dati già in Brigade (events.total_amount + ultima lettura tripleseat_shadow_events). Nessun accesso a Tripleseat. ---------- */
async function tripleseatImporti(body: any) {
  const ts = body?.ts_event_id ? Number(body.ts_event_id) : null
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date || '')) ? String(body.date) : null
  if (!ts && !date) throw bad('bad_args')
  let q = svc.from('events').select('id,name,event_date,status,guest_count,tripleseat_id,total_amount')
  q = ts ? q.eq('tripleseat_id', String(ts)) : q.eq('event_date', date)
  const ev = must(await q.order('event_date').limit(50)) as any[]
  const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v))
  const eventi = await Promise.all(ev.map(async e => {
    const tid = Number(e.tripleseat_id) || null
    const row = tid ? (must(await svc.from('tripleseat_shadow_events').select('fetched_at,payload').eq('ts_event_id', tid).order('fetched_at', { ascending: false }).limit(1)) as any[])[0] : null
    const p = row ? row.payload || {} : null
    return { nome: e.name, data: e.event_date, stato: e.status, ospiti: e.guest_count, tripleseat_id: tid, totale_in_brigade: num(e.total_amount),
      tripleseat: p ? { letto_il: row.fetched_at, stato: p.status || null, totale_beo: num(p.grand_total), acconto: num(p.deposit_amount), residuo: num(p.amount_due), importo_attuale: num(p.actual_amount), minimo_food_bev: num(p.food_and_beverage_min),
        tasse_mance_altro: Array.isArray(p.billing_totals) ? p.billing_totals.map((b: any) => ({ voce: b.name, totale: num(b.total) })) : [] } : null }
  }))
  return { ok: true, eventi, nota: 'Solo lettura. totale_beo = totale del contratto; acconto e residuo sono quelli letti alla data «letto_il»: NON sono il pagato finale.' }
}

/* ---------- router ---------- */
Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin') ?? ''
  const H = cors(origin)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: H })
  if (req.method !== 'POST') return new Response(JSON.stringify({ ok: false, error: 'method_not_allowed' }), { status: 405, headers: H })
  try {
    let body: any = {}
    try { body = await req.json() } catch { throw bad('bad_json') }
    const op = body?.op
    if (op === 'ping') return new Response(JSON.stringify({ ok: true, build: BUILD }), { headers: H })
    if (op === 'login') return new Response(JSON.stringify(await login(req, body)), { headers: H })
    const mk = req.headers.get('x-muse-key'), dk = req.headers.get('x-duet-token')
    let u = dk ? await duetAuth(dk) : mk ? await museAuth(req, mk) : await auth(req)
    if (u.muse) { if (!(u.duet ? DUET_OPS : MUSE_OPS).has(op)) throw forbid() }
    else if ((u.role as string) === 'assistente' && !TEC_OPS.has(op)) throw forbid()
    // S2 (14/12/2026, audit Brigade v2): operazioni nate per Muse/Duet. Una sessione di persona che non e' Chef non le puo' chiamare (prima nessun controllo: staff con PIN valido leggeva prezzi/vendite/turni e scriveva fatture e alias POS)
    if (!u.muse && (u.role as string) !== 'chef' && AGENT_ONLY_OPS.has(op)) throw forbid()
    if (u.muse && op !== 'me') u = { ...u, role: 'chef' }     // le funzioni chiedono «chef»: l'elenco MUSE_OPS qui sopra è già il confine
    let out: unknown
    switch (op) {
      case 'tec_cucina': out = await tecCucina(u, body); break
      case 'tec_leggi': out = await MRE.tecLeggi(u as any, body, svc); break
      case 'tec_prova': out = await MRE.tecProva(u as any, body, svc); break
      case 'tec_salva_bozza': out = await MRE.tecSalvaBozza(u as any, body, svc); break
      case 'tec_proposta_nuova': out = await MRE.tecPropostaNuova(u as any, body, svc); break
      case 'me': out = { ok: true, user: pub(u), build: BUILD }; break
      case 'logout': await svc.from('app_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', u.session_id); out = { ok: true }; break
      case 'shift': out = await shift(u); break
      case 'recipes': out = { recipes: await recipes() }; break
      case 'recipe': out = await recipe(u, String(body.id || '')); break
      case 'recipe_tree': out = await recipeTree(u, String(body.id || '')); break
      case 'recipe_cost': out = await recipeCost(u, String(body.id || '')); break
      case 'prep': out = await prepDetail(u, Number(body.id)); break
      case 'planner': out = await planner(u, body); break
      case 'catering': out = await catering(u); break
      case 'act': out = await act(u, body); break
      case 'office': out = await OFFICE.office(u, svc); break
      case 'completeness': out = await KITCHEN.completeness(u, svc); break
      case 'ingredients': out = await KITCHEN.ingredients(u, svc); break
      case 'ingredient': out = await KITCHEN.ingredient(u, String(body.id || ''), svc); break
      case 'knowledge': out = await KITCHEN.knowledge(u, String(body.id || ''), svc); break
      case 'knowledge_gaps': out = await KITCHEN.knowledgeGaps(u, svc); break
      case 'smart_checklist': out = await KITCHEN.smartChecklist(u, body, svc); break
      case 'be_ready': out = await KITCHEN.beReadyOp(u, body, svc); break
      case 'cucina_oggi': out = await KITCHEN.cucinaOggi(u, body, svc); break   // B-192 passo 5 (01/12): aggregata, sola lettura, solo Chef (non e nelle liste Muse/Duet)
      case 'mre_list': out = await MRE.mreList(u, svc); break
      case 'mre_recipe': out = await MRE.mreRecipe(u, String(body.id || ''), svc); break
      case 'mre_ingredients': out = await MRE.mreIngredients(u, String(body.q || ''), svc); break
      case 'mre_prepare_edit': out = await MRE.mrePrepareEdit(u, body, svc); break
      case 'mre_save_draft': out = await MRE.mreSaveDraft(u, body, svc); break
      case 'mre_discard': out = await MRE.mreDiscard(u, body); break
      case 'mre_salva': out = await MRE.mreSalva(u, body, svc); break          // SALVA DIRETTO (lab, non installato)
      case 'mre_publish': out = await MRE.mrePublish(u, body, svc); break
      case 'mre_publish_preview': out = await MRE.mrePublishPreview(u, body, svc); break     // MR-04: only with the switch on
      case 'mre_publications': out = await MRE.mrePublications(u, body); break
      case 'mre_restore_official': out = await MRE.mreRestoreOfficial(u, body); break
      case 'mre_new': out = await MRE.mreNew(u, body, svc); break                         // MR-12: a new recipe starts as a lab draft
      case 'mre_restore': out = await MRE.mreRestore(u, body); break
      case 'mre_check_diffs': out = await MRE.mreCheckDiffs(u, body); break
      case 'mre_production': out = await MRE.mreProduction(u, body); break
      case 'mre_suggest': out = await MRE.mreSuggest(u, body); break
      case 'mre_decide': out = await MRE.mreDecide(u, body); break
      case 'mre_review': out = await MRE.mreReview(u, body, svc); break
      case 'mre_purchase_match': out = await MRE.mrePurchaseMatch(u, body, svc); break
      case 'mre_match_decide': out = await MRE.mreMatchDecide(u, body, svc); break
      case 'sb': out = await SERVICE.sb(u as any, body, svc); break                       // B-86: MONITORS + Monitor 3 camerieri
      case 'mre_translate': out = await MRE.mreTranslate(u, body); break
      case 'catering_plan': out = await CP.cateringPlan(u as any, body, svc); break   // B-25 passo 1
      case 'turni': out = await DX.turni(body, svc); break
      case 'scarichi': out = await DX.scarichi(body, svc); break
      case 'pos_regole': out = await DX.posRegole(body, svc); break
      case 'pos_scritte': out = await DX.posScritte(body, svc); break
      case 'pos_alias_aggiungi': out = await DX.posAliasAggiungi(body, svc, u.duet ? 'Duet' : 'Muse'); break
      case 'pos_alias_rimuovi': out = await DX.posAliasRimuovi(body, svc, u.duet ? 'Duet' : 'Muse'); break
      case 'fattura_collega': out = await DX.fatturaCollega(body, svc, u.duet ? 'Duet' : 'Muse'); break
      case 'fattura_scollega': out = await DX.fatturaScollega(body, svc, u.duet ? 'Duet' : 'Muse'); break
      case 'eventi': out = await DX.eventi(body, svc); break
      case 'evento': out = await DX.evento(body, svc); break
      case 'eventi_novita': out = await DX.eventiNovita(body, svc); break
      case 'prezzi_fatture': out = await DX.prezziFatture(body, svc); break
      case 'vendite_piatti': out = await DX.venditePiatti(body, svc); break
      case 'tripleseat_importi': if (u.role !== 'chef') throw forbid(); out = await tripleseatImporti(body); break   // Muse, sola lettura
      case 'cc_load': case 'cc_save': case 'cc_history': case 'cc_recipe': case 'cc_import': out = await CC.cc(u as any, body, svc); break   // B-99c
      case 'novita_lista': case 'novita_decidi': out = await NV.novita(u as any, body, svc); break   // Novità da Tripleseat
      default: throw bad('bad_op')
    }
    return new Response(JSON.stringify(out), { headers: H })
  } catch (e) {
    if (e instanceof HttpError || e instanceof MRE.MreError || e instanceof OFFICE.OfficeError || e instanceof KITCHEN.KitchenError || e instanceof SERVICE.ServiceError || e instanceof CC.CostError || e instanceof NV.NovitaError || e instanceof CP.PlanError || e instanceof DX.DuetError) return new Response(JSON.stringify({ ok: false, error: (e as any).code }), { status: (e as any).status, headers: H })
    console.error('[app-api]', (e as Error)?.message || e)
    return new Response(JSON.stringify({ ok: false, error: 'server_error' }), { status: 500, headers: H })
  }
})

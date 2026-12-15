// Connessione condivisa al laboratorio (schema mre, ruolo mre_app): UNA sola, usata da Master Recipe (mre.ts) e dalla Cucina (facts.ts).
// B-192 passo 4 (01/12/2026): spostata qui da mre.ts senza cambiare nulla (stesse opzioni, stesso ruolo, stessa transazione).
import postgres from 'https://deno.land/x/postgresjs@v3.4.4/mod.js'
export const sql = postgres(Deno.env.get('SUPABASE_DB_URL') ?? '', { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 })
export const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)
/** Every lab statement: one transaction, role mre_app. */
export function lab<T>(fn: (tx: any) => Promise<T>): Promise<T> {
  return sql.begin(async (tx: any) => { await tx`set local role mre_app`; return await fn(tx) }) as Promise<T>
}

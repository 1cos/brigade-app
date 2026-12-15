// Fatti vivi degli ingredienti (prezzo FC05, conversioni approvate, politica) — SOLA LETTURA, stessa funzione che il laboratorio usa gia.
// B-192 passo 4 (01/12/2026): condivisa fra Cucina e Master Recipe, cosi la Cucina non dipende piu dall'interno di mre.ts. Copia identica di
// mre.ts::ingredientFacts (che resta li' finche l'interruttore SHARED.facts non e stabile).
import { lab, isUuid } from './lab_db.ts'
export async function ingredientFacts(ids: string[]) {
  const ok = ids.filter(isUuid)
  if (!ok.length) return {}
  return lab(async (tx: any) => { const [{ f }] = await tx`select mre.ingredient_facts(string_to_array(${ok.join(',')}, ',')::uuid[]) as f`; return f || {} })
}

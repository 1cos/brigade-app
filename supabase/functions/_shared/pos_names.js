// D7 (B-192 passo 4, GO Max 01/12/2026): UNA sola lettura dei nomi POS delle ricette e UNA sola lista delle scritte vietate, per tutto il server.
// Prima erano copiate in knowledge_core.js (posNames) e in duet_extra.ts (aliasBlock). Stesso comportamento di prima: la prova e tests/parita_passo45.
// Regole di Max gia decise (29/11): mai in automatico «balsamic» e «on the side / on side / OTS»; «Half» solo sulle regole (Half) e viceversa.
// Nota: il pulitore POS e il bot di scarico hanno le loro copie nelle funzioni dei bot (altre funzioni, altre pubblicazioni): non si toccano qui.
export const posNames = r => String((r && r.pos_name) || '').split('|').map(x => x.trim()).filter(Boolean)
export const VIETATI = [[/balsamic/i, 'balsamico_mai_in_automatico'], [/\bon\s+(the\s+)?side\b|\bots\b/i, 'on_the_side_mai_in_automatico']]
export function aliasBlock(rule, alias) {
  for (const [re, why] of VIETATI) if (re.test(alias)) return why
  const aHalf = /\bhalf\b|\b1\/2\b/i.test(alias), rHalf = /\(half\)/i.test(rule)
  if (aHalf && !rHalf) return 'half_va_solo_sulle_regole_half'
  if (!aHalf && rHalf) return 'regola_half_vuole_alias_half'
  return null
}

// Database finto riempito da una copia di SOLA LETTURA dei dati vivi (be_ready/passo3: live_dump_*.json). Nessuna scrittura possibile.
let uid = 0; const nid = () => 'x' + (++uid).toString().padStart(8, '0')
export function makeSvc(path: string) {
  const D = JSON.parse(Deno.readTextFileSync(path))
  const T: Record<string, any[]> = {
    recipe_bom: D.bom.map((b: any) => Object.assign({ bom_id: nid() }, b)), recipes: D.recipes, recipe_yield: D.yields,
    pos_sales_by_item: D.sales.filter((s: any) => s.kind === 'item').map((r: any) => ({ id: nid(), menu_item: r.name, quantity: r.qty, sale_date: r.date, is_historical: false, sales_category: 'Food' })),
    pos_modifiers: D.sales.filter((s: any) => s.kind === 'modifier').map((r: any) => ({ id: nid(), modifier: r.name, quantity_sold: r.qty, sale_date: r.date, is_historical: false })),
    events: [],
  }
  // le giornate «aperte» del server vengono da pos_sales_by_item (anche non Food): aggiungo righe a quantita 0 per le date aperte senza righe Food
  const have = new Set(T.pos_sales_by_item.map(r => r.sale_date)); for (const d of D.open) if (!have.has(d)) T.pos_sales_by_item.push({ id: nid(), menu_item: '_', quantity: 0, sale_date: d, is_historical: false, sales_category: 'Other' })
  const writes: string[] = []
  function from(t: string) {
    let rows = (T[t] || []).slice(), cols: string[] | null = null, rng: [number, number] | null = null
    const b: any = {
      select(c: string) { cols = c.split(',').map(x => x.trim()); return b },
      eq(k: string, v: any) { rows = rows.filter(r => r[k] === v); return b }, gte(k: string, v: any) { rows = rows.filter(r => r[k] != null && String(r[k]) >= String(v)); return b },
      lte(k: string, v: any) { rows = rows.filter(r => r[k] != null && String(r[k]) <= String(v)); return b },
      not(k: string, op: string, v: any) { rows = rows.filter(r => op === 'is' ? (v === null ? r[k] != null : r[k] !== v) : true); return b },
      order(k: string) { rows.sort((x, y) => String(x[k] ?? '') < String(y[k] ?? '') ? -1 : String(x[k] ?? '') > String(y[k] ?? '') ? 1 : 0); return b },
      range(a: number, z: number) { rng = [a, z]; return b }, limit(_n: number) { return b },
      insert() { writes.push('insert ' + t); return b }, update() { writes.push('update ' + t); return b }, upsert() { writes.push('upsert ' + t); return b }, delete() { writes.push('delete ' + t); return b },
      then(res: any, rej: any) { let out = rows; if (rng) out = out.slice(rng[0], rng[1] + 1); out = out.slice(0, 1000)
        return Promise.resolve({ data: out.map(r => cols ? Object.fromEntries(cols.map(c => [c, r[c] ?? null])) : r), error: null }).then(res, rej) },
    }
    return b
  }
  return { svc: { from }, writes, data: D }
}

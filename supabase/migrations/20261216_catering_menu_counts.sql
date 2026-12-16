-- 16/12/2026 (compito 076): righe di menu Tripleseat per evento (ultima versione di ogni documento), per l'elenco «Eventi catering». Sola lettura, solo service_role.
create or replace function public.catering_menu_counts()
returns table(event_id uuid, righe int) language sql stable security definer set search_path = pg_catalog, public, pg_temp as $f$
  with last as (
    select distinct on (v.ts_event_id, v.ts_document_id) v.ts_event_id, v.lines
      from event_document_versions v where coalesce(v.is_test,false) = false
     order by v.ts_event_id, v.ts_document_id, v.version_no desc)
  select e.id, count(*)::int
    from last l join events e on e.tripleseat_id::text = l.ts_event_id::text,
         jsonb_array_elements(case when jsonb_typeof(l.lines)='array' then l.lines else '[]'::jsonb end) x
   where coalesce(x->>'kitchen','true') <> 'false' and coalesce(x->>'section','') !~* 'bever|drink|bar\M'
     and btrim(coalesce(x->>'name','')) <> '' and x->>'name' !~* '^(proposal|basic$)|\mpick \d|^please let us know'
   group by e.id
$f$;
revoke all on function public.catering_menu_counts() from public, anon, authenticated;
grant execute on function public.catering_menu_counts() to service_role;

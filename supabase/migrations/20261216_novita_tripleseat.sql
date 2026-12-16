-- B-071/072 «Novità da Tripleseat» (Max 16/12/2026). Tabelle nuove = permessi espliciti (solo service_role, RLS attiva, niente anon/authenticated).
create table if not exists public.tripleseat_novita (
  id bigserial primary key,
  kind text not null default 'menu' check (kind in ('menu','ospiti')),
  event_id uuid, event_name text, event_date date, event_time time,
  ts_event_id text, ts_document_id bigint, version_no int, received_at timestamptz,
  summary jsonb not null,
  proposta jsonb,
  stato text not null default 'nuova' check (stato in ('nuova','si','no','dopo')),
  decided_by text, decided_at timestamptz, esito text,
  created_at timestamptz not null default now()
);
create unique index if not exists tripleseat_novita_doc_uq on public.tripleseat_novita (ts_document_id, version_no) where kind = 'menu';
create index if not exists tripleseat_novita_stato_ix on public.tripleseat_novita (stato, event_date);
create table if not exists public.event_guest_history (
  id bigserial primary key,
  event_id uuid not null, tripleseat_id text, guest_count int, status text, event_date date,
  seen_at timestamptz not null default now()
);
create index if not exists event_guest_history_ix on public.event_guest_history (event_id, seen_at desc);
alter table public.tripleseat_novita enable row level security;
alter table public.event_guest_history enable row level security;
revoke all on public.tripleseat_novita, public.event_guest_history from anon, authenticated, public;
grant select, insert, update on public.tripleseat_novita, public.event_guest_history to service_role;
grant usage, select on sequence public.tripleseat_novita_id_seq, public.event_guest_history_id_seq to service_role;

create or replace function public.novita_scan(p_since timestamptz default now() - interval '4 days')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $f$
declare r record; s text; k text; t text; nm text; af text;
  v_add jsonb; v_rem jsonb; v_qty jsonb; v_ren jsonb; v_note jsonb; v_bev int; v_prop jsonb; m text[];
  v_guest_new int := 0; v_card int := 0; v_hist_first int := 0; v_hist_chg int := 0; last_g record; c_drink constant text := '(bottle|beer|spritz|mule|limoncello|wine|cocktail|michelob|cabernet|chardonnay|open bar|on consumption)';
begin
  -- 1) storico ospiti: ogni controllo guarda ospiti/stato di ogni evento attivo; si scrive quando è la prima volta o quando cambia (il «a ogni controllo» è così completo senza righe doppie)
  for r in select id, tripleseat_id, guest_count, status, event_date, name, event_time from events where event_date >= current_date - 1 and status not in ('cancelled','lost') loop
    select guest_count, status into last_g from event_guest_history where event_id = r.id order by seen_at desc, id desc limit 1;
    if not found then
      insert into event_guest_history(event_id, tripleseat_id, guest_count, status, event_date) values (r.id, r.tripleseat_id::text, r.guest_count, r.status, r.event_date); v_hist_first := v_hist_first + 1;
    elsif last_g.guest_count is distinct from r.guest_count or last_g.status is distinct from r.status then
      insert into event_guest_history(event_id, tripleseat_id, guest_count, status, event_date) values (r.id, r.tripleseat_id::text, r.guest_count, r.status, r.event_date); v_hist_chg := v_hist_chg + 1;
      if last_g.guest_count is distinct from r.guest_count and last_g.guest_count is not null and r.guest_count is not null then
        insert into tripleseat_novita(kind, event_id, event_name, event_date, event_time, ts_event_id, received_at, summary, proposta)
        values ('ospiti', r.id, r.name, r.event_date, r.event_time, r.tripleseat_id::text, now(),
          jsonb_build_object('ospiti', jsonb_build_object('da', last_g.guest_count, 'a', r.guest_count)), jsonb_build_object('guests', r.guest_count));
        v_guest_new := v_guest_new + 1;
      end if;
    end if;
  end loop;
  -- 2) menu: ogni nuova versione (>=2) di un documento di un evento attivo e non troppo vecchio diventa una scheda, una sola volta
  for r in select v.ts_event_id, v.ts_document_id, v.version_no, v.received_at, v.summary, e.id as eid, e.name, e.event_date, e.event_time
             from event_document_versions v join events e on e.tripleseat_id::text = v.ts_event_id::text
            where v.version_no > 1 and coalesce(v.is_test,false) = false and v.received_at >= p_since
              and e.event_date >= current_date - 1 and e.status not in ('cancelled','lost')
              and not exists (select 1 from tripleseat_novita n where n.kind = 'menu' and n.ts_document_id = v.ts_document_id and n.version_no = v.version_no)
            order by v.received_at loop
    v_add := '[]'; v_rem := '[]'; v_qty := '[]'; v_ren := '[]'; v_note := '[]'; v_bev := 0; v_prop := null;
    foreach s in array coalesce(r.summary, '{}'::text[]) loop
      k := left(s, 1); t := btrim(substr(s, 3)); if t = '' then continue; end if;
      if k = '+' then
        if t ~* c_drink then v_bev := v_bev + 1;
        elsif t ~* '^please let us know' then v_note := v_note || to_jsonb(t);
        else v_add := v_add || to_jsonb(t); end if;
      elsif k in ('−', '-') then
        if t ~* c_drink then v_bev := v_bev + 1;
        elsif t ~* '\mpick\M' then v_rem := v_rem || to_jsonb(t || '  (riga «Pick»)');
        else v_rem := v_rem || to_jsonb(t); end if;
      elsif k = '~' then
        if t ~ ': quantità ' then
          m := regexp_match(t, '^(.*): quantità (.+) → (.+)$');
          if m is not null and m[1] ~* c_drink then v_bev := v_bev + 1;
          else
            v_qty := v_qty || to_jsonb(replace(t, ': quantità', ':'));
            if m is not null and v_prop is null and m[1] ~* '(dinner|lunch|menu|proposal|basic|regular|rehearsal|party|breakfast)' and m[3] ~ '^[0-9]+$' and m[3]::int between 2 and 220 then
              v_prop := jsonb_build_object('guests', m[3]::int, 'riga', m[1]);
            end if;
          end if;
        elsif t ~* c_drink then v_bev := v_bev + 1;
        else v_ren := v_ren || to_jsonb(t); end if;
      end if;
    end loop;
    if jsonb_array_length(v_add) + jsonb_array_length(v_rem) + jsonb_array_length(v_qty) + jsonb_array_length(v_ren) + jsonb_array_length(v_note) = 0 then continue; end if;
    insert into tripleseat_novita(kind, event_id, event_name, event_date, event_time, ts_event_id, ts_document_id, version_no, received_at, summary, proposta)
    values ('menu', r.eid, r.name, r.event_date, r.event_time, r.ts_event_id::text, r.ts_document_id, r.version_no, r.received_at,
      jsonb_build_object('add', v_add, 'rem', v_rem, 'qty', v_qty, 'ren', v_ren, 'bev', v_bev, 'note', v_note), v_prop)
    on conflict do nothing;
    v_card := v_card + 1;
  end loop;
  return jsonb_build_object('schede_menu', v_card, 'schede_ospiti', v_guest_new, 'storico_nuovi', v_hist_first, 'storico_cambi', v_hist_chg);
end $f$;
revoke all on function public.novita_scan(timestamptz) from public, anon, authenticated;
grant execute on function public.novita_scan(timestamptz) to service_role;

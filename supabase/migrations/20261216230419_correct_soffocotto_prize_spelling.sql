do $migration$
declare
  v_function text;
  v_start_function text;
  v_updated integer := 0;
begin
  v_function := pg_catalog.pg_get_functiondef('public.spin_wheel(uuid)'::regprocedure);
  if pg_catalog.strpos(v_function, 'soffoccotto_pack') = 0 then
    raise exception 'Il gestore del premio non contiene il codice atteso.';
  end if;
  v_function := pg_catalog.replace(v_function, 'soffoccotto_pack', 'soffocotto_pack');
  v_function := pg_catalog.replace(v_function, 'SOFFOCCOTTO', 'SOFFOCOTTO');
  v_function := pg_catalog.replace(v_function, 'Soffoccotto', 'Soffocotto');
  execute v_function;

  v_start_function := pg_catalog.pg_get_functiondef('public.start_wheel_event(text,text)'::regprocedure);
  v_start_function := pg_catalog.replace(v_start_function, 'soffoccotto', 'soffocotto');
  v_start_function := pg_catalog.replace(v_start_function, 'SOFFOCCOTTO', 'SOFFOCOTTO');
  execute v_start_function;

  update public.wheel_events e
  set prize_slices = (
    select jsonb_agg(
      case
        when s.value->>'key' = 'soffoccotto' then
          s.value || jsonb_build_object(
            'key','soffocotto',
            'label','SOFFOCOTTO',
            'type','soffocotto_pack'
          )
        else s.value
      end
      order by s.ordinality
    )
    from jsonb_array_elements(e.prize_slices) with ordinality as s(value,ordinality)
  )
  where e.status='active'
    and exists (
      select 1
      from jsonb_array_elements(e.prize_slices) as s(value)
      where s.value->>'key'='soffoccotto'
    );

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Attesa una sola ruota attiva da correggere, ruote aggiornate: %.',v_updated;
  end if;
end
$migration$;
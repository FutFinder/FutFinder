-- Arnés de la 217. Correr dentro de `begin; … rollback;` con la migración
-- antes. Cada fallo es un `raise exception`: un resultado limpio es un verde.
do $$
declare
  v_id uuid;
  v_nivel text;
  v_ok int := 0;
begin
  select id into v_id from public.matches order by created_at desc limit 1;
  if v_id is null then raise exception 'FALLÓ: no hay partidos para probar'; end if;

  foreach v_nivel in array array['recreativo', 'amateur', 'intermedio', 'competitivo', 'elite'] loop
    update public.matches set nivel = v_nivel where id = v_id;
    v_ok := v_ok + 1;
  end loop;

  begin
    update public.matches set nivel = 'profesional' where id = v_id;
    raise exception 'FALLÓ: el CHECK aceptó un nivel inventado';
  exception when check_violation then
    v_ok := v_ok + 1;
  end;

  if (select pg_get_constraintdef(oid) from pg_constraint
       where conname = 'matches_nivel_check' and conrelid = 'public.matches'::regclass)
     not ilike '%amateur%elite%' then
    raise exception 'FALLÓ: el CHECK no quedó con los cinco';
  end if;
  v_ok := v_ok + 1;

  raise notice '217: % de 7 comprobaciones', v_ok;
end $$;

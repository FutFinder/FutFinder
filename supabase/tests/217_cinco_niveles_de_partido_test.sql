-- Arnés de la 217 (los cinco niveles de un partido). Cada fallo es un
-- `raise exception`: un resultado limpio es un verde.
--
-- Se basta solo: crea su propio organizador y su propio partido, así que
-- corre igual en una base vacía (la que arma `construir-base.mjs`) que en una
-- con datos. Antes tomaba «el último partido que hubiera», y en una base
-- desde cero no había ninguno. Termina en ROLLBACK, como todos.
begin;

do $$
declare
  v_org uuid := gen_random_uuid();
  v_id uuid;
  v_nivel text;
  v_ok int := 0;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_org, 'authenticated', 'authenticated',
          'r217-' || v_org || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');

  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud,
      hora, cupos_totales, cupos_disponibles, estado, duracion_min)
  values (v_org, 'r217 niveles', 'Santiago', 'Cancha', -33.45, -70.66,
      now() + interval '2 days', 10, 10, 'abierto', 90)
  returning id into v_id;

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

rollback;

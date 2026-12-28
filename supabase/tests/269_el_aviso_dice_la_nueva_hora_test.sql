-- =============================================================
-- FutFinder — pruebas de la migración 269 (el aviso dice la nueva hora).
--
--   C1. Mover la hora dice la fecha y hora nuevas, en hora de Chile.
--   C2. Cambiar sólo la cuota no habla de fechas.
--   C3. El organizador no recibe su propio aviso.
--   C4. El cliente no puede ejecutar la función.
--
-- Edita como `authenticated` y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r269 (caso text, ok boolean, detalle text);

do $$
declare
  U uuid[]; m uuid; e text; n int;
  -- Un miércoles de verano, a las 20:30 de Chile.
  nueva timestamptz := timestamp '2031-01-15 20:30' at time zone 'America/Santiago';
begin
  select array_agg(gen_random_uuid()) into U from generate_series(1, 2);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r269-' || x || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '' from unnest(U) x;
  insert into public.matches (id_organizador, titulo, comuna, region, cancha_nombre, direccion,
    latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota)
  values (U[1], 'Partido 269', 'Providencia', 'Región Metropolitana de Santiago', 'Cancha', 'Av. 200',
    -33.43, -70.62, now() + interval '5 days', 90, 10, 9, 3000) returning id into m;
  insert into public.attendees (id_partido, id_jugador, estado) values (m, U[2], 'inscrito');
  delete from public.notifications where data ->> 'matchId' = m::text;

  perform set_config('request.jwt.claims', json_build_object('sub', U[1], 'role', 'authenticated')::text, true);
  begin
    set local role authenticated;
    update public.matches set hora = nueva where id = m;
    get diagnostics n = row_count;
    e := n::text;
  exception when others then e := sqlerrm; end;
  reset role;
  if e = '1' then
    select string_agg(body, ' | ') into e from public.notifications
     where type = 'match_updated' and data ->> 'matchId' = m::text and user_id = U[2];
  end if;
  insert into r269 values ('C1 dice la nueva hora',
    coalesce(e = 'El organizador cambió la fecha y hora de «Partido 269». Ahora es el miércoles 15 de enero a las 20:30.', false), e);

  delete from public.notifications where data ->> 'matchId' = m::text;
  begin
    set local role authenticated;
    update public.matches set precio_cuota = 4000 where id = m;
  exception when others then null; end;
  reset role;
  select string_agg(body, ' | ') into e from public.notifications
   where type = 'match_updated' and data ->> 'matchId' = m::text and user_id = U[2];
  insert into r269 values ('C2 sólo la cuota', coalesce(e = 'El organizador cambió la cuota de «Partido 269».', false), e);

  select count(*) into n from public.notifications
   where type = 'match_updated' and data ->> 'matchId' = m::text and user_id = U[1];
  insert into r269 values ('C3 el organizador no se avisa', n = 0, n::text);

  insert into r269 select 'C4 el cliente no la ejecuta',
    coalesce(bool_and(not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute')), false), ''
    from pg_proc p where p.proname = 'notify_match_updated';
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r269 order by caso;
do $$ begin
  if (select count(*) from r269) <> 4 or exists (select 1 from r269 where ok is not true) then
    raise exception 'arnés 269: hay casos en FALLA';
  end if;
end $$;

rollback;

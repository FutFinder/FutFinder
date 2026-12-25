-- =============================================================
-- FutFinder — pruebas de la migración 239 (el reclamo dice qué se reclama).
--
-- Un atraso y una ausencia avisan cosas distintas a compañeros y
-- organizador, y el resto del reclamo sigue igual.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r239 (caso text, ok boolean, detalle text);

create function pg_temp.usuario() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r239-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;
create function pg_temp.partido(p_org uuid, p_hora timestamptz, p_cupos int default 5) returns uuid language plpgsql as $$
declare m uuid;
begin
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (p_org, 'r239', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '90 days', p_cupos, p_cupos, 'abierto', 90, 'inmediata') returning id into m;
  update public.matches set hora = p_hora where id = m;
  return m;
end $$;
create function pg_temp.inscribir(p_match uuid, p_user uuid) returns void language sql as $$
  insert into public.attendees (id_partido, id_jugador, estado) values (p_match, p_user, 'inscrito');
$$;
create function pg_temp.como(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

do $$
declare
  v_res jsonb; v_tit text; v_txt text; v_n int;
  O uuid; T uuid; F uuid; C1 uuid; C2 uuid; m uuid;
begin
  perform public.truescore_activar_fase1();
  perform public.truescore_activar_fase2();
  O := pg_temp.usuario(); T := pg_temp.usuario(); F := pg_temp.usuario();
  C1 := pg_temp.usuario(); C2 := pg_temp.usuario();
  m := pg_temp.partido(O, now() - interval '150 minutes');
  perform pg_temp.inscribir(m, T); perform pg_temp.inscribir(m, F);
  perform pg_temp.inscribir(m, C1); perform pg_temp.inscribir(m, C2);
  perform pg_temp.como(O); set local role authenticated;
  v_res := public.save_match_attendance(m, jsonb_build_object(T, 'tarde', F, 'no_fue', C1, 'asistio', C2, 'asistio'));
  reset role;

  -- ── Atraso ──────────────────────────────────────────────────
  delete from public.notifications where data->>'matchId' = m::text;
  perform pg_temp.como(T); set local role authenticated;
  v_res := public.truescore_reclamar(m);
  reset role;
  insert into r239 values ('A1 el atraso se reclama', (v_res->>'ok') = 'true' and (v_res->>'companeros') = '2', v_res::text);
  select title, body into v_tit, v_txt from public.notifications where user_id = C1 and data->>'matchId' = m::text;
  insert into r239 values ('A2 el compañero lee que llegó a tiempo',
    coalesce(v_tit like '@% dice que llegó a tiempo' and v_txt = 'Reclama su atraso en «r239». Si llegó a tiempo, confírmalo desde el partido.', false), v_tit || ' / ' || v_txt);
  select body into v_txt from public.notifications where user_id = O and data->>'matchId' = m::text;
  insert into r239 values ('A3 el organizador también',
    coalesce(v_txt like '@% dice que llegó a tiempo a «r239». Si 2 compañeros lo confirman, se corrige.', false), v_txt);
  select count(*) into v_n from public.notifications where data->>'matchId' = m::text and data->>'reclamoId' = v_res->>'reclamo_id';
  insert into r239 values ('A4 el aviso lleva el reclamo a los compañeros (2 y el otro marcado no)', v_n = 2, v_n::text);

  -- ── Ausencia ────────────────────────────────────────────────
  delete from public.notifications where data->>'matchId' = m::text;
  perform pg_temp.como(F); set local role authenticated;
  v_res := public.truescore_reclamar(m);
  reset role;
  select title, body into v_tit, v_txt from public.notifications where user_id = C1 and data->>'matchId' = m::text;
  insert into r239 values ('B1 en una ausencia el compañero lee que sí estuvo',
    coalesce(v_tit like '@% dice que sí estuvo' and v_txt = 'Reclama su ausencia en «r239». Si estuvo a tiempo, confírmalo desde el partido.', false), v_tit || ' / ' || v_txt);
  select body into v_txt from public.notifications where user_id = O and data->>'matchId' = m::text;
  insert into r239 values ('B2 el organizador también',
    coalesce(v_txt like '@% dice que sí estuvo en «r239». Si 2 compañeros lo confirman, se corrige.', false), v_txt);

  insert into r239 values ('C1 anon no puede reclamar y una sesión sí',
    not has_function_privilege('anon', 'public.truescore_reclamar(uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.truescore_reclamar(uuid)', 'execute'), '');
end $$;

do $$
declare v_malos int; v_detalle text;
begin
  select count(*) into v_malos from r239 where ok is not true;
  if v_malos > 0 then
    select string_agg(caso || ' -> ' || coalesce(detalle, ''), E'\n') into v_detalle from r239 where ok is not true;
    raise exception 'FALLARON % casos de la 239: %', v_malos, v_detalle;
  end if;
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r239 order by caso;
select count(*) filter (where ok) || '/' || count(*) as total from r239;

rollback;

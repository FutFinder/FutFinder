-- =============================================================
-- FutFinder — pruebas de la migración 271, llamando como `authenticated`.
-- Termina en ROLLBACK.
-- =============================================================
begin;

create temp table r271 (caso text, ok boolean, detalle text);

create function pg_temp.como(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute p_sql into v;
    v := coalesce(v, 'ok');
  exception when others then v := sqlerrm;
  end;
  reset role;
  return v;
end $$;
create function pg_temp.partido(p_org uuid, p_hora timestamptz, p_jugadores uuid[]) returns uuid language plpgsql as $$
declare m uuid; u uuid; d interval := (random() * 1000 + 200) * interval '1 day';
begin
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora,
    cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (p_org, 'r271', 'Santiago', 'Cancha', -33.45, -70.66, now() + d, 8, 8, 'abierto', 60, 'inmediata') returning id into m;
  foreach u in array p_jugadores loop
    insert into public.attendees (id_partido, id_jugador, estado) values (m, u, 'inscrito');
  end loop;
  update public.matches set hora = p_hora where id = m;
  return m;
end $$;

do $$
declare
  o uuid[]; a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); m uuid; v text; rid bigint; x record; n int;
begin
  select array_agg(gen_random_uuid()) into o from generate_series(1, 12);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r271-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(o || a || b) u;
  perform public.truescore_activar_fase1();
  perform public.truescore_activar_fase3();

  -- ── 1. Mover el partido (un organizador por caso: sin choques de agenda) ──
  for x in select * from (values
    (1, interval '3 days', true,  'hora = now() - interval ''2 hours''', 'HORA_PASADA', 'al pasado'),
    (2, interval '3 days', false, 'hora = now() - interval ''2 hours''', 'HORA_PASADA', 'al pasado, sin inscritos'),
    (3, interval '3 days', true,  'hora = now() + interval ''1 minute''', 'ADELANTO_SIN_AVISO', 'a un minuto, con inscritos'),
    (4, interval '3 days', false, 'hora = now() + interval ''1 minute''', 'ok', 'a un minuto, sin inscritos'),
    (5, interval '3 days', true,  'hora = now() + interval ''3 hours''', 'ok', 'adelantar con 3 horas'),
    (6, interval '1 hour', true,  'hora = hora + interval ''30 minutes''', 'ok', 'atrasar a última hora'),
    (7, interval '-40 minutes', true, 'duracion_min = 30', 'HORA_PASADA', 'acortar hasta terminarlo'),
    (8, interval '-40 minutes', true, 'duracion_min = 90', 'ok', 'alargar uno en juego'),
    (9, interval '-40 minutes', true, 'titulo = ''otro'', hora = hora', 'ok', 'editar otra cosa en juego')
  ) t(i, falta, gente, cambio, espera, nombre)
  loop
    m := pg_temp.partido(o[x.i], now() + x.falta, case when x.gente then array[a] else array[]::uuid[] end);
    v := pg_temp.como(o[x.i], format('update public.matches set %s where id = %L returning ''ok''', x.cambio, m));
    insert into r271 values ('M ' || x.nombre, v = x.espera or v like '%(' || x.espera || ')%', v);
    delete from public.attendees where id_partido = m;
  end loop;

  -- ── 2. Agresión ──
  m := pg_temp.partido(o[10], now() - interval '3 hours', array[a, b]);
  v := pg_temp.como(o[10], format('select public.fairplay_reportar(%L, %L, ''agresion_fisica'')', m, a));
  select id into rid from public.fairplay_reportes where match_id = m;
  insert into r271 values ('A quien organiza puede reportar', rid is not null, v);
  v := pg_temp.como(o[10], format('select count(*) from public.fairplay_agresiones_del_partido(%L)', m));
  insert into r271 values ('A pero no se le ofrece confirmar lo suyo', v = '0', v);
  v := pg_temp.como(o[10], format('select public.fairplay_confirmar_agresion(%s)', rid));
  select fairplay_score into n from public.profiles where id = a;
  insert into r271 values ('A ni puede confirmarlo', v like '%otro jugador%' and n = 100, v || ' ' || n);
  v := pg_temp.como(b, format('select public.fairplay_reportar(%L, %L, ''agresion_fisica'')', m, a));
  -- 284: quien reporta tiene que haber asistido.
  update public.attendees set estado = 'confirmado_gps' where id_partido = m and id_jugador = b;
  v := pg_temp.como(o[10], format('select usuario is not null and reportes = 2 from public.fairplay_agresiones_del_partido(%L)', m));
  insert into r271 values ('A con el reporte de otro, aparece', v = 'true', v);
  v := pg_temp.como(o[10], format('select public.fairplay_confirmar_agresion(%s)', rid));
  select fairplay_score into n from public.profiles where id = a;
  insert into r271 values ('A y se confirma', v like '%"ok": true%' and n = 60, v || ' ' || n);
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r271 order by caso;
do $$ begin
  if (select count(*) from r271) <> 14 or exists (select 1 from r271 where ok is not true) then
    raise exception 'arnés 271: hay casos en FALLA (% casos)', (select count(*) from r271);
  end if;
end $$;
rollback;

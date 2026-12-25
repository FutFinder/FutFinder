-- =============================================================
-- FutFinder — pruebas de la migración 237 (los interruptores del partido
-- mandan). Cambiarse desde un asiento asignado no cuesta, no confirmar una
-- asistencia que no se pidió no cuesta, y el recordatorio apagado no sale.
--
-- Cada caso lleva su control: lo mismo SIN la condición tiene que seguir
-- cobrando o avisando, o el arreglo habría apagado la regla entera.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK. Si algún caso
-- falla, el bloque final lanza una excepción con la lista.
-- =============================================================

begin;

create temp table r237 (caso text, ok boolean, detalle text);
grant all on r237 to authenticated;

create function pg_temp.usuario() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'r237-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.partido(p_org uuid, p_hora timestamptz, p_asistencia boolean default true,
  p_recordatorio boolean default true)
returns uuid language plpgsql as $$
declare m uuid;
begin
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud,
      hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion, min_trust_score,
      pedir_asistencia, recordatorio_1h)
  values (p_org, 'r237', 'Santiago', 'Cancha', -33.45, -70.66,
      now() + interval '90 days', 5, 5, 'abierto', 90, 'inmediata', 0, p_asistencia, p_recordatorio)
  returning id into m;
  -- La hora se mueve después: `trg_match_future_only` no deja nacer en el pasado.
  update public.matches set hora = p_hora where id = m;
  return m;
end $$;

create function pg_temp.ts(p_user uuid) returns int language sql as $$
  select trust_score from public.profiles where id = p_user;
$$;

create function pg_temp.como(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

create function pg_temp.avisos(p_user uuid, p_tipo text) returns int language sql as $$
  select count(*)::int from public.notifications where user_id = p_user and type = p_tipo;
$$;

do $$
declare
  v_res jsonb; v_costo jsonb; v_n int;
  O1 uuid; O2 uuid; O3 uuid; O4 uuid; A uuid; B uuid; C uuid; D uuid;
  viejo uuid; nuevo uuid; con_a uuid; sin_a uuid; con_r uuid; sin_r uuid;
begin
  perform public.truescore_activar_fase1();
  update public.feature_flags set activado_at = now() - interval '3 hours'
   where nombre = 'truescore_fase1';

  O1 := pg_temp.usuario(); O2 := pg_temp.usuario(); O3 := pg_temp.usuario(); O4 := pg_temp.usuario();
  A := pg_temp.usuario(); B := pg_temp.usuario(); C := pg_temp.usuario(); D := pg_temp.usuario();

  -- ── 1. Cambiarse de partido ──────────────────────────────────
  viejo := pg_temp.partido(O1, now() + interval '5 hours');
  nuevo := pg_temp.partido(O2, now() + interval '5 hours');
  insert into public.attendees (id_partido, id_jugador, estado, origen)
  values (viejo, A, 'inscrito', 'asiento_asignado');
  insert into public.attendees (id_partido, id_jugador, estado) values (viejo, B, 'inscrito');

  perform pg_temp.como(A); set local role authenticated;
  v_costo := public.truescore_costo_salida(viejo);
  v_res := public.swap_match(viejo, nuevo);
  reset role;
  insert into r237 values ('un asiento asignado se cambia sin costo, como le dijo la app',
    (v_res->>'ok') = 'true' and (v_costo->>'puntos')::int = 0 and (v_res->>'penalty')::int = 0
      and pg_temp.ts(A) = 75, v_costo::text || ' ' || v_res::text || ' ts=' || pg_temp.ts(A));
  select count(*) into v_n from public.attendees where id_jugador = A;
  insert into r237 values ('y queda sólo en el partido nuevo',
    v_n = 1 and exists (select 1 from public.attendees where id_jugador = A and id_partido = nuevo),
    v_n::text);

  perform pg_temp.como(B); set local role authenticated;
  v_costo := public.truescore_costo_salida(viejo);
  v_res := public.swap_match(viejo, nuevo);
  reset role;
  insert into r237 values ('control: quien se inscribió solo sigue pagando lo anunciado',
    (v_res->>'ok') = 'true' and (v_res->>'penalty')::int > 0
      and (v_res->>'penalty')::int = (v_costo->>'puntos')::int
      and pg_temp.ts(B) = 75 - (v_res->>'penalty')::int,
    v_costo::text || ' ' || v_res::text || ' ts=' || pg_temp.ts(B));

  -- ── 2. Asistencia que no se pidió ────────────────────────────
  sin_a := pg_temp.partido(O3, now() - interval '26 hours', false);
  con_a := pg_temp.partido(O4, now() - interval '26 hours', true);
  insert into public.attendees (id_partido, id_jugador, estado) values (sin_a, C, 'inscrito'), (con_a, D, 'inscrito');
  perform public.truescore_cerrar_sin_confirmar();
  insert into r237 values ('sin pedir asistencia, al organizador no se le cobra ni se le avisa',
    pg_temp.ts(O3) = 75 and pg_temp.avisos(O3, 'match_attendance') = 0,
    pg_temp.ts(O3) || ' avisos=' || pg_temp.avisos(O3, 'match_attendance'));
  select count(*) into v_n from public.truescore_eventos where match_id = sin_a and user_id = C and tipo = 'neutro';
  insert into r237 values ('y el partido queda neutro y cerrado',
    v_n = 1 and pg_temp.ts(C) = 75
      and exists (select 1 from public.matches where id = sin_a and asistencia_vencida_at is not null),
    v_n || ' ts=' || pg_temp.ts(C));
  insert into r237 values ('control: pidiéndola, no confirmar sigue costando',
    pg_temp.ts(O4) < 75 and pg_temp.avisos(O4, 'match_attendance') = 1,
    pg_temp.ts(O4) || ' avisos=' || pg_temp.avisos(O4, 'match_attendance'));

  -- ── 3. El recordatorio ───────────────────────────────────────
  sin_r := pg_temp.partido(O1, now() + interval '60 minutes', true, false);
  con_r := pg_temp.partido(O2, now() + interval '60 minutes', true, true);
  insert into public.attendees (id_partido, id_jugador, estado) values (sin_r, C, 'inscrito'), (con_r, D, 'inscrito');
  perform public.send_match_reminders();
  insert into r237 values ('con el recordatorio apagado no sale',
    pg_temp.avisos(C, 'match_reminder') = 0, pg_temp.avisos(C, 'match_reminder')::text);
  insert into r237 values ('control: encendido, sí sale',
    pg_temp.avisos(D, 'match_reminder') = 1, pg_temp.avisos(D, 'match_reminder')::text);

  -- ── Puertas ──────────────────────────────────────────────────
  insert into r237 values ('los permisos no se abrieron',
    not has_function_privilege('anon', 'public.swap_match(uuid,uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.swap_match(uuid,uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.truescore_cerrar_sin_confirmar()', 'execute')
    and not has_function_privilege('authenticated', 'public.send_match_reminders()', 'execute'), '');
end $$;

select * from r237;

do $$
declare v_fallas text;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n') into v_fallas from r237 where ok is not true;
  if v_fallas is not null then raise exception E'237 FALLÓ:\n%', v_fallas; end if;
end $$;

rollback;

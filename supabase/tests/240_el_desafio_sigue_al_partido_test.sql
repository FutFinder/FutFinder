-- =============================================================
-- FutFinder — pruebas de la migración 240 (el desafío sigue al partido).
--
--   S1. Con la hora corrida, el desafío no empieza a la hora de la propuesta.
--   S2. Adelantado, empieza a la hora del partido.
--   S3. Al terminar pasa a esperar resultado y avisa a los dos administradores.
--   S4. Repetir el barrido no avisa de nuevo.
--   S5. Sin partido enlazado sigue mandando la propuesta.
--   A1. El aviso del reto dice cuándo y dónde.
--   A2. Sin fecha ni zona, el aviso no inventa nada.
--   T1. Aceptar una respuesta del tablero conserva la modalidad.
--   T2. Y no avisa «desafió a tu club» de un reto ya aceptado.
--   T3. Al club que respondió sí le llega que lo aceptaron.
--   T4. Reconsiderar una rechazada no le avisa al propio club; volver tras
--       retirarla, sí.
--   T5. Después, un reto normal en la misma transacción sí avisa.
--   P1. El aviso del partido publicado no dice que «quedan» cupos.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r240 (caso text, ok boolean, detalle text);

create function pg_temp.desafio(p_a uuid, p_b uuid, p_u uuid, p_prop timestamptz, p_hora timestamptz, p_estado text) returns uuid language plpgsql as $$
declare c uuid; p uuid; m uuid;
begin
  -- Un solo desafío activo por pareja de clubes.
  update public.club_challenges set estado = 'cancelado' where club_retador_id = p_a and club_retado_id = p_b;
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, modalidad)
  values (p_a, p_b, p_u, 'negociacion', 'futbol7') returning id into c;
  insert into public.club_challenge_proposals (challenge_id, club_proponente_id, creada_por, fecha, duracion_min, direccion,
      cancha_nombre, comuna, region, latitud, longitud, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado)
  values (c, p_a, p_u, p_prop, 60, 'Av. Arnés 240', 'Cancha', 'Ñuñoa', 'Región Metropolitana', -33.45, -70.60,
      'futbol7', 7, 'orden_llegada', 0, 'aprobada') returning id into p;
  if p_hora is not null then
    insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales,
        cupos_disponibles, precio_cuota, estado, duracion_min, aprobacion, min_trust_score, club_local_id, club_visitante_id,
        challenge_id, challenge_proposal_id)
    values (p_u, 'r240', 'Ñuñoa', 'Cancha', -33.45, -70.66, now() + interval '90 days', 14, 14, 0, 'abierto', 60,
        'inmediata', 0, p_a, p_b, c, p) returning id into m;
    update public.matches set hora = p_hora where id = m;
  end if;
  update public.club_challenges set estado = p_estado, match_id = m where id = c;
  return c;
end $$;

do $$
declare
  U1 uuid := gen_random_uuid(); U2 uuid := gen_random_uuid();
  A uuid; B uuid; c uuid; o uuid; q uuid; n2 int; v text; v_n int; v_row public.club_challenges;
  mk text := left(replace(gen_random_uuid()::text, '-', ''), 8);
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r240-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '' from unnest(array[U1, U2]) u;
  insert into public.clubs (nombre, slug, created_by) values ('Uno ' || mk, 'uno-' || mk, U1) returning id into A;
  insert into public.clubs (nombre, slug, created_by) values ('Dos ' || mk, 'dos-' || mk, U2) returning id into B;
  insert into public.club_members (club_id, user_id, rol) values (A, U1, 'admin'), (B, U2, 'admin')
  on conflict (club_id, user_id) do update set rol = 'admin';

  -- La propuesta decía hace una hora; los clubes la corrieron a mañana.
  c := pg_temp.desafio(A, B, U1, now() - interval '1 hour', now() + interval '1 day', 'publicado');
  -- Por la puerta que usa la app: un administrador, con su rol.
  perform set_config('request.jwt.claims', json_build_object('sub', U1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_row := public.refrescar_desafio(c);
  reset role;
  insert into r240 values ('S1 con la hora corrida sigue publicado', v_row.estado = 'publicado', v_row.estado);

  -- Al revés: la propuesta es de mañana y el partido ya empezó.
  c := pg_temp.desafio(A, B, U1, now() + interval '1 day', now() - interval '30 minutes', 'publicado');
  v := public.procesar_vencimiento_desafio(c);
  insert into r240 values ('S2 empieza a la hora del partido', coalesce(v = 'en_juego', false), v);

  c := pg_temp.desafio(A, B, U1, now() + interval '1 day', now() - interval '61 minutes', 'en_juego');
  v := public.procesar_vencimiento_desafio(c);
  select count(distinct user_id) into v_n from public.notifications
   where type = 'club_resultado_propuesto' and data->>'challengeId' = c::text
     and data->>'threadKey' = 'challenge:' || c and data->>'matchId' is not null and not data ? 'resultId';
  insert into r240 values ('S3 al terminar avisa a los dos', coalesce(v = 'esperando_resultado', false) and v_n = 2, v || ' / ' || v_n);
  perform public.procesar_vencimiento_desafio(c);
  select count(*) into v_n from public.notifications where type = 'club_resultado_propuesto' and data->>'challengeId' = c::text;
  insert into r240 values ('S4 el barrido repetido no avisa de nuevo', v_n = 2, v_n::text);

  c := pg_temp.desafio(A, B, U1, now() - interval '10 minutes', null, 'publicado');
  v := public.procesar_vencimiento_desafio(c);
  insert into r240 values ('S5 sin partido manda la propuesta', coalesce(v = 'en_juego', false), v);

  update public.club_challenges set estado = 'cancelado' where id = c;
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, modalidad, fecha_propuesta, zona)
  values (A, B, U1, 'pendiente', 'futbol7', timestamp '2030-03-06 20:30' at time zone 'America/Santiago', ' Ñuñoa ') returning id into c;
  select body into v from public.notifications where type = 'club_challenge' and data->>'challengeId' = c::text;
  insert into r240 values ('A1 el reto dice cuándo y dónde', coalesce(v =
    'Propone el miércoles 6 de marzo a las 20:30 en Ñuñoa. Un administrador puede aceptar o rechazar el reto.', false), v);
  update public.club_challenges set estado = 'cancelado' where id = c;
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, modalidad)
  values (A, B, U1, 'pendiente', 'futbol7') returning id into c;
  select body into v from public.notifications where type = 'club_challenge' and data->>'challengeId' = c::text;
  insert into r240 values ('A2 sin fecha no inventa', coalesce(v = 'Un administrador puede aceptar o rechazar el reto.', false), v);

  update public.club_challenges set estado = 'cancelado' where id = c;
  perform set_config('request.jwt.claims', json_build_object('sub', U1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta)
  values (A, U1, 'futbol5', now() + interval '5 days') returning id into o;
  perform set_config('request.jwt.claims', json_build_object('sub', U2, 'role', 'authenticated')::text, true);
  insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por)
  values (o, B, U2) returning id into q;
  update public.club_open_challenge_responses set estado = 'retirada' where id = q;
  update public.club_open_challenge_responses set estado = 'pendiente' where id = q;
  reset role;
  select count(*) into v_n from public.notifications where user_id = U1 and data->>'responseId' = q::text;
  perform set_config('request.jwt.claims', json_build_object('sub', U1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.club_open_challenge_responses set estado = 'rechazada' where id = q;
  update public.club_open_challenge_responses set estado = 'pendiente' where id = q;
  v_row := public.aceptar_respuesta_desafio_abierto(q);
  reset role;
  select count(*) into n2 from public.notifications where user_id = U1 and data->>'responseId' = q::text;
  insert into r240 values ('T1 conserva la modalidad', v_row.modalidad = 'futbol5' and v_row.estado = 'negociacion', coalesce(v_row.modalidad, 'null') || ' / ' || v_row.estado);
  insert into r240 values ('T4 reconsiderar no se avisa a sí mismo', v_n = 2 and n2 = 2, v_n || ' / ' || n2);
  select count(*) into v_n from public.notifications where type = 'club_challenge' and data->>'challengeId' = v_row.id::text;
  insert into r240 values ('T2 sin «desafió a tu club»', v_n = 0, v_n::text);
  select count(*) into v_n from public.notifications where type = 'club_challenge_accepted' and user_id = U2 and data->>'challengeId' = v_row.id::text;
  insert into r240 values ('T3 el que respondió se entera', v_n = 1, v_n::text);
  update public.club_challenges set estado = 'cancelado' where id = v_row.id;
  -- El tope por rival (273) no es lo que se prueba acá.
  delete from public.rate_limit_hits where clave = U1::text;
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, modalidad)
  values (A, B, U1, 'pendiente', 'futbol7') returning id into c;
  select count(*) into v_n from public.notifications where type = 'club_challenge' and data->>'challengeId' = c::text;
  insert into r240 values ('T5 un reto normal sigue avisando', v_n = 1, v_n::text);

  insert into r240 select 'P1 el partido publicado no dice «Quedan»', prosrc not like '%Quedan %' and prosrc like '%publicado. Son %', ''
    from pg_proc where proname = 'aprobar_propuesta';
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r240 order by caso;
do $$ begin
  if exists (select 1 from r240 where ok is not true) then raise exception 'La migración 240 no cumple'; end if;
end $$;

rollback;

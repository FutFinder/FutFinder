-- =============================================================
-- FutFinder — pruebas de la migración 267 (una cancelación, un aviso).
--
--   C1. El administrador rival inscrito recibe sólo el aviso del encuentro.
--   C2. El administrador rival en lista de espera, también uno solo.
--   C3. Si silenció los avisos de clubes, conserva el del partido.
--   C4. El jugador inscrito sin cargo sigue recibiendo el del partido.
--   C5. El jugador en lista de espera sin cargo, también.
--   C6. A quien cancela no se le avisa, aunque esté en la lista de espera.
--   C7. El otro administrador del club que cancela, inscrito, recibe uno.
--   C8. anon no puede ejecutar la función.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r267 (caso text, ok boolean, detalle text);

do $$
declare
  -- 1 cancela · 2 su colega inscrito · 3 rival inscrito · 4 rival en espera
  -- 5 rival inscrito con clubes silenciado · 6 jugador inscrito · 7 jugador en espera
  U uuid[]; A uuid; B uuid; c uuid; p uuid; m uuid; j json; v text[];
  mk text := left(replace(gen_random_uuid()::text, '-', ''), 8);
begin
  select array_agg(gen_random_uuid()) into U from generate_series(1, 7);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r267-' || x || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '' from unnest(U) x;
  insert into public.clubs (nombre, slug, created_by) values ('Uno ' || mk, 'uno-' || mk, U[1]) returning id into A;
  insert into public.clubs (nombre, slug, created_by) values ('Dos ' || mk, 'dos-' || mk, U[3]) returning id into B;
  -- Tres administradores en B: el tope de 2 del club sin Premium no es lo
  -- que se prueba.
  set local session_replication_role = replica;
  insert into public.club_members (club_id, user_id, rol) values
    (A, U[1], 'admin'), (A, U[2], 'admin'),
    (B, U[3], 'admin'), (B, U[4], 'admin'), (B, U[5], 'admin'), (B, U[6], 'jugador'), (B, U[7], 'jugador')
  on conflict (club_id, user_id) do update set rol = excluded.rol;
  set local session_replication_role = origin;
  update public.profiles set notif_clubs = false where id = U[5];

  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, modalidad)
  values (A, B, U[1], 'negociacion', 'futbol7') returning id into c;
  insert into public.club_challenge_proposals (challenge_id, club_proponente_id, creada_por, fecha, duracion_min, direccion,
      cancha_nombre, comuna, region, latitud, longitud, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado)
  values (c, A, U[1], now() + interval '3 days', 60, 'Av. Arnés 267', 'Cancha', 'Ñuñoa', 'Región Metropolitana', -33.45, -70.60,
      'futbol7', 7, 'orden_llegada', 0, 'aprobada') returning id into p;
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales,
      cupos_disponibles, precio_cuota, estado, duracion_min, aprobacion, min_trust_score, club_local_id, club_visitante_id,
      challenge_id, challenge_proposal_id)
  values (U[1], 'r267', 'Ñuñoa', 'Cancha', -33.45, -70.66, now() + interval '3 days', 14, 14, 0, 'abierto', 60,
      'inmediata', 0, A, B, c, p) returning id into m;
  update public.club_challenges set estado = 'publicado', match_id = m where id = c;

  -- La nómina y la cola se siembran sin sus disparadores: acá se prueba a
  -- quién se avisa, no cómo se inscribe.
  set local session_replication_role = replica;
  delete from public.attendees where id_partido = m;
  insert into public.attendees (id_partido, id_jugador, estado, origen, club_id)
  values (m, U[2], 'inscrito', 'orden_llegada', A), (m, U[3], 'inscrito', 'orden_llegada', B),
         (m, U[5], 'inscrito', 'orden_llegada', B), (m, U[6], 'inscrito', 'orden_llegada', B);
  insert into public.match_waitlist (id_partido, id_jugador) values (m, U[1]), (m, U[4]), (m, U[7]);
  set local session_replication_role = origin;
  delete from public.notifications where user_id = any (U);

  perform set_config('request.jwt.claims', json_build_object('sub', U[1], 'role', 'authenticated')::text, true);
  set local role authenticated;
  j := public.cancelar_encuentro_club(c, 'Se inundó la cancha');
  reset role;
  if not coalesce((j->>'ok')::boolean, false) then raise exception 'no se pudo cancelar: %', j; end if;

  select array_agg(coalesce((select string_agg(n.type, '+' order by n.type) from public.notifications n where n.user_id = x), '-') order by i)
    into v from unnest(U) with ordinality t(x, i);
  insert into r267 values
    ('C1 rival admin inscrito: uno', v[3] = 'club_match_cancelled', v[3]),
    ('C2 rival admin en espera: uno', v[4] = 'club_match_cancelled', v[4]),
    ('C3 con clubes silenciado conserva el del partido', v[5] = 'club_match_cancelled+match_cancelled', v[5]),
    ('C4 jugador inscrito', v[6] = 'match_cancelled', v[6]),
    ('C5 jugador en espera', v[7] = 'match_cancelled', v[7]),
    ('C6 a quien cancela, nada', v[1] = '-', v[1]),
    ('C7 colega del que cancela: uno', v[2] = 'club_match_cancelled', v[2]),
    ('C8 anon no la ejecuta', not has_function_privilege('anon', 'public.cancelar_encuentro_club(uuid,text)', 'execute')
       and has_function_privilege('authenticated', 'public.cancelar_encuentro_club(uuid,text)', 'execute'), '');
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r267 order by caso;
do $$ begin
  if (select count(*) from r267) <> 8 or exists (select 1 from r267 where ok is not true) then
    raise exception 'arnés 267: hay casos en FALLA';
  end if;
end $$;

rollback;

-- Pruebas de la 289. Cada caso corre como la persona que lo hace
-- (`authenticated`). Termina en ROLLBACK.
begin;

create temp table r289 (caso text, ok boolean, detalle text) on commit drop;

create function pg_temp.intenta(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v_n int; v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql;
    get diagnostics v_n = row_count;
    v := 'ok:' || v_n;
  exception when others then v := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.llama(p_uid uuid, p_expr text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute 'select (' || p_expr || ')::jsonb' into v;
  exception when others then v := jsonb_build_object('ok', false, 'error', sqlstate || ' ' || sqlerrm);
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.persona() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't289-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r289 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;





-- La respuesta de una función, como esa persona y con ese nivel de sesión.
create function pg_temp.rpc(p_uid uuid, p_q text, p_aal text default 'aal1') returns text language plpgsql as $$
declare r text; v_d text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
  begin
    execute p_q into r; r := coalesce(r, 'null');
  exception when others then
    get stacked diagnostics v_d = pg_exception_detail;
    r := 'err:' || sqlerrm || '|' || coalesce(v_d, '');
  end;
  reset role; return r;
end $$;


do $$
declare
  v_admin uuid := pg_temp.persona(); v_cap uuid := pg_temp.persona(); v_j1 uuid := pg_temp.persona();
  v_j2 uuid := pg_temp.persona(); v_se_va uuid := pg_temp.persona(); v_ajeno uuid := pg_temp.persona();
  v_inv uuid := pg_temp.persona();
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); m uuid := gen_random_uuid(); m2 uuid := gen_random_uuid();
  v_ext uuid; v_viejo uuid; v_req uuid; v text; j jsonb; n int; ids uuid[]; ult uuid; vuelta int; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  set local session_replication_role = replica;
  insert into public.clubs (id, nombre, slug, created_by, plan, premium_hasta) values
    (a, 'A 289', 'a-289-' || left(a::text, 8), v_admin, 'premium', now() + interval '30 days'),
    (b, 'B 289', 'b-289-' || left(b::text, 8), v_ajeno, 'gratis', null);
  insert into public.club_members (club_id, user_id, rol) values
    (a, v_admin, 'admin'), (a, v_cap, 'capitan'), (a, v_j1, 'jugador'), (a, v_j2, 'jugador'), (a, v_se_va, 'jugador'), (b, v_ajeno, 'admin');
  -- m y m2 (sin marcador) más 60 confirmados y 25 días de historia.
  insert into public.matches (id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud, hora, duracion_min,
      cupos_totales, cupos_disponibles, estado, club_local_id, club_visitante_id, cupos_por_club, metodo_inscripcion, challenge_proposal_id)
  select x.id, v_admin, 'A vs B 289', 'Providencia', 'Región Metropolitana de Santiago', 'Cancha', -33.42, -70.61, x.hora, 90,
      14, 14, 'finalizado', a, b, 7, 'orden_llegada', gen_random_uuid()
    from (select m as id, now() - interval '3 hours' as hora union all select m2, now() - interval '5 hours'
          union all select gen_random_uuid(), now() - make_interval(days => 1 + (g / 2)) from generate_series(1, 60) g) x;
  insert into public.club_match_results (challenge_id, match_id, club_local_id, club_visitante_id, goles_local, goles_visitante,
      club_proponente_id, estado)
  select gen_random_uuid(), id, a, b, 1, 3, a, 'confirmado' from public.matches where club_local_id = a and id <> m2;
  insert into public.attendees (id_partido, id_jugador, estado, club_id, origen) values (m, v_j1, 'inscrito', a, 'orden_llegada');
  set local session_replication_role = origin;

  -- ── 135 ──
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 2)), '{"pagador_id": null}'));
  perform pg_temp.caso('135 no más goles que el marcador', v like 'err:%goles a favor%', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 0, 'asistencias', 2)), '{"pagador_id": null}'));
  perform pg_temp.caso('135 ni más asistencias', v like 'err:%asistencias%', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, false, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 0), jsonb_build_object('user_id', v_j2, 'goles', 9, 'asistio', false)),
    '{"pagador_id": null}'));
  perform pg_temp.caso('135 menos goles y quien no fue no suman', v = 'ok:1', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, false, %L)', m2, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 5)), '{"pagador_id": null}'));
  perform pg_temp.caso('135 sin marcador confirmado no hay tope', v = 'ok:1', v);

  -- ── 136 y 137 ── el que pagó no estaba inscrito y después se va.
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 1, 'pago', 'debe'), jsonb_build_object('user_id', v_se_va)),
    jsonb_build_object('pagador_id', v_se_va, 'monto_por_persona', 4000)));
  perform pg_temp.caso('137 se suma a un integrante sin inscribirse', v = 'ok:1', v);
  insert into public.club_partidos_externos (club_id, rival_nombre, jugado_el, goles_a_favor, goles_en_contra, creado_por, creado_at)
    values (a, 'Rival', hoy - 200, 3, 1, v_cap, now() - interval '199 days') returning id into v_ext;
  insert into public.club_partido_externo_jugadores (partido_id, user_id, goles, asistencias, amarillas, rojas, mvp)
    values (v_ext, v_j1, 1, 0, 0, 0, false), (v_ext, v_se_va, 2, 0, 0, 0, true);
  delete from public.club_members where club_id = a and user_id = v_se_va;
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 0, 'pago', 'debe'), jsonb_build_object('user_id', v_se_va)),
    jsonb_build_object('pagador_id', v_se_va, 'monto_por_persona', 4000)));
  perform pg_temp.caso('136 se corrige aunque quien pagó ya no esté', v = 'ok:1', v);
  perform pg_temp.caso('136 y la deuda sigue', exists (select 1 from public.club_nominas nn join public.club_nomina_jugadores jj using (match_id, club_id)
    where nn.match_id = m and nn.pagador_id = v_se_va and nn.monto_por_persona = 4000 and jj.user_id = v_j1 and jj.pago = 'debe'));
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_j1)), jsonb_build_object('pagador_id', v_ajeno, 'monto_por_persona', 4000)));
  perform pg_temp.caso('136 un ajeno no puede figurar como quien pagó', v like 'err:%del club%', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_nomina_final(%L, %L, %L, true, %L)', m, a,
    jsonb_build_array(jsonb_build_object('user_id', v_ajeno)), '{"pagador_id": null}'));
  perform pg_temp.caso('136 ni entrar a la nómina', v like 'err:%no es del club%', v);

  -- ── 138 y 142 ──
  v := pg_temp.intenta(v_cap, format('select public.guardar_partido_externo(%L, %L, %L, %L)', a, v_ext,
    jsonb_build_object('rival_nombre', 'Rival bien escrito', 'jugado_el', hoy - 200, 'goles_a_favor', 3, 'goles_en_contra', 1),
    jsonb_build_array(jsonb_build_object('user_id', v_j1, 'goles', 1), jsonb_build_object('user_id', v_se_va, 'goles', 2, 'mvp', true))));
  perform pg_temp.caso('142 y 138 se corrige un partido de 200 días con quien se fue', v = 'ok:1', v);
  perform pg_temp.caso('138 conserva las dos filas', (select count(*) = 2 and sum(goles) = 3 from public.club_partido_externo_jugadores where partido_id = v_ext));
  v := pg_temp.intenta(v_cap, format('select public.guardar_partido_externo(%L, %L, %L, %L)', a, v_ext,
    jsonb_build_object('rival_nombre', 'Rival', 'jugado_el', hoy - 201, 'goles_a_favor', 3, 'goles_en_contra', 1),
    jsonb_build_array(jsonb_build_object('user_id', v_j1))));
  perform pg_temp.caso('142 mover la fecha sí respeta los 180 días', v like 'err:%180%', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_partido_externo(%L, null, %L, %L)', a,
    jsonb_build_object('rival_nombre', 'Rival', 'jugado_el', hoy - 200, 'goles_a_favor', 3, 'goles_en_contra', 1),
    jsonb_build_array(jsonb_build_object('user_id', v_j1))));
  perform pg_temp.caso('142 y uno nuevo también', v like 'err:%180%', v);
  v := pg_temp.intenta(v_cap, format('select public.guardar_partido_externo(%L, null, %L, %L)', a,
    jsonb_build_object('rival_nombre', 'Rival', 'jugado_el', hoy, 'goles_a_favor', 3, 'goles_en_contra', 1),
    jsonb_build_array(jsonb_build_object('user_id', v_se_va))));
  perform pg_temp.caso('138 en uno nuevo no va quien ya no está', v like 'err:%integrantes%', v);

  -- ── 142: las listas enteras ──
  insert into public.club_partidos_externos (club_id, rival_nombre, jugado_el, goles_a_favor, goles_en_contra, creado_por, creado_at)
    select a, 'R' || g, hoy - g, 0, 0, v_cap, now() - interval '30 days' from generate_series(1, 34) g;
  j := pg_temp.llama(v_j1, format('public.estadisticas_club_premium(%L)', a));
  perform pg_temp.caso('142 primera parte como siempre', jsonb_array_length(j -> 'partidos') = 20 and jsonb_array_length(j -> 'externos') = 30
    and (j ->> 'partidos_total')::int = 62 and (j ->> 'externos_total')::int = 35, left(j::text, 200));
  select count(distinct x ->> 'match_id') into n from generate_series(0, 60, 20) g,
    lateral jsonb_array_elements(pg_temp.llama(v_j1, format('public.partidos_de_estadisticas(%L, false, %s)', a, g))) x;
  perform pg_temp.caso('142 los 62 de la app', n = 62, n::text);
  select count(distinct x ->> 'id') into n from generate_series(0, 30, 30) g,
    lateral jsonb_array_elements(pg_temp.llama(v_j1, format('public.partidos_de_estadisticas(%L, true, %s)', a, g))) x;
  perform pg_temp.caso('142 los 35 de afuera', n = 35, n::text);
  v := pg_temp.rpc(v_ajeno, format('select public.partidos_de_estadisticas(%L, true, 0)', a));
  perform pg_temp.caso('142 sólo para integrantes', v like 'err:No eres integrante%', v);

  -- ── 150 ──
  ids := '{}'; ult := null;
  for vuelta in 1..5 loop
    v := pg_temp.rpc(v_j1, format('select string_agg(match_id::text, %L order by rn) from (select match_id, row_number() over () rn from public.historial_club(%L, 25, %L)) x', ',', a, ult));
    exit when v = 'null' or v like 'err:%';
    ids := ids || string_to_array(v, ',')::uuid[]; ult := ids[array_length(ids, 1)];
  end loop;
  perform pg_temp.caso('150 el historial se recorre entero y sin repetir',
    array_length(ids, 1) = 61 and (select count(distinct x) from unnest(ids) x) = 61, coalesce(array_length(ids, 1), 0) || ' ' || left(v, 80));
  v := pg_temp.rpc(v_j1, format('select count(*) from public.historial_club(p_club_id => %L, p_limit => 50)', a));
  perform pg_temp.caso('150 como la llaman las apps instaladas', v = '50', v);
  perform pg_temp.caso('150 nada para anon', not has_function_privilege('anon', 'public.historial_club(uuid, integer, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.partidos_de_estadisticas(uuid, boolean, integer)', 'execute'));

  -- ── 143 ──
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo) values (a, v_j1, 'invite', true), (a, v_j2, 'invite', false);
  v := pg_temp.intenta(v_j1, format('insert into public.club_join_requests (club_id, user_id, tipo) values (%L, %L, %L)', a, v_inv, 'invitacion'));
  select id into v_req from public.club_join_requests where club_id = a and user_id = v_inv;
  perform pg_temp.caso('143 la invitación llega con su aviso', exists (select 1 from public.notifications where user_id = v_inv and type = 'club_invite'), v);
  v := pg_temp.intenta(v_j2, format('delete from public.club_join_requests where id = %L', v_req));
  perform pg_temp.caso('143 sin el permiso no se retira', v = 'ok:0', v);
  v := pg_temp.intenta(v_j1, format('delete from public.club_join_requests where id = %L', v_req));
  perform pg_temp.caso('143 quien puede invitar la retira', v = 'ok:1', v);
  perform pg_temp.caso('143 y se va su aviso', not exists (select 1 from public.notifications where user_id = v_inv and type = 'club_invite'));
  v := pg_temp.intenta(v_j1, format('insert into public.club_join_requests (club_id, user_id, tipo) values (%L, %L, %L)', a, v_inv, 'invitacion'));
  perform pg_temp.caso('143 y se puede volver a invitar', v = 'ok:1', v);
  insert into public.club_join_requests (club_id, user_id, tipo) values (a, v_ajeno, 'solicitud') returning id into v_req;
  v := pg_temp.intenta(v_j1, format('delete from public.club_join_requests where id = %L', v_req));
  perform pg_temp.caso('143 una solicitud ajena no se toca', v = 'ok:0', v);
end $$;

select caso, case when ok then 'ok' else 'FALLA' end as estado, detalle from r289 order by ok, caso;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r289;
  if n > 0 then raise exception '289: % de % casos fallan', n, t; end if;
  raise notice '289: % casos pasan', t;
end $$;

rollback;

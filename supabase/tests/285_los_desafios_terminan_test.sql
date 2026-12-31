-- 285: los desafíos siempre terminan en algo. Propuestas sin respuesta,
-- partidos sin marcador, pausa, tablero abierto y avisos del resultado, con el
-- rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r285 (caso text, ok boolean, detalle text) on commit drop;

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
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't285-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r285 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;



create function pg_temp.club(p_admin uuid, p_nombre text) returns uuid language plpgsql as $$
declare c uuid := gen_random_uuid();
begin
  insert into public.clubs (id, nombre, slug, created_by) values (c, p_nombre || ' ' || left(c::text, 6), 'c285-' || left(c::text, 12), p_admin);
  insert into public.club_members (club_id, user_id, rol) values (c, p_admin, 'admin') on conflict do nothing;
  return c;
end $$;
create function pg_temp.desafio(a uuid, b uuid, p_admin uuid, p_estado text) returns uuid language sql as $$
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado, negociacion_vence_at)
  values (a, b, p_admin, p_estado, now() + interval '3 days') returning id $$;
create function pg_temp.propuesta(p_ch uuid, p_club uuid, p_admin uuid, p_fecha timestamptz, p_juega boolean default false) returns uuid language sql as $$
  insert into public.club_challenge_proposals (challenge_id, club_proponente_id, creada_por, fecha, duracion_min, direccion, cancha_nombre,
    comuna, region, latitud, longitud, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado, proponente_juega)
  values (p_ch, p_club, p_admin, p_fecha, 90, 'Calle Ficticia 1', 'Cancha ficticia', 'Ñuñoa', 'Región Metropolitana de Santiago',
    -33.45, -70.6, 'futbol7', 7, 'orden_llegada', 0, 'pendiente', p_juega) returning id $$;
-- Un encuentro publicado cuyo partido empezó hace `p_hace`.
create function pg_temp.jugado(a uuid, b uuid, p_admin uuid, p_hace interval) returns uuid language plpgsql as $$
declare ch uuid; pr uuid; m uuid;
begin
  ch := pg_temp.desafio(a, b, p_admin, 'esperando_resultado');
  pr := pg_temp.propuesta(ch, a, p_admin, now() - p_hace);
  update public.club_challenge_proposals set estado = 'aprobada' where id = pr;
  insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min,
    cupos_totales, cupos_disponibles, cupos_por_club, challenge_proposal_id, challenge_id, club_local_id, club_visitante_id, metodo_inscripcion)
  values (p_admin, 'Arnés 285', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.6,
    now() + (random() * 1000 + 200) * interval '1 day', 90, 14, 14, 7, pr, ch, a, b, 'orden_llegada') returning id into m;
  update public.matches set hora = now() - p_hace where id = m;
  update public.club_challenges set match_id = m where id = ch;
  insert into public.club_challenge_events (challenge_id, tipo, created_at) values (ch, 'esperando_resultado', now() - p_hace + interval '90 minutes');
  return ch;
end $$;
create function pg_temp.est(p_ch uuid) returns text language sql as $$ select estado from public.club_challenges where id = p_ch $$;
create function pg_temp.avisos(p_uid uuid, p_tipo text, p_ch uuid) returns int language sql as
$$ select count(*)::int from public.notifications where user_id = p_uid and type = p_tipo and data ->> 'challengeId' = p_ch::text $$;

do $$
declare
  p uuid[]; a uuid; b uuid; ch uuid; pr uuid; r text; j jsonb; o uuid; rs uuid; rev uuid; m uuid;
begin
  select array_agg(pg_temp.persona()) into p from generate_series(1, 6);
  update public.profiles set edad = 30, onboarding_completed = true where id = any(p);
  a := pg_temp.club(p[1], 'Club A 285'); b := pg_temp.club(p[2], 'Club B 285');
  insert into public.club_members (club_id, user_id, rol) values (b, p[3], 'capitan'), (b, p[4], 'jugador');
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo) values (b, p[3], 'results', true);

  -- ── 81 ──
  ch := pg_temp.desafio(a, b, p[1], 'esperando_aprobacion'); pr := pg_temp.propuesta(ch, a, p[1], now() + interval '1 day');
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('81 con la fecha por delante sigue', pg_temp.est(ch) = 'esperando_aprobacion');
  r := pg_temp.intenta(p[2], format('select public.retirar_propuesta(%L)', pr));
  perform pg_temp.caso('81 el rival no la retira', r like 'err:42501%', r);
  r := pg_temp.intenta(p[1], format('select public.retirar_propuesta(%L)', pr));
  perform pg_temp.caso('81 quien la envió sí', r like 'ok%' and pg_temp.est(ch) = 'negociacion'
    and (select estado = 'caducada' from public.club_challenge_proposals where id = pr) and pg_temp.avisos(p[2], 'club_challenge_proposal_rejected', ch) = 1, r);
  r := pg_temp.intenta(p[1], format('select public.retirar_propuesta(%L)', pr));
  perform pg_temp.caso('81 dos veces no', r like 'err:23514%', r);
  update public.club_challenge_proposals set estado = 'caducada' where challenge_id = ch;
  update public.club_challenges set estado = 'esperando_aprobacion' where id = ch; pr := pg_temp.propuesta(ch, a, p[1], now() - interval '1 hour');
  perform public.procesar_vencimientos_desafios(); perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('81 pasada la fecha se cierra y avisa una vez', pg_temp.est(ch) = 'sin_acuerdo'
    and pg_temp.avisos(p[1], 'club_challenge_closed', ch) = 1 and pg_temp.avisos(p[2], 'club_challenge_closed', ch) = 1);

  -- ── 82 y 88 ──
  update public.club_challenges set estado = 'cancelado' where club_retador_id in (a, b) and estado not in ('finalizado', 'sin_acuerdo', 'expirado');
  ch := pg_temp.jugado(a, b, p[1], interval '4 days');
  perform pg_temp.caso('81 y los mismos clubes pueden otro', ch is not null);
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('82 al cuarto día nada', pg_temp.est(ch) = 'esperando_resultado' and pg_temp.avisos(p[1], 'club_resultado_propuesto', ch) = 0);
  update public.matches set hora = now() - interval '40 days' where challenge_id = ch;
  update public.club_challenge_events set created_at = now() - interval '40 days' where challenge_id = ch;
  perform public.procesar_vencimientos_desafios(); perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('82 primero avisa, aunque lleve 40 días', pg_temp.est(ch) = 'esperando_resultado' and pg_temp.avisos(p[1], 'club_resultado_propuesto', ch) = 1);
  perform pg_temp.caso('88 el aviso llega a quien tiene el permiso', pg_temp.avisos(p[3], 'club_resultado_propuesto', ch) = 1 and pg_temp.avisos(p[4], 'club_resultado_propuesto', ch) = 0);
  j := pg_temp.llama(p[1], format('public.proponer_resultado(%L, 3, 1)', ch));
  perform pg_temp.caso('88 y también el marcador por confirmar', j ->> 'ok' = 'true' and pg_temp.avisos(p[3], 'club_resultado_propuesto', ch) = 2 and pg_temp.avisos(p[2], 'club_resultado_propuesto', ch) = 2, j::text);
  update public.club_challenge_events set created_at = now() - interval '3 days' where challenge_id = ch and tipo = 'aviso_de_cierre';
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('82 un marcador recién propuesto da tiempo', pg_temp.est(ch) = 'esperando_resultado');
  update public.club_match_results set created_at = now() - interval '3 days' where challenge_id = ch;
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('82 después se cierra sin resultado', pg_temp.est(ch) = 'finalizado'
    and not exists (select 1 from public.club_match_results where challenge_id = ch and estado <> 'rechazado')
    and pg_temp.avisos(p[2], 'club_challenge_closed', ch) = 1);
  update public.club_challenges set estado = 'cancelado' where club_retador_id in (a, b) and estado not in ('finalizado', 'sin_acuerdo', 'expirado');
  ch := pg_temp.jugado(a, b, p[1], interval '10 days');
  insert into public.club_challenge_events (challenge_id, tipo, created_at) values (ch, 'aviso_de_cierre', now() - interval '4 days'), (ch, 'resultado_reabierto', now() - interval '1 day');
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('82 lo que reabre la moderación parte de nuevo', pg_temp.est(ch) = 'esperando_resultado');
  update public.matches set hora = now() - interval '3 hours' where challenge_id = ch;
  j := pg_temp.llama(p[1], format('public.reportar_incomparecencia(%L, ''No llegaron'')', ch));
  j := pg_temp.llama(p[2], format('public.solicitar_revision_sancion(%L, ''Sí llegamos'', %L)', ch, j ->> 'sancionId'));
  perform pg_temp.caso('82 con revisión queda congelado', pg_temp.est(ch) = 'bloqueado_sancion', j::text);
  select id into rev from public.club_sanction_reviews where challenge_id = ch;
  perform public.resolver_revision_sancion(rev, 'mantener', null);
  perform pg_temp.caso('82 confirmada la incomparecencia se cierra', pg_temp.est(ch) = 'finalizado');
  delete from public.club_sanctions where club_id = b;

  -- ── 83 ──
  update public.club_challenges set estado = 'cancelado' where club_retador_id in (a, b) and estado not in ('finalizado', 'sin_acuerdo', 'expirado');
  ch := pg_temp.desafio(a, b, p[1], 'esperando_aprobacion'); pr := pg_temp.propuesta(ch, a, p[1], now() + interval '9 days', true);
  update public.club_members set congelado = true where club_id = a and user_id = p[1];
  r := pg_temp.intenta(p[2], format('select public.aprobar_propuesta(%L, false)', pr));
  perform pg_temp.caso('83 la pausa no impide publicar', r like 'ok%' and pg_temp.est(ch) = 'publicado', r);
  perform pg_temp.caso('83 y se le avisa', exists (select 1 from public.notifications where user_id = p[1] and type = 'club_match_reserva_omitida' and body like '%en pausa%'));
  update public.club_members set congelado = false where club_id = a and user_id = p[1];
  update public.club_challenges set estado = 'cancelado' where id = ch;

  -- ── 84 ──
  ch := pg_temp.desafio(a, b, p[1], 'pendiente'); update public.club_challenges set created_at = now() - interval '8 days' where id = ch;
  r := pg_temp.intenta(p[4], 'select public.expire_old_challenges()');
  perform pg_temp.caso('84 vence con aviso y evento', pg_temp.est(ch) = 'expirado' and pg_temp.avisos(p[1], 'club_challenge_closed', ch) = 1
    and exists (select 1 from public.club_challenge_events where challenge_id = ch and tipo = 'expirado'), r);

  -- ── 86 y 87 ──
  insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta) values (b, p[2], 'futbol7', now() + interval '3 days') returning id into o;
  insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por) values (o, a, p[1]) returning id into rs;
  r := pg_temp.intenta(p[2], format('update public.club_open_challenges set mensaje = ''Hola'', fecha_propuesta = fecha_propuesta where id = %L', o));
  perform pg_temp.caso('86 cambiar el mensaje no molesta', r = 'ok:1' and (select estado = 'pendiente' from public.club_open_challenge_responses where id = rs), r);
  r := pg_temp.intenta(p[2], format('update public.club_open_challenges set modalidad = ''futbol11'', fecha_propuesta = now() + interval ''30 days'' where id = %L', o));
  perform pg_temp.caso('86 cambiar el partido pide confirmar', r = 'ok:1' and (select estado = 'retirada' from public.club_open_challenge_responses where id = rs)
    and exists (select 1 from public.notifications where user_id = p[1] and title like '%cambió el partido%' and body like '%fútbol 11%'), r);
  r := pg_temp.intenta(p[1], format('update public.club_open_challenge_responses set estado = ''pendiente'' where id = %L', rs));
  perform pg_temp.caso('86 y se puede volver a responder', r = 'ok:1', r);
  update public.club_open_challenges set fecha_propuesta = now() - interval '1 hour' where id = o;
  update public.club_open_challenge_responses set estado = 'pendiente' where id = rs;
  r := pg_temp.intenta(p[2], format('select public.aceptar_respuesta_desafio_abierto(%L)', rs));
  perform pg_temp.caso('87 con la fecha pasada no se acepta', r like 'err:23514%fecha%', r);
  perform public.procesar_vencimientos_desafios();
  perform pg_temp.caso('87 y la publicación vence', (select estado = 'expirado' from public.club_open_challenges where id = o));
  insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta) values (b, p[2], 'futbol7', now() + interval '3 days') returning id into o;
  insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por) values (o, a, p[1]) returning id into rs;
  r := pg_temp.intenta(p[2], format('select public.aceptar_respuesta_desafio_abierto(%L)', rs));
  perform pg_temp.caso('87 con la fecha por delante sí', r like 'ok%', r);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r285 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r285;
  if n > 0 then raise exception '285: % de % casos fallan', n, t; end if;
  raise notice '285: % casos pasan', t;
end $$;

rollback;

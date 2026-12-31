-- 282: el club que se va no se lleva lo de los demás; quien sale o queda en
-- pausa deja sus partidos; el heredero queda activo; quién quita admins.
-- Cada escritura va con el rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r282 (caso text, ok boolean, detalle text) on commit drop;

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

create function pg_temp.encuentro(p_a uuid, p_b uuid, p_admin uuid, p_hora timestamptz, p_estado text, p_metodo text,
  out d uuid, out m uuid) language plpgsql as $$
declare pr uuid := gen_random_uuid();
begin
  d := gen_random_uuid(); m := gen_random_uuid();
  insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por, estado) values (d, p_a, p_b, p_admin, p_estado);
  insert into public.club_challenge_proposals (id, challenge_id, club_proponente_id, creada_por, fecha, duracion_min,
      direccion, cancha_nombre, comuna, region, latitud, longitud, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado)
    values (pr, d, p_a, p_admin, now() + interval '9 days', 90, 'Calle Uno 1', 'Cancha Uno', 'Ñuñoa',
      'Región Metropolitana de Santiago', -33.45, -70.6, 'futbol7', 7, p_metodo, 0, 'aprobada');
  insert into public.matches (id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud, hora, duracion_min,
      cupos_totales, cupos_disponibles, estado, challenge_proposal_id, challenge_id, club_local_id, club_visitante_id,
      cupos_por_club, metodo_inscripcion, ubicacion_aproximada, modalidad)
    values (m, p_admin, 'Encuentro 282', 'Ñuñoa', 'Región Metropolitana de Santiago', 'Cancha Uno', -33.45, -70.6,
      now() + interval '9 days', 90, 14, 14, 'abierto', pr, d, p_a, p_b, 7, p_metodo, true, 'futbol7');
  update public.club_challenges set match_id = m where id = d;
  update public.matches set hora = p_hora where id = m;
end $$;

create function pg_temp.persona() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't282-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.club(p_nombre text, p_admin uuid) returns uuid language plpgsql as $$
declare c uuid := gen_random_uuid();
begin
  insert into public.clubs (id, nombre, slug, created_by, comuna, foto_url)
    values (c, p_nombre, 'x282-' || c, p_admin, 'Ñuñoa', null);
  insert into public.club_members (club_id, user_id, rol, joined_at) values (c, p_admin, 'admin', now() - interval '9 days');
  return c;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r282 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;

create function pg_temp.hay(p_uid uuid, p_tipo text) returns int language sql as
$$ select count(*)::int from public.notifications where user_id = p_uid and type = p_tipo $$;

do $$
declare
  a uuid := pg_temp.persona(); b uuid := pg_temp.persona(); j1 uuid := pg_temp.persona(); j2 uuid := pg_temp.persona();
  s uuid := pg_temp.persona(); u uuid := pg_temp.persona(); w uuid := pg_temp.persona(); x uuid := pg_temp.persona();
  y uuid := pg_temp.persona(); z uuid := pg_temp.persona(); p uuid := pg_temp.persona(); q uuid := pg_temp.persona();
  ca uuid; cb uuid; cs uuid; cu uuid; cv uuid; cw uuid; cx uuid; cy uuid;
  d_viejo uuid; m_viejo uuid; d_vivo uuid; m_vivo uuid; d_pend uuid := gen_random_uuid(); d uuid; m uuid;
  r text; j jsonb; n int; t text; dos uuid;
begin
  -- ── Un club con historia y con un partido por venir ──
  ca := pg_temp.club('Club Uno 282', a); cb := pg_temp.club('Club Dos 282', b);
  insert into public.club_members (club_id, user_id, rol) values (ca, j1, 'jugador'), (cb, j2, 'jugador');
  select e.d, e.m into d_viejo, m_viejo from pg_temp.encuentro(ca, cb, a, now() - interval '3 days', 'finalizado', 'orden_llegada') e;
  update public.matches set estado = 'finalizado' where id = m_viejo;
  insert into public.club_match_results (match_id, challenge_id, club_local_id, club_visitante_id, goles_local, goles_visitante, estado, propuesto_por, club_proponente_id)
    values (m_viejo, d_viejo, ca, cb, 1, 4, 'confirmado', a, ca);
  select e.d, e.m into d_vivo, m_vivo from pg_temp.encuentro(cb, ca, b, now() + interval '3 days', 'publicado', 'orden_llegada') e;
  insert into public.attendees (id_partido, id_jugador, club_id, estado, origen) values (m_vivo, j2, cb, 'inscrito', 'orden_llegada'), (m_vivo, j1, ca, 'inscrito', 'orden_llegada');
  delete from public.notifications where user_id in (a, b, j1, j2);

  r := pg_temp.llama(j1, format('public.delete_club_as_admin(%L)', ca))::text;
  perform pg_temp.caso('36 un jugador no lo elimina', exists (select 1 from public.clubs where id = ca and nombre = 'Club Uno 282'), r);

  r := pg_temp.llama(a, format('public.delete_club_as_admin(%L)', ca))::text;
  select nombre into t from public.clubs where id = ca;
  perform pg_temp.caso('38 queda como Club eliminado', t = 'Club eliminado', coalesce(t, 'no existe') || ' ' || r);
  perform pg_temp.caso('38 sin integrantes', not exists (select 1 from public.club_members where club_id = ca));
  perform pg_temp.caso('38 el resultado sigue', exists (select 1 from public.club_match_results where match_id = m_viejo));
  select count(*) into n from public.club_challenges where id in (d_viejo, d_vivo);
  perform pg_temp.caso('38 los desafíos siguen', n = 2, n::text);
  j := pg_temp.llama(b, format('(select jsonb_agg(h) from public.historial_club(%L, 50) h)', cb));
  perform pg_temp.caso('38 y el rival lo ve en su historial', j::text like '%Club eliminado%', j::text);
  select estado into t from public.matches where id = m_vivo;
  perform pg_temp.caso('37 el partido por venir se canceló', t = 'cancelado', t);
  select estado into t from public.club_challenges where id = d_vivo;
  perform pg_temp.caso('37 y su desafío', t = 'cancelado', t);
  select estado into t from public.matches where id = m_viejo;
  perform pg_temp.caso('37 el jugado no se tocó', t = 'finalizado', t);
  perform pg_temp.caso('37 el admin rival recibe un aviso', pg_temp.hay(b, 'club_match_cancelled') = 1 and pg_temp.hay(b, 'match_cancelled') = 0);
  perform pg_temp.caso('37 el jugador rival también', pg_temp.hay(j2, 'match_cancelled') = 1);
  perform pg_temp.caso('37 el partido no quedó abierto a otros', exists (select 1 from public.matches where id = m_vivo and challenge_proposal_id is not null));
  j := pg_temp.llama(x, format('(select to_jsonb(count(*)) from public.clubs where id = %L)', ca));
  perform pg_temp.caso('38 fuera de las búsquedas', j::text = '0', j::text);
  j := pg_temp.llama(b, format('(select to_jsonb(count(*)) from public.clubs where id = %L)', ca));
  perform pg_temp.caso('38 su rival sí puede nombrarlo', j::text = '1', j::text);
  r := pg_temp.intenta(b, format('insert into public.club_challenges (club_retador_id, club_retado_id, creado_por) values (%L,%L,%L)', cb, ca, b));
  perform pg_temp.caso('38 y no se lo desafía', r like 'err:%', r);
  perform pg_temp.caso('43 sus archivos quedan por limpiar', exists (select 1 from public.clubes_por_limpiar where club_id = ca and pedido_por = a));
  j := pg_temp.llama(a, format('to_jsonb(public._puedo_limpiar_club(%L))', ca));
  perform pg_temp.caso('43 los borra quien lo cerró', j::text = 'true', j::text);
  j := pg_temp.llama(b, format('to_jsonb(public._puedo_limpiar_club(%L))', ca));
  perform pg_temp.caso('43 y nadie más', j::text = 'false', j::text);

  -- ── Sin historia se borra, y el nombre vuelve a estar libre ──
  cu := pg_temp.club('Club Uno 282', u);
  perform pg_temp.caso('38 el nombre queda libre', cu is not null);
  r := pg_temp.intenta(u, format('delete from public.club_members where club_id = %L and user_id = %L', cu, u));
  perform pg_temp.caso('36 sin historia se borra', not exists (select 1 from public.clubs where id = cu), r);

  -- ── La última persona sale de un club con historia ──
  cv := pg_temp.club('Club Tres 282', u);
  insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por) values (d_pend, cv, cb, u);
  r := pg_temp.intenta(u, format('delete from public.club_members where club_id = %L and user_id = %L', cv, u));
  select nombre into t from public.clubs where id = cv;
  perform pg_temp.caso('36 al vaciarse queda archivado', r = 'ok:1' and t = 'Club eliminado', r || ' ' || coalesce(t, '-'));
  select estado into t from public.club_challenges where id = d_pend;
  perform pg_temp.caso('36 y su desafío se cierra', t = 'cancelado' and pg_temp.hay(b, 'club_challenge_closed') = 1, t);

  -- ── Sanción vigente ──
  cs := pg_temp.club('Club Cuatro 282', s);
  insert into public.club_sanctions (club_id, motivo, fin_at) values (cs, 'Prueba', now() + interval '5 days');
  j := pg_temp.llama(s, format('public.delete_club_as_admin(%L)', cs));
  perform pg_temp.caso('40 con sanción no se elimina', j::text like '%sanción vigente hasta%', j::text);
  r := pg_temp.intenta(s, format('delete from public.club_members where club_id = %L and user_id = %L', cs, s));
  perform pg_temp.caso('40 ni se vacía', r like '%sanción vigente hasta%', r);
  r := pg_temp.intenta(s, format('delete from public.clubs where id = %L', cs));
  perform pg_temp.caso('40 ni se borra directo', r not like 'ok:1%' and exists (select 1 from public.clubs where id = cs), r);
  r := pg_temp.intenta(s, 'select public.delete_my_account()');
  select nombre into t from public.clubs where id = cs;
  perform pg_temp.caso('40 la cuenta sí se borra', not exists (select 1 from auth.users where id = s), r);
  perform pg_temp.caso('40 y la sanción queda', t = 'Club eliminado' and exists (select 1 from public.club_sanctions where club_id = cs), t);

  -- ── Salir, ser sacado o quedar en pausa suelta el cupo ──
  cw := pg_temp.club('Club Cinco 282', w); cx := pg_temp.club('Club Seis 282', x);
  insert into public.club_members (club_id, user_id, rol) values (cw, y, 'jugador'), (cw, z, 'jugador'), (cw, p, 'jugador'), (cw, q, 'jugador');
  select e.d, e.m into d, m from pg_temp.encuentro(cw, cx, w, now() + interval '4 days', 'publicado', 'orden_llegada') e;
  insert into public.attendees (id_partido, id_jugador, club_id, estado, origen) values
    (m, y, cw, 'inscrito', 'orden_llegada'), (m, z, cw, 'inscrito', 'orden_llegada'), (m, p, cw, 'inscrito', 'orden_llegada'), (m, q, cw, 'pendiente', 'postulacion');
  update public.matches set cupos_disponibles = 0, estado = 'lleno' where id = m;
  r := pg_temp.intenta(y, format('delete from public.club_members where club_id = %L and user_id = %L', cw, y));
  select cupos_disponibles, estado into n, t from public.matches where id = m;
  perform pg_temp.caso('39 al salir devuelve el cupo', n = 1 and t = 'abierto' and not exists (select 1 from public.attendees where id_partido = m and id_jugador = y), r || ' ' || n || ' ' || t);
  r := pg_temp.intenta(w, format('delete from public.club_members where club_id = %L and user_id = %L', cw, z));
  select cupos_disponibles into n from public.matches where id = m;
  perform pg_temp.caso('39 al ser sacado también', n = 2, r || ' ' || n);
  update public.club_members set congelado = true, congelado_at = now() where club_id = cw and user_id = p;
  select cupos_disponibles into n from public.matches where id = m;
  perform pg_temp.caso('39 y en pausa', n = 3 and not exists (select 1 from public.attendees where id_partido = m and id_jugador = p), n::text);
  delete from public.club_members where club_id = cw and user_id = q;
  select cupos_disponibles into n from public.matches where id = m;
  perform pg_temp.caso('39 una postulación no tenía cupo', n = 3 and not exists (select 1 from public.attendees where id_partido = m and id_jugador = q), n::text);

  -- ── Permisos en pausa ──
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo) values (cw, p, 'editClub', true)
    on conflict do nothing;
  -- La baja anterior liberó un cupo y `pausa_cupo_liberado` lo reactivó.
  update public.club_members set congelado = true, congelado_at = now() where club_id = cw and user_id = p;
  perform pg_temp.caso('42 en pausa no ejerce permisos', not public.tiene_permiso_de_club(cw, p, 'editClub'));
  update public.club_members set congelado = false, congelado_at = null where club_id = cw and user_id = p;
  perform pg_temp.caso('42 activo sí', public.tiene_permiso_de_club(cw, p, 'editClub'));

  -- ── Quién quita administradores ──
  cy := pg_temp.club('Club Siete 282', a);
  insert into public.club_members (club_id, user_id, rol, joined_at) values (cy, b, 'admin', now() - interval '5 days');
  r := pg_temp.intenta(b, format('update public.club_members set rol = ''jugador'' where club_id = %L and user_id = %L', cy, a));
  perform pg_temp.caso('44 el otro admin no quita a quien lo creó', exists (select 1 from public.club_members where club_id = cy and user_id = a and rol = 'admin'), r);
  dos := pg_temp.persona();
  update public.clubs set created_by = null, plan = 'premium' where id = cy;
  insert into public.club_members (club_id, user_id, rol, joined_at) values (cy, dos, 'admin', now() - interval '1 day');
  r := pg_temp.intenta(dos, format('update public.club_members set rol = ''jugador'' where club_id = %L and user_id = %L', cy, b));
  perform pg_temp.caso('44 el admin nuevo tampoco', exists (select 1 from public.club_members where club_id = cy and user_id = b and rol = 'admin'), r);
  r := pg_temp.intenta(a, format('update public.club_members set rol = ''jugador'' where club_id = %L and user_id = %L', cy, dos));
  perform pg_temp.caso('44 sin creador, el más antiguo puede', exists (select 1 from public.club_members where club_id = cy and user_id = dos and rol = 'jugador'), r);

  -- ── Quien hereda queda activo ──
  delete from public.club_members where club_id = cw and user_id in (p, q);
  insert into public.club_members (club_id, user_id, rol, joined_at) values (cw, y, 'jugador', now() - interval '8 days'), (cw, z, 'jugador', now() - interval '1 day');
  update public.club_members set congelado = true, congelado_at = now() where club_id = cw and user_id = y;
  r := pg_temp.intenta(w, 'select public.delete_my_account()');
  perform pg_temp.caso('41 hereda quien está activo', exists (select 1 from public.club_members where club_id = cw and user_id = z and rol = 'admin' and not congelado), r);
  update public.club_members set congelado = true, congelado_at = now() where club_id = cw and user_id = y;
  r := pg_temp.intenta(z, 'select public.delete_my_account()');
  perform pg_temp.caso('41 si sólo quedan en pausa, vuelve activo', exists (select 1 from public.club_members where club_id = cw and user_id = y and rol = 'admin' and not congelado), r);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r282 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r282;
  if n > 0 then raise exception '282: % de % casos fallan', n, t; end if;
  raise notice '282: % casos pasan', t;
end $$;

rollback;

-- 283: cada dato lo ve quien corresponde. Perfiles, fotos, edad, reportes,
-- suspensiones y solicitudes de recinto. Cada lectura y escritura va con el
-- rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r283 (caso text, ok boolean, detalle text) on commit drop;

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
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't283-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r283 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;

-- Cuántas filas ve esa persona.
create function pg_temp.ve(p_uid uuid, p_desde text) returns int language sql as
$$ select ((pg_temp.llama(p_uid, '(select to_jsonb(count(*)) from ' || p_desde || ')')) #>> '{}')::int $$;

do $$
declare
  a uuid := pg_temp.persona(); b uuid := pg_temp.persona(); c uuid := pg_temp.persona(); d uuid := pg_temp.persona();
  mod1 uuid := pg_temp.persona(); mod2 uuid := pg_temp.persona(); r1 uuid := pg_temp.persona(); r2 uuid := pg_temp.persona();
  dueno uuid := pg_temp.persona(); nueva uuid := pg_temp.persona(); vieja uuid := pg_temp.persona(); s1 uuid := pg_temp.persona();
  club uuid := gen_random_uuid(); foto uuid := gen_random_uuid(); trofeo uuid := gen_random_uuid(); m uuid := gen_random_uuid();
  comp uuid := gen_random_uuid(); msg uuid; rep uuid; att uuid; rev uuid; ch uuid; inv uuid;
  r text; j jsonb; n int; h timestamptz; h2 timestamptz;
begin
  -- Todos completos y visibles; b se oculta.
  update public.profiles set onboarding_completed = true, privacy_visible_in_search = true, edad = 30
   where id in (a, b, c, d, mod1, mod2, r1, r2, dueno, vieja, s1);
  update public.profiles set privacy_visible_in_search = false, edad = 15, username = 'oculto_' || left(b::text, 8) where id = b;
  insert into public.profile_photos (id, user_id, photo_url) values (foto, b, 'https://x/' || b || '.jpg');

  -- ── Perfil oculto ──
  perform pg_temp.caso('45 oculto: no se lee', pg_temp.ve(a, format('public.profiles where id = %L', b)) = 0);
  r := pg_temp.intenta(a, format('select public.bloquear_usuario(%L)', b));
  perform pg_temp.caso('45 bloquear no lo abre', pg_temp.ve(a, format('public.profiles where id = %L', b)) = 0, r);
  j := pg_temp.llama(a, '(select jsonb_agg(x) from public.mis_bloqueados() x)');
  perform pg_temp.caso('45 Bloqueados muestra el nombre', j -> 0 ->> 'username' like 'oculto_%' and jsonb_array_length(j) = 1, j::text);
  perform pg_temp.caso('45 y sólo los míos', pg_temp.ve(b, 'public.mis_bloqueados()') = 0);
  n := 0;
  for i in 1..40 loop
    r := pg_temp.intenta(c, format('insert into public.blocked_users (blocker_id, blocked_id) values (%L, %L)', c, pg_temp.persona()));
    if r = 'ok:1' then n := n + 1; end if;
  end loop;
  perform pg_temp.caso('45 bloquear tiene un tope por hora', n = 30, n::text);
  insert into public.friendships (requester_id, addressee_id, status) values (d, b, 'pending');
  perform pg_temp.caso('46 quien envía no lo ve', pg_temp.ve(d, format('public.profiles where id = %L', b)) = 0);
  update public.profiles set privacy_visible_in_search = false where id = d;
  perform pg_temp.caso('46 quien recibe sí ve a quien envía', pg_temp.ve(b, format('public.profiles where id = %L', d)) = 1);
  perform pg_temp.caso('47 las fotos de un oculto no se leen', pg_temp.ve(d, format('public.profile_photos where user_id = %L', b)) = 0);
  perform pg_temp.caso('47 las propias sí', pg_temp.ve(b, format('public.profile_photos where user_id = %L', b)) = 1);
  update public.friendships set status = 'accepted' where requester_id = d and addressee_id = b;
  perform pg_temp.caso('46 aceptada, los dos', pg_temp.ve(d, format('public.profiles where id = %L', b)) = 1);
  perform pg_temp.caso('47 y sus fotos', pg_temp.ve(d, format('public.profile_photos where user_id = %L', b)) = 1);

  -- ── Edad ──
  r := pg_temp.intenta(nueva, format('update public.profiles set edad = 25, onboarding_completed = true where id = %L', nueva));
  perform pg_temp.caso('48 la edad no se escribe', r like 'err:42501%', r);
  r := pg_temp.intenta(a, format('update public.profiles set edad = 30, bio = ''hola'' where id = %L', a));
  perform pg_temp.caso('48 reenviar la misma no molesta', r = 'ok:1', r);
  j := pg_temp.llama(nueva, 'public.registrar_fecha_nacimiento(''2000-01-15'')');
  select edad into n from public.profiles where id = nueva;
  perform pg_temp.caso('48 con la fecha sí queda', j ->> 'ok' = 'true' and n >= 26, j::text);

  -- ── Altas sin confirmar ──
  update public.profiles set username = 'sinconf_' || left(nueva::text, 8), onboarding_completed = false, privacy_visible_in_search = true where id = nueva;
  perform pg_temp.caso('49 a medio crear no sale', pg_temp.ve(a, format('public.buscar_jugadores(p_texto := %L)', 'sinconf_')) = 0);
  update public.profiles set onboarding_completed = true where id = nueva;
  perform pg_temp.caso('49 completa sí', pg_temp.ve(a, format('public.buscar_jugadores(p_texto := %L)', 'sinconf_')) = 1);
  update auth.users set email_confirmed_at = null, created_at = now() - interval '8 days' where id = nueva;
  update auth.users set email_confirmed_at = null, created_at = now() - interval '2 days' where id = c;
  perform public.limpiar_altas_sin_confirmar();
  perform pg_temp.caso('49 la antigua sin confirmar se borra', not exists (select 1 from public.profiles where id = nueva));
  perform pg_temp.caso('49 la reciente no', exists (select 1 from public.profiles where id = c));
  perform pg_temp.caso('49 la confirmada tampoco', exists (select 1 from public.profiles where id = a));

  -- ── Llegada por GPS ──
  insert into public.matches (id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel, aprobacion, recordatorio_1h, pedir_asistencia)
  values (m, d, 'Arnés 283', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia ' || m, -33.45, -70.6,
    now() + interval '20 minutes', 60, 8, 8, 0, 'recreativo', 'inmediata', false, false);
  insert into public.attendees (id_partido, id_jugador, estado) values (m, r1, 'inscrito') returning id into att;
  j := pg_temp.llama(r1, format('public.confirm_attendance_gps(%L, -33.45, -70.6)', m));
  perform pg_temp.caso('54 confirmar la llegada funciona', j ->> 'ok' = 'true', j::text);
  perform pg_temp.caso('54 la nómina no trae hora ni distancia',
    (select estado = 'confirmado_gps' and confirmado_at is null and distancia_metros is null from public.attendees where id = att));
  perform pg_temp.caso('54 la propia persona sí la tiene', pg_temp.ve(r1, format('public.asistencia_gps where attendee_id = %L and confirmado_at is not null and distancia_metros is not null', att)) = 1);
  perform pg_temp.caso('54 nadie más', pg_temp.ve(a, format('public.asistencia_gps where attendee_id = %L', att)) = 0);
  select confirmado_at into h from public.asistencia_gps where attendee_id = att;
  update public.attendees set confirmado_at = h + interval '1 hour' where id = att;
  perform pg_temp.caso('54 la primera hora se conserva', (select confirmado_at = h from public.asistencia_gps where attendee_id = att));

  -- ── Invitaciones ──
  insert into public.clubs (id, nombre, slug, created_by, foto_url) values (club, 'Club 283', 'c283-' || club, d, null);
  insert into public.club_members (club_id, user_id, rol, joined_at) values (club, d, 'admin', now() - interval '3 days'), (club, r2, 'jugador', now());
  r := pg_temp.intenta(d, format('insert into public.club_join_requests (club_id, user_id, tipo) values (%L, %L, ''invitacion'')', club, s1));
  select id into inv from public.club_join_requests where club_id = club and user_id = s1;
  perform pg_temp.caso('55 invitar sin bloqueo', r = 'ok:1', r);
  r := pg_temp.intenta(s1, format('select public.bloquear_usuario(%L)', d));
  perform pg_temp.caso('55 bloquear borra la invitación pendiente', not exists (select 1 from public.club_join_requests where id = inv), r);
  r := pg_temp.intenta(d, format('insert into public.club_join_requests (club_id, user_id, tipo) values (%L, %L, ''invitacion'')', club, s1));
  perform pg_temp.caso('55 y no se vuelve a invitar', r like 'err:42501%', r);

  -- ── Reportes ──
  insert into public.moderadores (user_id) values (mod1), (mod2);
  r := pg_temp.intenta(a, format('insert into public.user_reports (reporter_id, reported_id, motivo, estado) values (%L, %L, ''spam'', ''revisado'')', a, d));
  perform pg_temp.caso('52 el estado no lo pone quien reporta', r like 'err:42501%', r);
  r := pg_temp.intenta(a, format('insert into public.user_reports (reporter_id, reported_id, motivo, elemento) values (%L, %L, ''spam'', %L)', a, r1, 'club:' || club));
  perform pg_temp.caso('52 ni contenido de otra persona', r like 'err:42501%', r);
  r := pg_temp.intenta(d, format('insert into public.user_reports (reporter_id, reported_id, motivo, elemento) values (%L, %L, ''spam'', %L)', d, a, 'foto:' || foto));
  perform pg_temp.caso('52 ni una foto que no es suya', r like 'err:42501%', r);
  r := pg_temp.intenta(d, format('insert into public.user_reports (reporter_id, reported_id, motivo, elemento) values (%L, %L, ''spam'', %L)', d, b, 'foto:' || foto));
  perform pg_temp.caso('52 una foto de su perfil sí', r = 'ok:1', r);
  r := pg_temp.intenta(a, format('insert into public.support_tickets (user_id, category, title, estado) values (%L, ''otro'', ''Hola'', ''cerrado'')', a));
  perform pg_temp.caso('52 un ticket tampoco nace cerrado', r like 'err:42501%', r);

  r := pg_temp.intenta(a, format('insert into public.user_reports (reporter_id, reported_id, motivo, descripcion) values (%L, %L, ''spam'', ''detalle'')', a, r2));
  select id into rep from public.user_reports where reporter_id = a and reported_id = r2;
  perform pg_temp.caso('51 reportar una cuenta', r = 'ok:1', r);
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''suspender'', 30, ''nota reservada'')', rep));
  select hasta into h from public.moderacion_suspensiones where user_id = r2;
  perform pg_temp.caso('51 se resuelve', j ->> 'ok' = 'true', j::text);
  j := pg_temp.llama(a, format('(select to_jsonb(u) from public.user_reports u where id = %L)', rep));
  perform pg_temp.caso('51 quien reportó no lee la nota', j ->> 'estado' = 'revisado' and j::text not like '%reservada%' and j::text not like '%' || mod1 || '%', j::text);
  r := pg_temp.intenta(a, 'select 1 from public.moderacion_decisiones');
  perform pg_temp.caso('51 ni en la otra tabla', r like 'err:42501%', r);
  perform pg_temp.caso('51 pero queda guardada', exists (select 1 from public.moderacion_decisiones where reporte_id = rep and nota = 'nota reservada' and moderado_por = mod1));

  -- 30 días y después 7: sigue mandando la fecha larga.
  insert into public.user_reports (reporter_id, reported_id, motivo) values (a, r2, 'spam') returning id into rep;
  delete from public.notifications where user_id = r2;
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''suspender'', 7)', rep));
  select hasta into h2 from public.moderacion_suspensiones where user_id = r2;
  perform pg_temp.caso('57 el aviso dice la fecha de verdad', h2 = h and (j ->> 'suspendida_hasta')::timestamptz = h
    and exists (select 1 from public.notifications where user_id = r2 and body like '%' || to_char(h at time zone 'America/Santiago', 'DD/MM/YYYY') || '%'), j::text);

  -- ── Mensajes ──
  insert into public.messages (sender_id, club_id, content) values (r1, club, 'un insulto cualquiera') returning id into msg;
  j := pg_temp.llama(a, format('public.reportar_contenido(''mensaje'', %L, ''contenido_ofensivo'')', msg));
  perform pg_temp.caso('09 de un chat ajeno no', j ->> 'ok' = 'false', j::text);
  j := pg_temp.llama(d, format('public.reportar_contenido(''mensaje'', %L, ''contenido_ofensivo'')', msg));
  perform pg_temp.caso('09 de mi club sí', j ->> 'ok' = 'true', j::text);
  select id into rep from public.user_reports where elemento = 'mensaje:' || msg;
  j := pg_temp.llama(mod1, 'public.moderacion_cola()') -> 'reportes_sin_mirar';
  perform pg_temp.caso('09 la cola muestra el texto', j::text like '%un insulto cualquiera%', left(j::text, 200));
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''quitar_contenido'')', rep));
  perform pg_temp.caso('09 quitarlo lo borra y queda la copia', j ->> 'ok' = 'true' and not exists (select 1 from public.messages where id = msg)
    and exists (select 1 from public.user_reports where id = rep and evidencia = 'un insulto cualquiera'), j::text);

  -- ── Trofeos ──
  insert into public.club_trofeos (id, club_id, foto_url, titulo, created_by)
    values (trofeo, club, 'https://x/storage/v1/object/public/club-gallery/' || club || '/trofeos/a.jpg', 'Copa 283', d);
  j := pg_temp.llama(a, format('public.reportar_contenido(''trofeo'', %L, ''foto_inapropiada'')', trofeo));
  perform pg_temp.caso('64 un trofeo se reporta', j ->> 'ok' = 'true' and exists (select 1 from public.user_reports where elemento = 'trofeo:' || trofeo and reported_id = d), j::text);
  j := pg_temp.llama(mod1, 'public.moderacion_cola()') -> 'reportes_sin_mirar';
  perform pg_temp.caso('64 con su nombre en la cola', j::text like '%Copa 283%');
  select id into rep from public.user_reports where elemento = 'trofeo:' || trofeo;
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''quitar_contenido'')', rep));
  perform pg_temp.caso('64 y se quita', j ->> 'ok' = 'true' and not exists (select 1 from public.club_trofeos where id = trofeo), j::text);

  -- Una fila que culpa a otra persona (de antes de esta migración).
  insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min,
    cupos_totales, cupos_disponibles, precio_cuota, nivel, aprobacion, descripcion)
  values (dueno, 'Ajeno 283', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha 283', -33.45, -70.6, now() + interval '9 days', 60, 8, 8, 0, 'recreativo', 'inmediata', 'mi texto')
  returning id into m;
  insert into public.user_reports (reporter_id, reported_id, motivo, elemento) values (a, r1, 'spam', 'partido:' || m) returning id into rep;
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''quitar_contenido'')', rep));
  perform pg_temp.caso('52 no se quita lo que es de otra persona', j ->> 'ok' = 'false' and exists (select 1 from public.matches where id = m and descripcion = 'mi texto'), j::text);

  -- ── Quien es parte no decide ──
  insert into public.user_reports (reporter_id, reported_id, motivo) values (a, mod1, 'spam') returning id into rep;
  j := pg_temp.llama(mod1, format('public.moderacion_resolver_reporte(%L, ''descartar'')', rep));
  perform pg_temp.caso('62 el propio no', j ->> 'ok' = 'false', j::text);
  j := pg_temp.llama(mod2, format('public.moderacion_resolver_reporte(%L, ''descartar'')', rep));
  perform pg_temp.caso('62 otra persona sí', j ->> 'ok' = 'true', j::text);

  -- ── El reporte sobrevive a quien lo hizo ──
  insert into public.user_reports (reporter_id, reported_id, motivo) values (vieja, d, 'suplantacion') returning id into rep;
  r := pg_temp.intenta(vieja, 'select public.delete_my_account()');
  perform pg_temp.caso('59 el reporte sigue', not exists (select 1 from auth.users where id = vieja) and exists (select 1 from public.user_reports where id = rep and reporter_id is null), r);

  -- ── Solicitudes de recinto ──
  insert into public.solicitudes_recinto (solicitante_id, nombre_recinto, direccion, comuna, nombre_dueno, telefono, correo, estado) values
    (s1, 'Uno 283', 'Calle 1', 'Ñuñoa', 'Nombre de prueba', '+56900000001', 'x283@futfinder.test', 'nueva'),
    (s1, 'Dos 283', 'Calle 2', 'Ñuñoa', 'Nombre de prueba', '+56900000001', 'x283@futfinder.test', 'aprobada');
  r := pg_temp.intenta(s1, 'select public.delete_my_account()');
  perform pg_temp.caso('50 no quedan sus datos', not exists (select 1 from auth.users where id = s1)
    and not exists (select 1 from public.solicitudes_recinto where correo = 'x283@futfinder.test' or telefono = '+56900000001'), r);

  -- ── Suspensión ──
  insert into public.complejos (id, nombre, direccion, comuna, region, latitud, longitud, created_by)
    values (comp, 'Recinto 283', 'Calle 3', 'Ñuñoa', 'Región Metropolitana de Santiago', -33.45, -70.6, dueno);
  insert into public.complejo_admins (complejo_id, user_id, puede_ficha) values (comp, dueno, true) on conflict do nothing;
  insert into public.moderacion_suspensiones (user_id, hasta) values (dueno, now() + interval '5 days');
  r := pg_temp.intenta(dueno, format('insert into storage.objects (bucket_id, name, owner) values (''avatars'', %L, %L)', dueno || '/a.jpg', dueno));
  perform pg_temp.caso('53 suspendida no sube otra foto', r like 'err:42501%', r);
  r := pg_temp.intenta(a, format('insert into storage.objects (bucket_id, name, owner) values (''avatars'', %L, %L)', a || '/a.jpg', a));
  perform pg_temp.caso('53 las demás sí', r = 'ok:1', r);
  r := pg_temp.intenta(dueno, format('update public.complejos set descripcion = ''otra'' where id = %L', comp));
  perform pg_temp.caso('58 ni cambia los textos del recinto', r like '%suspendida hasta%' or not exists (select 1 from public.complejos where id = comp and descripcion = 'otra'), r);
  perform set_config('request.jwt.claims', json_build_object('sub', dueno, 'role', 'authenticated')::text, true);
  begin
    update public.complejos set descripcion = 'otra' where id = comp; r := 'pasó';
  exception when others then r := sqlerrm; end;
  perform pg_temp.caso('58 tampoco por una función', r like '%suspendida hasta%', r);
  begin
    insert into public.complejo_fotos (complejo_id, url) values (comp, 'https://x/a.jpg'); r := 'pasó';
  exception when others then r := sqlerrm; end;
  perform pg_temp.caso('58 ni agrega fotos', r like '%suspendida hasta%', r);
  begin
    update public.complejos set latitud = -33.46 where id = comp; r := 'pasó';
  exception when others then r := sqlerrm; end;
  perform pg_temp.caso('58 lo demás del recinto sigue', r = 'pasó', r);
  perform set_config('request.jwt.claims', '', true);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r283 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r283;
  if n > 0 then raise exception '283: % de % casos fallan', n, t; end if;
  raise notice '283: % casos pasan', t;
end $$;

rollback;

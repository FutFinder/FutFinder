-- 287: el día a día de los recintos. Archivos por permiso, agenda sin
-- organizador, horas ocupadas, cancelaciones, solicitudes, avisos al dueño y
-- acuerdo de pagos, con el rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r287 (caso text, ok boolean, detalle text) on commit drop;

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
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't287-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r287 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;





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
create function pg_temp.toca(p_uid uuid, p_q text) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('storage.allow_delete_query', 'true', true);
  set local role authenticated;
  begin execute p_q; get diagnostics n = row_count; exception when others then n := -1; end;
  reset role; return n;
end $$;
create function pg_temp.reserva(p_k uuid, p_u uuid, p_f date, p_h time, p_e text) returns uuid language plpgsql as $$
declare v uuid;
begin
  set local session_replication_role = replica;
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, precio_cancha, modalidad, medio_pago, n_jugadores, cuota, estado)
  values (p_k, p_u, p_f, p_h, p_h + interval '1 hour', 20000, 20000, 'completa', 'balance', null, null, p_e) returning id into v;
  set local session_replication_role = origin;
  return v;
end $$;

do $$
declare
  p uuid[]; r text; r2 text; j json; n int; c uuid := gen_random_uuid(); c2 uuid; k uuid := gen_random_uuid(); s uuid; s2 uuid; x uuid; y uuid; b uuid;
  f date := (now() at time zone 'America/Santiago')::date + 3; ay date := (now() at time zone 'America/Santiago')::date - 2; ver text; i int;
begin
  -- 1 dueño, 2 admin sin permisos, 3 admin con ficha, 4 jugador, 5 moderador, 6 solicitante, 7 invitado, 8 rechazó
  select array_agg(pg_temp.persona()) into p from generate_series(1, 8);
  update public.profiles set edad = 30, onboarding_completed = true where id = any(p);
  insert into public.moderadores (user_id) values (p[5]);
  insert into public.complejos (id, nombre, comuna, region, direccion, latitud, longitud, publicado, aprobado_futfinder, descripcion, revision_pedida_at)
    values (c, 'Recinto 287', 'Ñuñoa', 'Región Metropolitana de Santiago', 'Calle Ficticia 1', -33.45, -70.6, false, false, 'Pasto nuevo', now());
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_ficha, puede_canchas) values
    (c, p[1], 'dueño', false, false), (c, p[2], 'admin', false, false), (c, p[3], 'admin', true, false);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values (k, c, 'Cancha 1', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre) select k, g, '09:00', '23:00' from generate_series(0, 6) g;

  -- ── 101 ──
  insert into storage.objects (bucket_id, name) values ('complejo-fotos', c || '/portada.jpg'), ('complejo-fotos', c || '/canchas/' || k || '.jpg');
  n := pg_temp.toca(p[2], format('update storage.objects set metadata = ''{}'' where bucket_id = ''complejo-fotos'' and name like %L', c || '/%'));
  perform pg_temp.caso('101 sin permisos no toca archivos', n = 0, n::text);
  n := pg_temp.toca(p[2], format('insert into storage.objects (bucket_id, name) values (''complejo-fotos'', %L)', c || '/galeria/a.jpg'));
  perform pg_temp.caso('101 ni sube', n = -1, n::text);
  n := pg_temp.toca(p[2], format('delete from storage.objects where bucket_id = ''complejo-fotos'' and name like %L', c || '/%'));
  perform pg_temp.caso('101 ni borra', n in (0, -1) and (select count(*) = 2 from storage.objects where name like c || '/%'), n::text);
  n := pg_temp.toca(p[3], format('update storage.objects set metadata = ''{}'' where bucket_id = ''complejo-fotos'' and name like %L', c || '/%'));
  perform pg_temp.caso('101 con ficha, la portada y no la cancha', n = 1, n::text);
  n := pg_temp.toca(p[1], format('update storage.objects set metadata = ''{}'' where bucket_id = ''complejo-fotos'' and name like %L', c || '/%'));
  perform pg_temp.caso('101 el dueño, todo', n = 2, n::text);

  -- ── 102 ──
  x := pg_temp.reserva(k, null, ay, '10:00', 'confirmada');
  j := pg_temp.rpc(p[1], format('select public.admin_agenda_complejo(%L, %L)', c, ay))::json;
  perform pg_temp.caso('102 la lista y el resumen cuentan lo mismo', json_array_length(j -> 'reservas') = 1 and j #>> '{resumen,reservas_confirmadas}' = '1', left(j::text, 200));
  r := pg_temp.rpc(p[1], format('select public.admin_reserva_detalle(%L)', x));
  perform pg_temp.caso('102 el detalle abre', r like '%"ok"%true%', left(r, 120));
  r := pg_temp.rpc(p[1], format('select count(*) from json_array_elements(public.admin_calendario_cancha(%L, %L) -> ''slots'') e where e ->> ''estado'' = ''reservada''', k, ay));
  perform pg_temp.caso('102 y el calendario la marca', r = '1', r);

  -- ── 107 ──
  r := pg_temp.rpc(p[2], format('select public.admin_crear_bloqueo(%L, %L, ''09:00'', ''10:00'', null, ''externo'', ''Cliente'')', k, f));
  b := r::uuid;
  r := pg_temp.rpc(p[1], format('select public.admin_crear_bloqueo(%L, %L, ''09:00'', ''12:00'')', k, f));
  perform pg_temp.caso('107 no se ocupa encima', r like 'err:Esa hora ya está ocupada%', r);
  r := pg_temp.rpc(p[1], format('select public.admin_crear_bloqueo(%L, %L, ''10:00'', ''12:00'')', k, f));
  perform pg_temp.caso('107 al lado, sí', r not like 'err%', r);
  r := pg_temp.rpc(p[1], format('select public.admin_actualizar_bloqueo(%L, null, ''09:00'', ''11:00'')', b));
  perform pg_temp.caso('107 ni se estira encima', r like 'err:Esa hora ya está ocupada%', r);
  r := pg_temp.rpc(p[1], format('select public.admin_actualizar_bloqueo(%L, p_motivo := ''nota'')', b));
  perform pg_temp.caso('107 cambiar la nota no molesta', r not like 'err%', r);
  perform pg_temp.rpc(p[1], format('select public.admin_eliminar_bloqueo(%L)', b));
  r := pg_temp.rpc(p[1], format('select e ->> ''estado'' from json_array_elements(public.admin_calendario_cancha(%L, %L) -> ''slots'') e where e ->> ''hora_inicio'' = ''09:00''', k, f));
  perform pg_temp.caso('107 al liberar queda libre', r = 'libre', r);

  -- ── 108 ──
  perform pg_temp.caso('108 ocupar toma el candado de la cancha y el día', exists (
    select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended('cancha_dia:' || k || '|' || f, 0)));

  -- ── 117 y 118 ──
  x := pg_temp.reserva(k, p[4], f, '15:00', 'armando');
  insert into public.reserva_participantes (reserva_id, user_id, rol, estado) values (x, p[7], 'jugador', 'pendiente'), (x, p[8], 'jugador', 'rechazado');
  r := pg_temp.rpc(p[2], format('select public.admin_cancelar_reserva(%L, ''Se cortó la luz del sector'')', x));
  perform pg_temp.caso('118 avisa a quien no había respondido y no a quien rechazó',
    exists (select 1 from public.notifications where user_id = p[7] and type = 'reserva_cancelada')
    and exists (select 1 from public.notifications where user_id = p[4] and type = 'reserva_cancelada')
    and not exists (select 1 from public.notifications where user_id = p[8] and type = 'reserva_cancelada'), r);
  update public.profiles set username = 'adm287' where id = p[2];
  j := pg_temp.rpc(p[1], format('select public.admin_reserva_detalle(%L) -> ''cancelacion''', x))::json;
  perform pg_temp.caso('117 el dueño ve quién y por qué', j ->> 'usuario' = 'adm287' and j ->> 'motivo' like 'Se cortó%' and j ->> 'por_recinto' = 'true', j::text);
  y := pg_temp.reserva(k, p[4], f, '17:00', 'armando');
  r := pg_temp.rpc(p[4], format('select public.cancelar_reserva(%L, ''cosas nuestras'')', y));
  j := pg_temp.rpc(p[1], format('select public.admin_reserva_detalle(%L) -> ''cancelacion''', y))::json;
  perform pg_temp.caso('117 lo que escribió el jugador no se muestra', j ->> 'por_recinto' = 'false' and j ->> 'motivo' is null and j ->> 'usuario' is null, j::text || r);
  r := pg_temp.rpc(p[4], 'select count(*) from public.reserva_cancelaciones');
  perform pg_temp.caso('117 la tabla no se lee directo', r like 'err:permission denied%', r);

  -- ── 116 ──
  r := pg_temp.rpc(p[3], format('select public.admin_quitar_admin(%L, %L)', c, p[2]));
  perform pg_temp.caso('116 un admin no quita a otro', r like 'err%', r);
  r := pg_temp.rpc(p[3], format('select public.admin_quitar_admin(%L, %L)', c, p[3]));
  perform pg_temp.caso('116 pero puede salir', not exists (select 1 from public.complejo_admins where complejo_id = c and user_id = p[3]), r);
  r := pg_temp.rpc(p[1], format('select public.admin_quitar_admin(%L, %L)', c, p[1]));
  perform pg_temp.caso('116 el dueño no', r like 'err%' and exists (select 1 from public.complejo_admins where complejo_id = c and user_id = p[1]), r);

  -- ── 104 ──
  r := pg_temp.rpc(p[6], 'select public.crear_solicitud_recinto(''Canchas Uno'', ''Calle 1'', ''Ñuñoa'', ''Nombre'', ''911111111'', ''a@b.cl'', null, 2, null, array[''camarines''])');
  s := (r::json ->> 'id')::uuid;
  perform pg_temp.rpc(p[5], format('select public.moderacion_resolver_solicitud(%L, ''contactada'')', s));
  r := pg_temp.rpc(p[6], 'select public.crear_solicitud_recinto('' canchas uno'', ''Calle 1'', ''Ñuñoa'', ''Nombre'', ''911111111'', ''a@b.cl'')');
  perform pg_temp.caso('104 contactada: la misma, no otra', r::json ->> 'reusada' = 'true' and (r::json ->> 'id')::uuid = s and (select count(*) = 1 from public.solicitudes_recinto where solicitante_id = p[6]), r);

  -- ── 112 ──
  perform pg_temp.rpc(p[5], format('select public.moderacion_resolver_solicitud(%L, ''autorizar'')', s));
  r := pg_temp.rpc(p[6], 'select public.crear_mi_recinto(''Canchas Uno'', ''Calle 1'', ''Ñuñoa'', ''Región Metropolitana de Santiago'', -33.45, -70.6)');
  c2 := (r::json ->> 'complejo_id')::uuid;
  perform pg_temp.caso('112 nace con los servicios que marcó', (select array_agg(servicio) = array['camarines'] from public.complejo_servicios where complejo_id = c2), r);

  -- ── 103 ──
  set local session_replication_role = replica;
  insert into public.solicitudes_recinto (solicitante_id, nombre_recinto, direccion, comuna, nombre_dueno, telefono, correo, estado)
    select p[4], 'Tanda ' || g, 'Calle 1', 'Ñuñoa', 'Nombre', '+56911111111', 'a@b.cl', 'nueva' from generate_series(1, 12) g;
  set local session_replication_role = origin;
  n := 0;
  for s2 in select id from public.solicitudes_recinto where solicitante_id = p[4] loop
    r := pg_temp.rpc(p[5], format('select public.moderacion_resolver_solicitud(%L, ''contactada'')', s2));
    if r like '%"ok": true%' then n := n + 1; end if;
  end loop;
  perform pg_temp.caso('103 atender doce seguidas', n = 12, n || ' ' || r);
  perform set_config('request.jwt.claims', '', true);
  update public.solicitudes_recinto set estado = 'nueva' where id = s2;
  for i in 1..11 loop
    r := pg_temp.rpc(p[4], format('select public.actualizar_solicitud_recinto(%L, ''Tanda corregida'', ''Calle 2'', ''Ñuñoa'', ''Nombre'', ''911111111'', ''a@b.cl'')', s2));
  end loop;
  perform pg_temp.caso('103 corregir sigue con límite', r like '%RATE_LIMIT', r);

  -- ── 105 y 106 ──
  j := (select e from json_array_elements((pg_temp.rpc(p[5], 'select public.moderacion_cola()')::json) -> 'recintos_esperando') e where e ->> 'id' = c::text);
  perform pg_temp.caso('106 trae el punto, el precio y el dueño', (j ->> 'latitud')::numeric = -33.45 and j ->> 'precio_desde' = '20000' and j ->> 'descripcion' = 'Pasto nuevo'
    and j ->> 'dueno' is not distinct from (select username from public.profiles where id = p[1]), j::text);
  r := pg_temp.rpc(p[5], format('select public.moderacion_aprobar_recinto(%L)', c));
  r2 := pg_temp.rpc(p[5], format('select public.moderacion_aprobar_recinto(%L)', c));
  select count(*) into n from public.notifications where data ->> 'complejoId' = c::text and title = 'Aprobamos tu recinto';
  perform pg_temp.caso('105 un aviso, al dueño y una sola vez', n = 1 and exists (select 1 from public.notifications where user_id = p[1] and title = 'Aprobamos tu recinto'), n || r || r2);

  -- ── 111 ──
  select version into ver from public.mandato_versiones order by exigible_desde desc limit 1;
  r := pg_temp.rpc(p[1], format('select public.admin_aceptar_mandato(%L, %L)', c, ver), 'aal2');
  perform pg_temp.caso('111 sin cuenta no se acepta', r like '%"ok": false%' and not exists (select 1 from public.recinto_mandatos where complejo_id = c), r);
  insert into public.recinto_datos_pago (complejo_id, rut) values (c, '76543210-3') on conflict (complejo_id) do update set rut = excluded.rut;
  r := pg_temp.rpc(p[1], format('select public.admin_aceptar_mandato(%L, %L)', c, ver), 'aal2');
  perform pg_temp.caso('111 con cuenta queda el RUT', (select titular_rut = '76543210-3' from public.recinto_mandatos where complejo_id = c), r);

  -- ── 110 ──
  delete from public.notifications where user_id = any(p) and type = 'recinto_pagos';
  update public.feature_flags set activo = true where nombre = 'mandato_recinto_obligatorio';
  insert into public.mandato_versiones (version, texto, exigible_desde) values ('t287', 'Texto', (now() at time zone 'America/Santiago')::date + 1);
  perform pg_temp.caso('110 una versión nueva avisa al dueño', (select count(*) = 1 from public.notifications where user_id = p[1] and type = 'recinto_pagos')
    and not exists (select 1 from public.notifications where user_id = p[2] and type = 'recinto_pagos'));
  execute 'select public.recordar_acuerdo_de_pagos()';
  perform pg_temp.caso('110 y el día antes lo recuerda', (select count(*) = 2 from public.notifications where user_id = p[1] and type = 'recinto_pagos'));
  r := pg_temp.rpc(p[1], format('select public.admin_aceptar_mandato(%L, ''t287'')', c), 'aal2');
  execute 'select public.recordar_acuerdo_de_pagos()';
  perform pg_temp.caso('110 a quien aceptó, no', (select count(*) = 2 from public.notifications where user_id = p[1] and type = 'recinto_pagos'), r);

  -- ── 109 ──
  update public.feature_flags set activo = true where nombre = 'mfa_obligatoria_staff';
  r := pg_temp.rpc(p[1], 'select count(*) from public.admin_mis_complejos()');
  r2 := pg_temp.rpc(p[1], format('select public.admin_agenda_complejo(%L, %L)', c, f));
  perform pg_temp.caso('109 se pide el código', r like '%MFA_REQUERIDA' and r2 like '%MFA_REQUERIDA', r || r2);
  r := pg_temp.rpc(p[1], 'select count(*) from public.admin_mis_complejos()', 'aal2');
  r2 := pg_temp.rpc(p[7], 'select count(*) from public.admin_mis_complejos()');
  perform pg_temp.caso('109 con código entra, y a un jugador no se le pide', r = '1' and r2 = '0', r || r2);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r287 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r287;
  if n > 0 then raise exception '287: % de % casos fallan', n, t; end if;
  raise notice '287: % casos pasan', t;
end $$;

rollback;

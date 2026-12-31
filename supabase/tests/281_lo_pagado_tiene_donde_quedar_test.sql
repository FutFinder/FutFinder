-- =============================================================
-- FutFinder — pruebas de la migración 281 (lo pagado tiene dónde quedar).
--
--   A  El recinto cierra una hora con un grupo armándose.
--   B  La hora ya está cerrada cuando alguien paga (bloqueo sin disparador).
--   C  Una carga con tarjeta para una reserva que perdió la hora.
--   D  Un pago abierto y la cuenta que se borra.
--   E  Cancelar la cancha de un desafío: quién pide, a quién se avisa.
--   F  Los dos capitanes de un desafío son de los dos clubes.
--   G  El ambiente del pago, los topes y los avisos.
--   H  Lo normal sigue igual.
--
-- La app corre como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r281 (caso text, ok boolean, detalle text);
grant all on r281 to authenticated, anon;

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns json language plpgsql as $$
declare v json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v; execute 'reset role';
  exception when others then
    execute 'reset role';
    v := json_build_object('ok', false, 'error', sqlstate, 'msg', sqlerrm);
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create or replace function pg_temp.caso(p text, p_ok boolean, p_det text default '')
returns void language sql as $$ insert into r281 values (p, coalesce(p_ok, false), p_det) $$;

create or replace function pg_temp.neto(p_reserva uuid) returns int language sql as
$$ select coalesce(sum(monto), 0)::int from public.balance_movimientos where reserva_id = p_reserva $$;
create or replace function pg_temp.estado(p_reserva uuid) returns text language sql as
$$ select estado from public.reservas where id = p_reserva $$;
create or replace function pg_temp.avisos(p_uid uuid, p_reserva uuid, p_tipo text) returns int language sql as
$$ select count(*)::int from public.notifications
    where user_id = p_uid and type = p_tipo and data->>'reservaId' = p_reserva::text $$;
create or replace function pg_temp.crea(p_uid uuid, p_cancha uuid, p_fecha date, p_hora text, p_mod text, p_n int default null)
returns uuid language sql as
$$ select (pg_temp.como(p_uid, format('select public.crear_reserva(%L, %L, %L, %L, ''balance'', %L,
     p_contacto_nombre := ''Prueba 281'', p_contacto_telefono := ''912345678'')', p_cancha, p_fecha, p_hora, p_mod, p_n))->>'reserva_id')::uuid $$;
create or replace function pg_temp.paga(p_uid uuid, p_reserva uuid, p_monto int) returns json language sql as
$$ select pg_temp.como(p_uid, format('select public.autorizar_cobro_reserva(%L, %s)', p_reserva, p_monto)) $$;
create or replace function pg_temp.invita(p_uid uuid, p_reserva uuid, p_otro uuid, p_rol text) returns json language sql as
$$ select pg_temp.como(p_uid, format('select public.invitar_participante_reserva(%L, %L, %L)', p_reserva, p_otro, p_rol)) $$;
create or replace function pg_temp.fila(p_uid uuid, p_reserva uuid) returns json language sql as
$$ select pg_temp.como(p_uid, format('select row_to_json(m) from public.mis_reservas(200) m where m.id = %L', p_reserva)) $$;

do $$
declare
  dueno uuid := gen_random_uuid(); a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); d uuid := gen_random_uuid(); e uuid := gen_random_uuid();
  jefe uuid := gen_random_uuid(); cap uuid := gen_random_uuid(); rcap uuid := gen_random_uuid(); rjefe uuid := gen_random_uuid();
  borra uuid := gen_random_uuid();
  comp uuid := gen_random_uuid(); k uuid := gen_random_uuid(); kcara uuid := gen_random_uuid();
  c1 uuid; c2 uuid; ch uuid; m uuid; r uuid; r2 uuid; p uuid;
  f date := (now() at time zone 'America/Santiago')::date + 30;
  j json; n int; o text; i int; bl uuid;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r281-' || u || '@futfinder.test',
         'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[dueno, a, b, c, d, e, jefe, cap, rcap, rjefe, borra]) u;
  insert into public.profiles (id, username)
  select u, 'r281' || substr(replace(u::text, '-', ''), 1, 10)
    from unnest(array[dueno, a, b, c, d, e, jefe, cap, rcap, rjefe, borra]) u on conflict (id) do nothing;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[a, b, c, cap, rcap]) u;
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (comp, 'Recinto 281', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (comp, dueno, 'dueño', true, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k, comp, 'Cancha 281', 'futbol_7', 20000, 60, true), (kcara, comp, 'Cara 281', 'futbol_11', 210000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select x, g, time '08:00', time '23:00' from unnest(array[k, kcara]) x, generate_series(0, 6) g;

  -- ══ A. El recinto cierra la hora ══
  r := pg_temp.crea(a, k, f, '10:00', 'jugadores', 2);
  perform pg_temp.invita(a, r, b, 'jugador');
  j := pg_temp.paga(a, r, 10500);
  r2 := pg_temp.crea(c, k, f, '11:00', 'jugadores', 2);
  perform pg_temp.paga(c, r2, 10500);
  perform pg_temp.caso('0 montaje: a pagó su parte', (j->>'ok')::boolean and pg_temp.neto(r) = -10500, j::text);
  j := pg_temp.como(dueno, format('select to_json(public.admin_crear_bloqueo(%L, %L, ''09:30'', ''11:00'', ''Mantención''))', k, f));
  bl := (j#>>'{}')::uuid;
  perform pg_temp.caso('A1 el grupo se cierra', pg_temp.estado(r) = 'rechazada', pg_temp.estado(r) || ' ' || j::text);
  perform pg_temp.caso('A2 lo pagado vuelve', pg_temp.neto(r) = 0, pg_temp.neto(r)::text);
  perform pg_temp.caso('A3 un aviso a quien pagó', pg_temp.avisos(a, r, 'reserva_parte_devuelta') = 1 and pg_temp.avisos(a, r, 'reserva_cancelada') = 0);
  perform pg_temp.caso('A4 y uno a quien no había pagado', pg_temp.avisos(b, r, 'reserva_cancelada') = 1);
  perform pg_temp.caso('A5 el grupo de la hora siguiente sigue', pg_temp.estado(r2) = 'armando' and pg_temp.neto(r2) = -10500);
  j := pg_temp.como(dueno, format('select to_json(''x''::text) from public.admin_actualizar_bloqueo(%L, p_hora_fin := ''12:00'')', bl));
  perform pg_temp.caso('A6 al alargar el bloqueo se cierra', pg_temp.estado(r2) = 'rechazada' and pg_temp.neto(r2) = 0, j::text);

  -- ══ B. El bloqueo ya estaba (sin disparador) ══
  r := pg_temp.crea(a, k, f, '13:00', 'jugadores', 2);
  perform pg_temp.invita(a, r, b, 'jugador');
  perform pg_temp.paga(a, r, 10500);
  set local session_replication_role = replica;
  insert into public.cancha_bloqueos (cancha_id, fecha, hora_inicio, hora_fin) values (k, f, '13:30', '14:00');
  set local session_replication_role = origin;
  j := pg_temp.paga(b, r, 10500);
  perform pg_temp.caso('B1 no se cobra la segunda parte', not (j->>'ok')::boolean and j->>'reason' = 'cancha_no_disponible'
    and not exists (select 1 from public.balance_movimientos where reserva_id = r and user_id = b), j::text);
  perform pg_temp.caso('B2 el grupo se cierra y la primera vuelve', pg_temp.estado(r) = 'rechazada' and pg_temp.neto(r) = 0, pg_temp.estado(r) || pg_temp.neto(r));

  -- ══ C. Carga con tarjeta para una reserva sin hora ══
  r := pg_temp.crea(d, k, f, '15:00', 'completa');
  j := pg_temp.como(d, format('select public.iniciar_carga_saldo(null, %L)', r));
  p := (j->>'pago_id')::uuid; o := j->>'orden_comercio';
  perform pg_temp.caso('0 montaje: carga para la reserva', p is not null, j::text);
  perform public.anotar_referencia_pago(o, 'tok-281-c', '{"ambiente":"sandbox","montoFlow":21000}');
  perform pg_temp.como(dueno, format('select to_json(public.admin_crear_bloqueo(%L, %L, ''15:00'', ''16:00''))', k, f));
  j := public.confirmar_pago(o, 'tok-281-c', '{"status":2}');
  perform pg_temp.caso('C1 el dinero queda en el saldo', j->>'resultado' = 'cargada'
    and (select sum(monto) from public.balance_movimientos where user_id = d) = 21000, j::text);
  perform pg_temp.caso('C2 la reserva queda cerrada', pg_temp.estado(r) = 'rechazada', pg_temp.estado(r));
  perform pg_temp.caso('C3 el pago recuerda su ambiente',
    (select datos->>'ambiente' = 'sandbox' and datos->>'status' = '2' and to_jsonb(q)->>'ambiente' = 'sandbox' from public.pagos q where id = p),
    (select datos::text from public.pagos where id = p));
  r := pg_temp.crea(e, k, f, '17:00', 'completa');
  set local session_replication_role = replica;
  insert into public.cancha_bloqueos (cancha_id, fecha, hora_inicio, hora_fin) values (k, f, '17:00', '18:00');
  set local session_replication_role = origin;
  j := pg_temp.como(e, format('select public.iniciar_carga_saldo(null, %L)', r));
  perform pg_temp.caso('C4 no se arma un cobro para una hora cerrada', not (j->>'ok')::boolean and j->>'codigo' = 'cancha_no_disponible', j::text);
  r := pg_temp.crea(e, k, f, '18:00', 'completa');
  r2 := pg_temp.crea(a, k, f, '18:00', 'completa');
  perform pg_temp.paga(a, r2, 21000);
  j := pg_temp.como(a, format('select public.confirmar_reserva(%L)', r2));
  perform pg_temp.caso('H1 pagar completa con saldo sigue confirmando', (j->>'ok')::boolean and pg_temp.estado(r2) = 'confirmada', j::text);
  j := pg_temp.como(e, format('select public.iniciar_carga_saldo(null, %L)', r));
  perform pg_temp.caso('C5 hora de otro grupo: con código', j->>'codigo' = 'ocupado', j::text);
  j := pg_temp.como(a, format('select public.iniciar_carga_saldo(null, %L)', r2));
  perform pg_temp.caso('C6 ya pagada: con código', j->>'codigo' = 'ya_pagada', j::text);
  r := pg_temp.crea(e, kcara, f, '18:00', 'completa');
  j := pg_temp.como(e, format('select public.iniciar_carga_saldo(null, %L)', r));
  perform pg_temp.caso('C7 sobre el máximo: se dice que hay que dividir', j->>'codigo' = 'tope' and j->>'reason' like '%Divide%', j::text);

  -- ══ D. Cuenta borrada con un pago abierto ══
  j := pg_temp.como(borra, 'select public.iniciar_carga_saldo(5000)');
  p := (j->>'pago_id')::uuid; o := j->>'orden_comercio';
  perform public.anotar_referencia_pago(o, 'tok-281-d', '{"ambiente":"sandbox"}');
  j := pg_temp.como(borra, 'select to_json(''borrada''::text) from public.delete_my_account()');
  perform pg_temp.caso('D1 con un cobro recién abierto se pide esperar',
    exists (select 1 from auth.users where id = borra) and j->>'msg' like '%pago con tarjeta en curso%', j::text);
  update public.pagos set actualizado_at = now() - interval '1 hour' where id = p;
  j := pg_temp.como(borra, 'select to_json(''borrada''::text) from public.delete_my_account()');
  perform pg_temp.caso('D2 pasado el rato se puede borrar', not exists (select 1 from auth.users where id = borra), j::text);
  begin
    j := public.confirmar_pago(o, 'tok-281-d', '{"status":2}');
  exception when others then j := json_build_object('ok', false, 'msg', sqlerrm); end;
  perform pg_temp.caso('D3 si el pago llega igual, queda por devolver',
    (j->>'ok')::boolean and (select estado = 'reversar' and user_id is null from public.pagos where id = p), j::text);
  begin
    j := public.confirmar_pago(o, 'tok-281-d', '{"status":2}');
  exception when others then j := json_build_object('ok', false, 'msg', sqlerrm); end;
  perform pg_temp.caso('D4 y el aviso repetido no hace nada', (j->>'ya_estaba')::boolean, j::text);

  -- ══ E y F. La cancha de un desafío ══
  insert into public.clubs (nombre, slug, created_by) values ('Local 281', 'local-281-' || jefe, jefe) returning id into c1;
  insert into public.clubs (nombre, slug, created_by) values ('Visita 281', 'visita-281-' || rjefe, rjefe) returning id into c2;
  insert into public.club_members (club_id, user_id, rol)
  values (c1, jefe, 'admin'), (c1, cap, 'capitan'), (c2, rjefe, 'admin'), (c2, rcap, 'capitan')
  on conflict (club_id, user_id) do update set rol = excluded.rol;

  for i in 1..3 loop
    ch := gen_random_uuid(); m := gen_random_uuid();
    set local session_replication_role = replica;
    -- Un desafío activo por par de clubes: el de la vuelta anterior ya terminó.
    update public.club_challenges set estado = 'finalizado' where club_retador_id = c1;
    insert into public.matches (id, id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora,
      cupos_totales, cupos_disponibles, precio_cuota, estado, duracion_min, aprobacion, min_trust_score,
      club_local_id, club_visitante_id, challenge_id)
    values (m, jefe, 'Partido 281', 'Santiago', 'Cancha', -33.45, -70.66, (f + 1 + time '10:00') at time zone 'America/Santiago',
      14, 14, 0, 'abierto', 60, 'inmediata', 0, c1, c2, ch);
    insert into public.club_challenges (id, club_retador_id, club_retado_id, estado, match_id)
    values (ch, c1, c2, 'publicado', m);
    set local session_replication_role = origin;
    j := pg_temp.como(cap, format('select public.reservar_cancha_del_partido(%L, %L, %L, %L, ''Prueba'', ''912345678'')', m, k, f + 1, (10 + i) || ':00'));
    r := (j->>'reserva_id')::uuid;

    if i = 1 then
      perform pg_temp.caso('F0 el capitán local reserva e invita al rival', r is not null and (j->>'capitan_rival')::uuid = rcap, j::text);
      j := pg_temp.como(cap, format('select public.quitar_participante_reserva(%L, %L)', r, rcap));
      perform pg_temp.caso('F1 no se saca al capitán rival', not (j->>'ok')::boolean
        and exists (select 1 from public.reserva_participantes where reserva_id = r and user_id = rcap), j::text);
      perform pg_temp.como(rcap, format('select public.rechazar_invitacion_reserva(%L)', r));
      j := pg_temp.invita(cap, r, a, 'capitan');
      perform pg_temp.caso('F2 ni se invita a alguien de otro lado', not (j->>'ok')::boolean, j::text);
      j := pg_temp.invita(cap, r, rjefe, 'capitan');
      perform pg_temp.caso('F3 a otro que dirige el rival sí', (j->>'ok')::boolean, j::text);
      perform pg_temp.paga(cap, r, 10500);
      update public.reserva_participantes set autorizado_at = now() - interval '20 minutes' where reserva_id = r and user_id = cap;
      perform public.soltar_reservas_de_desafio_vencidas();
      perform pg_temp.caso('G1 al vencer el plazo la mitad vuelve', pg_temp.estado(r) = 'cancelada' and pg_temp.neto(r) = 0);
      select body into o from public.notifications where user_id = cap and type = 'reserva_cancelada' and data->>'reservaId' = r::text;
      perform pg_temp.caso('G2 y el aviso dice que volvió al saldo', o like '%volvió a tu saldo%', o);
      perform pg_temp.caso('G3 a quien rechazó no se le avisa', pg_temp.avisos(rcap, r, 'reserva_cancelada') = 0);
      continue;
    end if;

    perform pg_temp.paga(cap, r, 10500); j := pg_temp.paga(rcap, r, 10500);
    perform pg_temp.caso('H2 pagan los dos capitanes y se confirma #' || i, (j->>'confirmada')::boolean, j::text);
    perform pg_temp.caso('E1 pueden pedir cancelar: quien reservó y los admins #' || i,
      (pg_temp.fila(cap, r)->>'puedo_cancelar')::boolean and (pg_temp.fila(jefe, r)->>'puedo_cancelar')::boolean
      and (pg_temp.fila(rjefe, r)->>'puedo_cancelar')::boolean);
    perform pg_temp.caso('E2 el capitán rival no #' || i, not (pg_temp.fila(rcap, r)->>'puedo_cancelar')::boolean);
    j := pg_temp.como(cap, format('select public.cancelar_reserva(%L)', r));
    perform pg_temp.caso('E3 el aviso llega sólo al rival #' || i, pg_temp.avisos(rjefe, r, 'reserva_cancelacion_solicitada') = 1
      and pg_temp.avisos(jefe, r, 'reserva_cancelacion_solicitada') = 0, j::text);
    j := pg_temp.como(jefe, format('select public.cancelar_reserva(%L)', r));
    perform pg_temp.caso('E4 pedirla de nuevo no avisa otra vez #' || i, not (j->>'ok')::boolean
      and pg_temp.avisos(rjefe, r, 'reserva_cancelacion_solicitada') = 1 and pg_temp.estado(r) = 'confirmada', j::text);
    perform pg_temp.caso('E5 pedida: ya nadie ve «Cancelar» y responde sólo el rival #' || i,
      not (pg_temp.fila(cap, r)->>'puedo_cancelar')::boolean
      and not (pg_temp.fila(jefe, r)->>'puedo_responder_cancelacion')::boolean
      and (pg_temp.fila(rjefe, r)->>'puedo_responder_cancelacion')::boolean);
    if i = 2 then
      j := pg_temp.como(rjefe, format('select public.responder_cancelacion_desafio(%L, false)', r));
      perform pg_temp.caso('E6 si el rival dice que no, se entera quien la pidió', (j->>'ok')::boolean
        and pg_temp.avisos(cap, r, 'reserva_cancelacion_rechazada') = 1, j::text);
      perform pg_temp.como(cap, format('select public.cancelar_reserva(%L)', r));
      j := pg_temp.como(rjefe, format('select public.responder_cancelacion_desafio(%L, true)', r));
      perform pg_temp.caso('E7 si acepta, se cancela y todo vuelve', pg_temp.estado(r) = 'cancelada' and pg_temp.neto(r) = 0, j::text);
    else
      j := pg_temp.como(rjefe, format('select public.cancelar_reserva(%L)', r));
      perform pg_temp.caso('E8 si el otro club también la pide, es un acuerdo', pg_temp.estado(r) = 'cancelada' and pg_temp.neto(r) = 0, j::text);
    end if;
  end loop;

  -- ══ H. Lo normal ══
  r := pg_temp.crea(a, k, f, '20:00', 'capitanes');
  perform pg_temp.invita(a, r, b, 'capitan');
  j := pg_temp.como(a, format('select public.quitar_participante_reserva(%L, %L)', r, b));
  perform pg_temp.caso('H3 sin desafío, sí se cambia al otro capitán', (j->>'ok')::boolean, j::text);
  perform pg_temp.invita(a, r, c, 'capitan');
  perform pg_temp.paga(a, r, 10500); j := pg_temp.paga(a, r, 10500);
  perform pg_temp.caso('H4 un segundo toque no cobra otra vez', (j->>'ya_pagado')::boolean and pg_temp.neto(r) = -10500, j::text);
  j := pg_temp.paga(c, r, 10500);
  perform pg_temp.caso('H5 y con los dos se confirma', (j->>'confirmada')::boolean and pg_temp.estado(r) = 'confirmada', j::text);
  j := pg_temp.como(dueno, format('select to_json(public.admin_crear_bloqueo(%L, %L, ''20:00'', ''21:00''))', k, f));
  perform pg_temp.caso('H6 una confirmada no se bloquea encima', pg_temp.estado(r) = 'confirmada' and j->>'msg' like '%confirmada%', j::text);
  perform pg_temp.caso('H7 las funciones internas no se llaman desde la app',
    not has_function_privilege('authenticated', to_regprocedure('public._cerrar_reserva_sin_hora(uuid, text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public._cerrar_reserva_sin_hora(uuid, text)'), 'execute'));
end $$;

select caso, ok, detalle from r281 where not ok;
do $$
declare f int; t int;
begin
  select count(*) filter (where not ok), count(*) into f, t from r281;
  if f > 0 or t < 48 then raise exception '281: % fallos de % casos', f, t; end if;
  raise notice '281 ok: % casos', t;
end $$;
rollback;

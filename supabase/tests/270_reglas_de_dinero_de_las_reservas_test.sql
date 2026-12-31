-- =============================================================
-- FutFinder — pruebas de la migración 270.
-- Las reglas de dinero de las reservas, llamando como `authenticated`.
-- Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r270 (caso text, ok boolean, detalle text);

create function pg_temp.como(p_uid uuid, p_sql text) returns json language plpgsql as $$
declare j json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql into j;
  reset role;
  return j;
end $$;

do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  cpl uuid := gen_random_uuid(); k uuid := gen_random_uuid();
  hoy date := (now() at time zone 'America/Santiago')::date;
  f date := (now() at time zone 'America/Santiago')::date + 20;
  c1 uuid; c2 uuid; m uuid; ch uuid; r uuid; j json; q timestamp; n int; x record;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r270-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[a, b, c]) u;
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (cpl, 'Complejo 270', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k, cpl, 'Cancha 270', 'futbol_7', 40000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '10:00', time '24:00' from generate_series(0, 6) d;
  insert into public.cancha_tarifas (cancha_id, hora_desde, hora_hasta, precio) values (k, '10:00', '18:00', 10000);
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 200000, 'transferencia' from unnest(array[a, b, c]) u;

  -- ── 2. Sólo bloques de la cancha ──
  for x in select * from (values
      (f, time '17:00', true, 'bloque real'), (f, time '23:00', true, 'el último, hasta medianoche'),
      (f, time '17:59', false, 'corrida un minuto'), (f, time '19:30', false, 'pisa dos bloques'),
      (f, time '04:00', false, 'cerrado'), (f, time '12:00:30', false, 'con segundos'),
      (hoy + 180, time '12:00', true, 'a 180 días'), (hoy + 181, time '12:00', false, 'a 181 días'),
      ('infinity'::date, time '12:00', false, 'fecha infinita')) t(dia, hora, vale, nombre)
  loop
    j := pg_temp.como(a, format('select public.crear_reserva(%L, %L, %L, ''completa'', ''balance'', p_contacto_nombre := ''Prueba'', p_contacto_telefono := ''912345678'')', k, x.dia, x.hora));
    insert into r270 values ('B ' || x.nombre, (j->>'ok')::boolean is not distinct from x.vale, j::text);
  end loop;
  -- Todo lo que la pantalla ofrece se puede pedir.
  select count(*) into n from json_array_elements(public.get_disponibilidad_cancha(k, f + 1)->'slots') s
   where not public.es_bloque_de_la_cancha(k, f + 1, (s->>'hora_inicio')::time);
  insert into r270 values ('B lo ofrecido es reservable', n = 0
    and json_array_length(public.get_disponibilidad_cancha(k, f + 1)->'slots') = 14, n::text);
  insert into r270 values ('B el cliente no ejecuta el ayudante',
    not has_function_privilege('authenticated', 'public.es_bloque_de_la_cancha(uuid, date, time)', 'execute'), '');

  -- ── 4. Clubes ajenos ──
  insert into public.clubs (nombre, slug, created_by) values ('Uno ' || left(a::text, 8), 'uno-' || a, a) returning id into c1;
  insert into public.clubs (nombre, slug, created_by) values ('Dos ' || left(b::text, 8), 'dos-' || b, b) returning id into c2;
  insert into public.club_members (club_id, user_id, rol) values (c1, a, 'admin'), (c2, b, 'admin')
  on conflict (club_id, user_id) do update set rol = 'admin';
  j := pg_temp.como(c, format('select public.crear_reserva(%L, %L, ''12:00'', ''completa'', ''balance'', null, true, %L, %L, ''Prueba'', ''912345678'')', k, f, c1, c2));
  insert into r270 values ('D un ajeno no usa los clubes', not (j->>'ok')::boolean, j::text);
  j := pg_temp.como(a, format('select public.crear_reserva(%L, %L, ''12:00'', ''completa'', ''balance'', null, true, %L, %L, ''Prueba'', ''912345678'')', k, f, c1, c2));
  insert into r270 values ('D ni el admin sin un partido entre los dos', not (j->>'ok')::boolean, j::text);

  -- ── 3. El que rechazó ──
  j := pg_temp.como(a, format('select public.crear_reserva(%L, %L, ''13:00'', ''capitanes'', ''balance'', p_contacto_nombre := ''Prueba'', p_contacto_telefono := ''912345678'')', k, f));
  r := (j->>'reserva_id')::uuid; n := ceil((j->>'total_jugador')::numeric / 2);
  perform pg_temp.como(a, format('select public.invitar_participante_reserva(%L, %L, ''capitan'')', r, b));
  j := pg_temp.como(a, format('select public.invitar_participante_reserva(%L, %L, ''capitan'')', r, b));
  perform pg_temp.como(b, format('select public.rechazar_invitacion_reserva(%L)', r));
  j := pg_temp.como(b, format('select public.autorizar_cobro_reserva(%L, %s)', r, n));
  insert into r270 values ('C el que rechazó no paga',
    j->>'reason' = 'invitacion_rechazada'
    and not exists (select 1 from public.balance_movimientos where reserva_id = r and user_id = b), j::text);
  perform pg_temp.como(a, format('select public.invitar_participante_reserva(%L, %L, ''capitan'')', r, b));
  insert into r270 values ('C se le puede volver a invitar',
    (select estado = 'pendiente' from public.reserva_participantes where reserva_id = r and user_id = b), '');
  perform pg_temp.como(a, format('select public.invitar_participante_reserva(%L, %L, ''capitan'')', r, b));
  select count(*) into n from public.notifications where user_id = b and type = 'reserva_invitacion_capitan';
  insert into r270 values ('C insistir no repite el aviso', n = 2, n::text);
  n := (select ceil(total_jugador::numeric / 2) from public.reservas where id = r);
  perform pg_temp.como(a, format('select public.autorizar_cobro_reserva(%L, %s)', r, n));
  j := pg_temp.como(b, format('select public.autorizar_cobro_reserva(%L, %s)', r, n));
  insert into r270 values ('C reinvitado, paga y se confirma', (j->>'confirmada')::boolean, j::text);

  -- ── 1. Cancelar el encuentro ──
  -- (la reserva y el partido se siembran directo: por las funciones no se
  -- puede crear uno ya jugado)
  for x in select * from (values
      (interval '-3 hours', 'confirmada', false, 'ya jugado'),
      (interval '6 hours', 'confirmada', false, 'a 6 horas'),
      (interval '30 hours', 'confirmada', true, 'a 30 horas'),
      (interval '6 hours', 'armando', true, 'a 6 horas, sin confirmar')) t(falta, estado, vuelve, nombre)
  loop
    q := date_trunc('hour', (now() + x.falta) at time zone 'America/Santiago');
    r := gen_random_uuid(); m := gen_random_uuid(); ch := gen_random_uuid();
    set local session_replication_role = replica;
    delete from public.reservas where cancha_id = k and estado in ('confirmada', 'armando') and fecha < f;
    insert into public.reservas (id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total,
      precio_cancha, modalidad, medio_pago, estado, es_desafio_club, club_organizador_id, club_rival_id)
    values (r, k, a, q::date, q::time, (q + interval '1 hour')::time, 40000, 40000, 'capitanes', 'balance',
      x.estado, true, c1, c2);
    insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
    values (r, a, 'organizador', 'aceptado'), (r, b, 'capitan', 'aceptado');
    insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
    values (a, 'cobro_reserva', -20000, r), (b, 'cobro_reserva', -20000, r);
    insert into public.matches (id, id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora,
      cupos_totales, cupos_disponibles, precio_cuota, estado, duracion_min, aprobacion, min_trust_score,
      club_local_id, club_visitante_id, reserva_id, challenge_id)
    values (m, a, 'Partido 270', 'Santiago', 'Cancha', -33.45, -70.66, q at time zone 'America/Santiago',
      14, 14, 0, 'abierto', 60, 'inmediata', 0, c1, c2, r, ch);
    insert into public.club_challenges (id, club_retador_id, club_retado_id, estado, match_id)
    values (ch, c1, c2, 'publicado', m);
    set local session_replication_role = origin;

    j := pg_temp.como(b, format('select public.cancelar_encuentro_club(%L, ''motivo de prueba'')', ch));
    select coalesce(sum(monto), 0) into n from public.balance_movimientos where reserva_id = r;
    insert into r270 values ('A ' || x.nombre || ': el partido se cancela igual',
      (j->>'ok')::boolean and (select estado = 'cancelado' from public.matches where id = m), j::text);
    insert into r270 values ('A ' || x.nombre || ': el dinero ' || case when x.vuelve then 'vuelve' else 'no vuelve' end,
      n = case when x.vuelve then 0 else -40000 end
      and (select estado from public.reservas where id = r) = case when x.vuelve then 'cancelada' else 'confirmada' end,
      n::text);
    if not x.vuelve then
      select count(*) into n from public.notifications
       where data->>'reservaId' = r::text and title = 'La cancha no se devuelve';
      insert into r270 values ('A ' || x.nombre || ': se avisa a los dos', n = 2, n::text);
    end if;
  end loop;
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r270 order by caso;
do $$ begin
  if (select count(*) from r270) <> 27 or exists (select 1 from r270 where ok is not true) then
    raise exception 'arnés 270: hay casos en FALLA (% casos)', (select count(*) from r270);
  end if;
end $$;

rollback;

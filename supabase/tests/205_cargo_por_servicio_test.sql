-- =============================================================
-- FutFinder — pruebas de la migración 205 (el cargo por servicio).
--
-- QUÉ SE PRUEBA, por sección de la migración:
--
--   Sección 1: el cálculo y dónde se guarda
--   1.  $12.000 → $1.000 (piso)
--   2.  $20.000 → $1.000 (justo donde el 5% iguala el piso)
--   3.  $28.000 → $1.400 (5% puro)
--   4.  $40.000 → $2.000 (5% puro)
--   5.  $60.000 → $3.000 (techo)
--   6.  $80.000 → $3.000 (bajo el techo, aunque el 5% serían $4.000)
--   7.  $0 → $0, $500 → $500 y null → $0 (nunca supera la base)
--   8.  Toda reserva existente tiene cargo_servicio = 0 y
--       total_jugador = precio_total.
--   9.  `total_jugador` es precio_total + cargo_servicio.
--   10. La tabla rechaza un monto mayor que la base.
--   11. Un participante lee su cargo; el administrador del complejo y un
--       ajeno, no. 11b: el organizador de una reserva `completa` (fuera de
--       reserva_participantes) también lo lee.
--   11c. Un participante aceptado que NO es el organizador (el segundo
--       capitán) también lo lee.
--   12. `anon` no ejecuta las funciones.
--
--   Sección 2: `crear_reserva` congela el cargo y deja de escribir la comisión
--   13. Cancha $28.000 + adicional $5.000: precio_total 33.000, cargo 1.400
--       (sobre la cancha, no sobre 33.000), total_jugador 34.400; la
--       respuesta los trae; la fila congelada guarda base, tasa, piso,
--       techo, IVA y monto; NO se escribe fila en reserva_comisiones.
--   14. `jugadores` entre 4: cuota = ceil(34.400 / 4) = 8.600.
--
-- (La sección 3 de la migración agrega sus casos más abajo.)
--
-- Requiere las migraciones 54 a 205 aplicadas.
--
-- Cómo correr: `node scripts/correr-arneses.mjs 205`, o pega este
-- archivo completo en el SQL Editor. Todo corre en una transacción que
-- termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_dueno    uuid := gen_random_uuid();
  v_jugador  uuid := gen_random_uuid();
  v_ajeno    uuid := gen_random_uuid();
  v_cap2     uuid := gen_random_uuid();
  v_org      uuid := gen_random_uuid();
  v_res_comp uuid := gen_random_uuid();
  v_complejo uuid := gen_random_uuid();
  v_cancha   uuid := gen_random_uuid();
  v_res      uuid := gen_random_uuid();
  v_fecha    date := (date_trunc('week', (now() at time zone 'America/Santiago')::date) + interval '14 days')::date;
  v_n        integer;
  v_rechazado boolean;
  v_cobro    uuid := gen_random_uuid();
  v_j        json;
  v_r        public.reservas;
begin
  -- ── Casos 1-7: la tabla de tramos ──────────────────────────────
  if public.calcular_cargo_servicio(12000) <> 1000 then
    raise exception 'FALLÓ (caso 1): $12.000 debería dar $1.000, dio %', public.calcular_cargo_servicio(12000);
  end if;
  if public.calcular_cargo_servicio(20000) <> 1000 then
    raise exception 'FALLÓ (caso 2): $20.000 → %', public.calcular_cargo_servicio(20000);
  end if;
  if public.calcular_cargo_servicio(28000) <> 1400 then
    raise exception 'FALLÓ (caso 3): $28.000 → %', public.calcular_cargo_servicio(28000);
  end if;
  if public.calcular_cargo_servicio(40000) <> 2000 then
    raise exception 'FALLÓ (caso 4): $40.000 → %', public.calcular_cargo_servicio(40000);
  end if;
  if public.calcular_cargo_servicio(60000) <> 3000 then
    raise exception 'FALLÓ (caso 5): $60.000 → %', public.calcular_cargo_servicio(60000);
  end if;
  if public.calcular_cargo_servicio(80000) <> 3000 then
    raise exception 'FALLÓ (caso 6): $80.000 → %', public.calcular_cargo_servicio(80000);
  end if;
  if public.calcular_cargo_servicio(0) <> 0
     or public.calcular_cargo_servicio(500) <> 500
     or public.calcular_cargo_servicio(null) <> 0 then
    raise exception 'FALLÓ (caso 7): bordes 0 / 500 / null → %, %, %',
      public.calcular_cargo_servicio(0), public.calcular_cargo_servicio(500), public.calcular_cargo_servicio(null);
  end if;
  raise notice 'OK (casos 1-7): los tramos del cargo por servicio';

  -- ── Caso 8: las filas previas no cambian ───────────────────────
  select count(*) into v_n from public.reservas
   where cargo_servicio <> 0 or total_jugador <> precio_total;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 8): % reservas existentes con cargo o total distinto', v_n;
  end if;
  raise notice 'OK (caso 8): reservas existentes con cargo 0 y total = precio';

  -- ── Montaje ────────────────────────────────────────────────────
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  )
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r205-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_jugador, v_ajeno, v_org, v_cap2]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud)
  values (v_complejo, 'Complejo 205', 'Ñuñoa', -33.45, -70.60);

  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 28k', 'futbol_7', 28000, 60, true);

  insert into public.complejo_admins (complejo_id, user_id, rol) values (v_complejo, v_dueno, 'dueño');

  insert into public.reservas (
    id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, cargo_servicio, modalidad, medio_pago, estado
  ) values (
    v_res, v_cancha, v_jugador, v_fecha, time '10:00', time '11:00',
    28000, 28000, 1400, 'capitanes', 'balance', 'armando'
  );

  insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
  values (v_res, v_jugador, 'organizador', 'aceptado'),
         (v_res, v_cap2, 'capitan', 'aceptado');

  -- Reserva `completa`: el organizador NO está en reserva_participantes.
  insert into public.reservas (
    id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, cargo_servicio, modalidad, medio_pago, estado
  ) values (
    v_res_comp, v_cancha, v_org, v_fecha, time '12:00', time '13:00',
    28000, 28000, 1400, 'completa', 'tarjeta', 'armando'
  );

  -- ── Caso 9: total_jugador = precio_total + cargo_servicio ──────
  if (select total_jugador from public.reservas where id = v_res) <> 29400 then
    raise exception 'FALLÓ (caso 9): total_jugador debería ser 29400, es %',
      (select total_jugador from public.reservas where id = v_res);
  end if;
  raise notice 'OK (caso 9): total_jugador = 28.000 + 1.400';

  -- ── Caso 10: el monto nunca supera la base ─────────────────────
  begin
    insert into public.reserva_cargos_servicio (reserva_id, base, tasa, piso, techo, iva_tasa, monto)
    values (v_res, 500, 0.05, 1000, 3000, 0.19, 1000);
    v_rechazado := false;
  exception when check_violation then v_rechazado := true; end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 10): un cargo mayor que la base no debería entrar';
  end if;
  raise notice 'OK (caso 10)';

  insert into public.reserva_cargos_servicio (reserva_id, base, tasa, piso, techo, iva_tasa, monto)
  values (v_res, 28000, 0.05, 1000, 3000, 0.19, 1400),
         (v_res_comp, 28000, 0.05, 1000, 3000, 0.19, 1400);

  -- ── Caso 11: quién lee el cargo ────────────────────────────────
  execute format('set local role authenticated');
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_jugador, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res;
  if v_n <> 1 then
    raise exception 'FALLÓ (caso 11): el participante debería ver su cargo, vio % filas', v_n;
  end if;

  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_dueno, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 11): el administrador del complejo no debe leer el cargo, vio % filas', v_n;
  end if;

  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_ajeno, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 11): un ajeno vio el cargo';
  end if;

  -- Caso 11b: la reserva `completa` (organizador fuera de participantes).
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res_comp;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 11b): un ajeno vio el cargo de la reserva completa';
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_dueno, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res_comp;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 11b): el administrador del complejo vio el cargo de la reserva completa';
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_org, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res_comp;
  if v_n <> 1 then
    raise exception 'FALLÓ (caso 11b): el organizador de una reserva completa debería ver su cargo, vio % filas', v_n;
  end if;
  raise notice 'OK (caso 11b): el organizador de una reserva completa lo lee; recinto y ajeno no';

  -- Caso 11c: un participante aceptado que no es el organizador.
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_cap2, 'role', 'authenticated')::text);
  select count(*) into v_n from public.reserva_cargos_servicio where reserva_id = v_res;
  if v_n <> 1 then
    raise exception 'FALLÓ (caso 11c): el segundo capitán debería ver el cargo, vio % filas', v_n;
  end if;
  raise notice 'OK (caso 11c): un participante que no organiza también lo lee';

  raise notice 'OK (caso 11): lo lee el participante, no el recinto ni un ajeno';

  -- ── Caso 12: anon no ejecuta las funciones ─────────────────────
  execute format('set local role anon');
  begin
    perform public.calcular_cargo_servicio(28000);
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true; end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 12a): anon no debería ejecutar calcular_cargo_servicio';
  end if;
  begin
    perform public.cargo_servicio_params();
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true; end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 12b): anon no debería ejecutar cargo_servicio_params';
  end if;
  execute 'reset role';
  raise notice 'OK (caso 12)';

  -- ══ SECCIÓN 2: crear_reserva ═══════════════════════════════════
  -- Los triggers de horario y de cobros piden que quien inserta administre el recinto.
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_dueno, 'role', 'authenticated')::text);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '09:00', time '23:00' from generate_series(0, 6) as d;
  insert into public.complejo_cobros (id, complejo_id, nombre, precio)
  values (v_cobro, v_complejo, 'Balón', 5000);

  -- Se usa la RPC real: lo que se prueba es que el camino de verdad
  -- congele el cargo.
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_jugador, 'role', 'authenticated')::text);

  -- ── Caso 13: cancha + adicional ────────────────────────────────
  v_j := public.crear_reserva(v_cancha, v_fecha, time '15:00', 'completa', 'tarjeta',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111',
    p_cobros := array[v_cobro]);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 13): no se pudo crear la reserva: %', v_j::text;
  end if;
  select * into v_r from public.reservas where id = (v_j->>'reserva_id')::uuid;
  if v_r.precio_total <> 33000 or v_r.cargo_servicio <> 1400 or v_r.total_jugador <> 34400 then
    raise exception 'FALLÓ (caso 13): precio_total %, cargo %, total_jugador % (esperaba 33000 / 1400 / 34400)',
      v_r.precio_total, v_r.cargo_servicio, v_r.total_jugador;
  end if;
  if (v_j->>'cargo_servicio')::int is distinct from 1400 or (v_j->>'total_jugador')::int is distinct from 34400 then
    raise exception 'FALLÓ (caso 13): la respuesta no trae cargo_servicio / total_jugador: %', v_j::text;
  end if;
  if not exists (
    select 1 from public.reserva_cargos_servicio
     where reserva_id = v_r.id
       and base = 28000 and monto = 1400
       and tasa = 0.05 and piso = 1000 and techo = 3000 and iva_tasa = 0.19
  ) then
    raise exception 'FALLÓ (caso 13): la fila congelada quedó mal: %',
      (select row_to_json(c)::text from public.reserva_cargos_servicio c where c.reserva_id = v_r.id);
  end if;
  if exists (select 1 from public.reserva_comisiones where reserva_id = v_r.id) then
    raise exception 'FALLÓ (caso 13): ya no se escribe comisión al recinto';
  end if;
  raise notice 'OK (caso 13): cargo 1.400 sobre la cancha, total 34.400, sin comisión';

  -- ── Caso 14: la cuota incluye el cargo ─────────────────────────
  v_j := public.crear_reserva(v_cancha, v_fecha, time '16:00', 'jugadores', 'balance', 4,
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111',
    p_cobros := array[v_cobro]);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 14): no se pudo crear la reserva: %', v_j::text;
  end if;
  select * into v_r from public.reservas where id = (v_j->>'reserva_id')::uuid;
  if v_r.cuota <> 8600 then
    raise exception 'FALLÓ (caso 14): la cuota debería ser 8600 (34.400 / 4), es %', v_r.cuota;
  end if;
  raise notice 'OK (caso 14): cuota = 8.600';

  raise notice '=== TODOS LOS CASOS DE LA MIGRACIÓN 205 (SECCIONES 1 Y 2) PASARON ===';
end $$;

rollback;

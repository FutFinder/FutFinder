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
--   (13 y 14 llaman a `crear_reserva` como `authenticated`, igual que la app.)
--
--   Sección 3: todo lo que cobra al jugador usa `total_jugador`
--   15. «completa con Balance»: cancha $20.000 → se autorizan y se cobran
--       $21.000 (con $20.000 se rechaza); `detalle_reserva` muestra 21.000.
--   16. «cancelar devuelve todo»: cancelar esa reserva deja el saldo como
--       estaba antes de reservar (la devolución incluye el cargo).
--   17. «cuota»: $20.000 entre 3 → cuota 7.000; `cuota_de_reserva` = 7.000;
--       con 6.667 se rechaza, con 7.000 entra y el último confirma.
--   18. «capitanes»: cancha $28.000 → mitad 14.700 en `cuota_de_reserva`,
--       `detalle_reserva.cuota` y `mis_reservas.cuota`; las dos salidas
--       traen precio_total 28.000, cargo 1.400 y total 29.400; con 14.000 se
--       rechaza; `listos` cuenta al que autorizó 14.700.
--   19. `recordar_pago_reserva` no le recuerda al capitán que ya autorizó
--       la mitad con cargo.
--   20. «sobrecobro»: $25.000 entre 4 → cuota 6.563, se cobra 26.252: nunca
--       menos que `total_jugador` ni más que `total_jugador + n − 1`; y lo
--       mismo para cada dividida confirmada del arnés.
--   21. «tarjeta»: `iniciar_pago_reserva` pide 21.000; `confirmar_pago`
--       confirma con 21.000 y deja «parcial» (falta 1.000) con 20.000.
--   22. «reserva sin cargo»: una reserva con cargo_servicio = 0 cobra
--       exactamente precio_total.
--   23. `recalcular_cuota_reserva`: $28.000 de 3 a 4 → 7.350 (29.400 / 4).
--   24. «recinto»: `admin_reserva_detalle` de una reserva nueva → comisión 0,
--       neto = precio_total menos la pasarela (279), y no trae cargo_servicio, total_jugador ni
--       cuota; 24b, lo mismo para una `jugadores` (cuya cuota trae el cargo).
--   25. `anon` no ejecuta `mis_reservas` ni `detalle_reserva`.
--   26. `mis_reservas.cuota` de una completa = total_jugador (21.000), la
--       misma que `detalle_reserva`.
--   27. Siguen los blindajes de la 176 (`is distinct from` con el
--       organizador) y de la 178 (candado `saldo_del_pagador`).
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

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado)
  values (v_complejo, 'Complejo 205', 'Ñuñoa', -33.45, -70.60, true);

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

  -- Se usa la RPC real y con el rol de la app (`authenticated`): lo que se
  -- prueba es que el camino de verdad congele el cargo. Las comprobaciones
  -- se hacen de vuelta como `postgres`, para que la RLS no esconda una fila
  -- que no debería existir (`reserva_comisiones`).
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_jugador, 'role', 'authenticated')::text);

  -- ── Caso 13: cancha + adicional ────────────────────────────────
  v_j := public.crear_reserva(v_cancha, v_fecha, time '15:00', 'completa', 'tarjeta',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111',
    p_cobros := array[v_cobro]);
  execute 'reset role';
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
  execute 'set local role authenticated';
  v_j := public.crear_reserva(v_cancha, v_fecha, time '16:00', 'jugadores', 'balance', 4,
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111',
    p_cobros := array[v_cobro]);
  execute 'reset role';
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 14): no se pudo crear la reserva: %', v_j::text;
  end if;
  select * into v_r from public.reservas where id = (v_j->>'reserva_id')::uuid;
  if v_r.cuota <> 8600 then
    raise exception 'FALLÓ (caso 14): la cuota debería ser 8600 (34.400 / 4), es %', v_r.cuota;
  end if;
  raise notice 'OK (caso 14): cuota = 8.600';

  raise notice '=== CASOS DE LAS SECCIONES 1 Y 2 PASARON ===';
end $$;

-- ══ SECCIÓN 3: todo lo que cobra al jugador usa total_jugador ═══════
-- Montaje propio (otro complejo, otras cuentas) para que los saldos de
-- cada caso se puedan leer sin restar lo de las secciones anteriores.
do $$
declare
  v_dueno    uuid := gen_random_uuid();
  v_a        uuid := gen_random_uuid();
  v_b        uuid := gen_random_uuid();
  v_c        uuid := gen_random_uuid();
  v_d        uuid := gen_random_uuid();
  v_complejo uuid := gen_random_uuid();
  v_c20      uuid := gen_random_uuid();
  v_c25      uuid := gen_random_uuid();
  v_c28      uuid := gen_random_uuid();
  v_fecha    date := (date_trunc('week', (now() at time zone 'America/Santiago')::date) + interval '21 days')::date;
  v_j        json;
  v_res      uuid;
  v_comp     uuid;
  v_cap      uuid;
  v_r        public.reservas;
  v_saldo_ini integer;
  v_n        integer;
  v_suma     integer;
  v_fila     record;
  v_rechazado boolean;
  v_txt      text;
begin
  -- La sesión de la sección 2 sigue puesta (es `set local`): se borra para
  -- montar como `postgres` sin identidad, igual que la sección 1.
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  )
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r205s3-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_a, v_b, v_c, v_d]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado)
  values (v_complejo, 'Complejo 205 s3', 'Ñuñoa', -33.45, -70.60, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_c20, v_complejo, 'Cancha 20k', 'futbol_7', 20000, 60, true),
         (v_c25, v_complejo, 'Cancha 25k', 'futbol_7', 25000, 60, true),
         (v_c28, v_complejo, 'Cancha 28k', 'futbol_7', 28000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol) values (v_complejo, v_dueno, 'dueño');

  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_dueno, 'role', 'authenticated')::text);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '09:00', time '23:00'
    from unnest(array[v_c20, v_c25, v_c28]) as k, generate_series(0, 6) as d;

  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b, v_c, v_d]) as u;

  -- ── Caso 15: completa con Balance ──────────────────────────────
  select coalesce(sum(monto), 0) into v_saldo_ini from public.balance_movimientos where user_id = v_a;

  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c20, v_fecha, time '10:00', 'completa', 'balance',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_comp := (v_j->>'reserva_id')::uuid;
  if v_comp is null then
    raise exception 'FALLÓ (caso 15): no se pudo crear la reserva: %', v_j::text;
  end if;
  v_j := public.autorizar_cobro_reserva(v_comp, 20000);
  if (v_j->>'ok')::boolean is not false or (v_j->>'monto_esperado')::int is distinct from 21000 then
    raise exception 'FALLÓ (caso 15): autorizar $20.000 debería rechazarse pidiendo 21000: %', v_j::text;
  end if;
  v_j := public.autorizar_cobro_reserva(v_comp, 21000);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 15): autorizar $21.000 debería entrar: %', v_j::text;
  end if;
  v_j := public.detalle_reserva(v_comp);
  if (v_j->'reserva'->>'cuota')::int is distinct from 21000
     or (v_j->'reserva'->>'precio_total')::int is distinct from 20000
     or (v_j->'reserva'->>'cargo_servicio')::int is distinct from 1000
     or (v_j->'reserva'->>'total_jugador')::int is distinct from 21000 then
    raise exception 'FALLÓ (caso 15): detalle_reserva debería traer cuota 21000, precio 20000, cargo 1000, total 21000: %',
      (v_j->'reserva')::text;
  end if;
  v_j := public.confirmar_reserva(v_comp);
  execute 'reset role';
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 15): confirmar debería cobrar 21000 y confirmar: %', v_j::text;
  end if;
  if (select estado from public.reservas where id = v_comp) <> 'confirmada'
     or (select coalesce(sum(monto), 0) from public.balance_movimientos
          where reserva_id = v_comp and tipo = 'cobro_reserva') <> -21000
     or (select coalesce(sum(monto), 0) from public.balance_movimientos where user_id = v_a) <> v_saldo_ini - 21000 then
    raise exception 'FALLÓ (caso 15): se debería haber cobrado exactamente 21000, se cobró %',
      (select sum(monto) from public.balance_movimientos where reserva_id = v_comp and tipo = 'cobro_reserva');
  end if;
  raise notice 'OK (caso 15): completa con Balance cobra 21.000';

  -- ── Caso 16: cancelar devuelve todo ────────────────────────────
  execute 'set local role authenticated';
  v_j := public.cancelar_reserva(v_comp, 'Prueba 205');
  execute 'reset role';
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 16): no se pudo cancelar: %', v_j::text;
  end if;
  if (select coalesce(sum(monto), 0) from public.balance_movimientos where user_id = v_a) <> v_saldo_ini then
    raise exception 'FALLÓ (caso 16): el saldo debería volver a %, quedó en %', v_saldo_ini,
      (select sum(monto) from public.balance_movimientos where user_id = v_a);
  end if;
  raise notice 'OK (caso 16): cancelar devuelve los 21.000, cargo incluido';

  -- ── Caso 17: cuota entre 3 ─────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c20, v_fecha, time '11:00', 'jugadores', 'balance', 3,
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_res, v_b, 'jugador');
  perform public.invitar_participante_reserva(v_res, v_c, 'jugador');
  execute 'reset role';
  -- `cuota_de_reserva` no la ejecuta `authenticated` (migración 165).
  -- (b y c todavía no aceptan: para ellos es `null`, «no te toca».)
  if public.cuota_de_reserva(v_res, v_a) is distinct from 7000 then
    raise exception 'FALLÓ (caso 17): cuota_de_reserva debería ser 7000, es %', public.cuota_de_reserva(v_res, v_a);
  end if;
  execute 'set local role authenticated';
  v_j := public.autorizar_cobro_reserva(v_res, 6667);
  if (v_j->>'ok')::boolean is not false or (v_j->>'monto_esperado')::int is distinct from 7000 then
    raise exception 'FALLÓ (caso 17): 6667 debería rechazarse pidiendo 7000: %', v_j::text;
  end if;
  v_j := public.autorizar_cobro_reserva(v_res, 7000);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 17): 7000 debería entrar: %', v_j::text;
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_b, 'role', 'authenticated')::text);
  perform public.autorizar_cobro_reserva(v_res, 7000);
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_c, 'role', 'authenticated')::text);
  v_j := public.autorizar_cobro_reserva(v_res, 7000);
  execute 'reset role';
  if (v_j->>'confirmada')::boolean is not true then
    raise exception 'FALLÓ (caso 17): el último en autorizar debería confirmar: %', v_j::text;
  end if;
  if (select coalesce(sum(monto), 0) from public.balance_movimientos
       where reserva_id = v_res and tipo = 'cobro_reserva') <> -21000 then
    raise exception 'FALLÓ (caso 17): debería cobrarse 21000 entre los tres';
  end if;
  raise notice 'OK (caso 17): cuota 7.000, 6.667 rechazada, se cobran 21.000';

  -- ── Caso 18: capitanes ─────────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c28, v_fecha, time '12:00', 'capitanes', 'balance',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_cap := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_cap, v_b, 'capitan');
  execute 'reset role';
  if public.cuota_de_reserva(v_cap, v_a) is distinct from 14700 then
    raise exception 'FALLÓ (caso 18): cuota_de_reserva debería ser 14700, es %', public.cuota_de_reserva(v_cap, v_a);
  end if;

  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_b, 'role', 'authenticated')::text);
  v_j := public.autorizar_cobro_reserva(v_cap, 14000);
  if (v_j->>'ok')::boolean is not false or (v_j->>'monto_esperado')::int is distinct from 14700 then
    raise exception 'FALLÓ (caso 18): 14000 (la mitad de la cancha sola) debería rechazarse pidiendo 14700: %', v_j::text;
  end if;
  v_j := public.autorizar_cobro_reserva(v_cap, 14700);
  if (v_j->>'ok')::boolean is not true or (v_j->>'confirmada')::boolean then
    raise exception 'FALLÓ (caso 18): 14700 debería entrar sin confirmar todavía: %', v_j::text;
  end if;
  execute 'reset role';
  if public.cuota_de_reserva(v_cap, v_b) is distinct from 14700 then
    raise exception 'FALLÓ (caso 18): al capitán que aceptó le toca 14700, no %', public.cuota_de_reserva(v_cap, v_b);
  end if;
  execute 'set local role authenticated';

  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.detalle_reserva(v_cap);
  if (v_j->'reserva'->>'cuota')::int is distinct from 14700
     or (v_j->'reserva'->>'precio_total')::int is distinct from 28000
     or (v_j->'reserva'->>'cargo_servicio')::int is distinct from 1400
     or (v_j->'reserva'->>'total_jugador')::int is distinct from 29400
     or (v_j->>'listos')::int is distinct from 1 then
    raise exception 'FALLÓ (caso 18): detalle_reserva debería traer cuota 14700, precio 28000, cargo 1400, total 29400 y 1 listo: %',
      v_j::text;
  end if;
  select m.cuota, m.precio_total, m.cargo_servicio, m.total_jugador, m.listos
    into v_fila
    from public.mis_reservas() m where m.id = v_cap;
  if v_fila.cuota is distinct from 14700 or v_fila.precio_total is distinct from 28000
     or v_fila.cargo_servicio is distinct from 1400 or v_fila.total_jugador is distinct from 29400
     or v_fila.listos is distinct from 1 then
    raise exception 'FALLÓ (caso 18): mis_reservas debería traer cuota 14700, precio 28000, cargo 1400, total 29400 y 1 listo: %',
      row_to_json(v_fila)::text;
  end if;
  raise notice 'OK (caso 18): capitanes → mitad 14.700 en cuota_de_reserva, detalle_reserva y mis_reservas';

  -- ── Caso 19: el recordatorio no molesta al que ya autorizó ─────
  v_j := public.recordar_pago_reserva(v_cap);
  if (v_j->>'ok')::boolean is not false or v_j->>'reason' <> 'No falta nadie por confirmar.' then
    raise exception 'FALLÓ (caso 19): el capitán ya autorizó 14700, no hay a quién recordarle: %', v_j::text;
  end if;
  raise notice 'OK (caso 19): recordar_pago_reserva reconoce la mitad con cargo';

  v_j := public.autorizar_cobro_reserva(v_cap, 14700);
  execute 'reset role';
  if (v_j->>'confirmada')::boolean is not true
     or (select coalesce(sum(monto), 0) from public.balance_movimientos
          where reserva_id = v_cap and tipo = 'cobro_reserva') <> -29400 then
    raise exception 'FALLÓ (caso 18): con los dos capitanes debería confirmarse cobrando 29400: %', v_j::text;
  end if;

  -- ── Caso 20: sobrecobro ────────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c25, v_fecha, time '13:00', 'jugadores', 'balance', 4,
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_res, v_b, 'jugador');
  perform public.invitar_participante_reserva(v_res, v_c, 'jugador');
  perform public.invitar_participante_reserva(v_res, v_d, 'jugador');
  perform public.autorizar_cobro_reserva(v_res, 6563);
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_b, 'role', 'authenticated')::text);
  perform public.autorizar_cobro_reserva(v_res, 6563);
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_c, 'role', 'authenticated')::text);
  perform public.autorizar_cobro_reserva(v_res, 6563);
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_d, 'role', 'authenticated')::text);
  v_j := public.autorizar_cobro_reserva(v_res, 6563);
  execute 'reset role';
  if (v_j->>'confirmada')::boolean is not true then
    raise exception 'FALLÓ (caso 20): con los cuatro debería confirmarse: %', v_j::text;
  end if;
  select -coalesce(sum(monto), 0) into v_suma from public.balance_movimientos
   where reserva_id = v_res and tipo = 'cobro_reserva';
  if v_suma <> 26252 then
    raise exception 'FALLÓ (caso 20): 4 × 6563 = 26252, se cobró %', v_suma;
  end if;
  -- La regla, para cada dividida confirmada del arnés: lo cobrado nunca
  -- queda bajo lo que paga el jugador, ni lo supera por más de n − 1.
  for v_fila in
    select r.id, r.total_jugador,
           case when r.modalidad = 'capitanes' then 2 else r.n_jugadores end as n,
           -(select coalesce(sum(m.monto), 0) from public.balance_movimientos m
              where m.reserva_id = r.id and m.tipo = 'cobro_reserva') as cobrado
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
     where k.complejo_id = v_complejo and r.estado = 'confirmada' and r.modalidad <> 'completa'
  loop
    if v_fila.cobrado < v_fila.total_jugador or v_fila.cobrado > v_fila.total_jugador + v_fila.n - 1 then
      raise exception 'FALLÓ (caso 20): reserva % cobró % con total_jugador % y n %',
        v_fila.id, v_fila.cobrado, v_fila.total_jugador, v_fila.n;
    end if;
  end loop;
  raise notice 'OK (caso 20): lo cobrado queda entre total_jugador y total_jugador + n − 1';

  -- ── Caso 21: tarjeta ───────────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c20, v_fecha, time '14:00', 'completa', 'tarjeta',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  v_j := public.iniciar_pago_reserva(v_res);
  execute 'reset role';
  if (v_j->>'monto')::int is distinct from 21000 then
    raise exception 'FALLÓ (caso 21): iniciar_pago_reserva debería pedir 21000: %', v_j::text;
  end if;
  -- `confirmar_pago` la llama el webhook con service_role, no la app.
  v_j := public.confirmar_pago(v_j->>'orden_comercio');
  if v_j->>'resultado' <> 'confirmada'
     or (select estado from public.reservas where id = v_res) <> 'confirmada' then
    raise exception 'FALLÓ (caso 21): con 21000 pagados debería confirmarse: %', v_j::text;
  end if;

  execute 'set local role authenticated';
  v_j := public.crear_reserva(v_c20, v_fecha, time '15:00', 'completa', 'tarjeta',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  execute 'reset role';
  insert into public.pagos (user_id, reserva_id, monto, proveedor, orden_comercio)
  values (v_a, v_res, 20000, 'flow', 'QA205-' || v_res);
  v_j := public.confirmar_pago('QA205-' || v_res);
  if v_j->>'resultado' <> 'parcial' or (v_j->>'falta')::int is distinct from 1000
     or (select estado from public.reservas where id = v_res) = 'confirmada' then
    raise exception 'FALLÓ (caso 21): con 20000 pagados de 21000 debería quedar parcial (falta 1000): %', v_j::text;
  end if;
  raise notice 'OK (caso 21): la tarjeta confirma sólo con total_jugador pagado';

  -- ── Caso 22: reserva sin cargo ─────────────────────────────────
  v_res := gen_random_uuid();
  insert into public.reservas (
    id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, cargo_servicio, modalidad, medio_pago, estado
  ) values (
    v_res, v_c20, v_a, v_fecha, time '16:00', time '17:00',
    20000, 20000, 0, 'completa', 'balance', 'procesando'
  );
  if public.cuota_de_reserva(v_res, v_a) is distinct from 20000 then
    raise exception 'FALLÓ (caso 22): sin cargo, la cuota es el precio: %', public.cuota_de_reserva(v_res, v_a);
  end if;
  execute 'set local role authenticated';
  v_j := public.autorizar_cobro_reserva(v_res, 20000);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 22): sin cargo se autoriza el precio: %', v_j::text;
  end if;
  v_j := public.confirmar_reserva(v_res);
  execute 'reset role';
  if (v_j->>'ok')::boolean is not true
     or (select coalesce(sum(monto), 0) from public.balance_movimientos
          where reserva_id = v_res and tipo = 'cobro_reserva') <> -20000 then
    raise exception 'FALLÓ (caso 22): sin cargo se cobra exactamente 20000: %', v_j::text;
  end if;
  raise notice 'OK (caso 22): una reserva sin cargo cobra exactamente precio_total';

  -- ── Caso 23: recalcular la cuota ───────────────────────────────
  execute 'set local role authenticated';
  v_j := public.crear_reserva(v_c28, v_fecha, time '17:00', 'jugadores', 'balance', 3,
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  v_j := public.recalcular_cuota_reserva(v_res, 4);
  execute 'reset role';
  if (v_j->>'cuota')::int is distinct from 7350
     or (select cuota from public.reservas where id = v_res) is distinct from 7350 then
    raise exception 'FALLÓ (caso 23): 29400 entre 4 debería dar 7350: %', v_j::text;
  end if;
  raise notice 'OK (caso 23): recalcular reparte total_jugador';

  -- ── Caso 24: lo que ve el recinto ──────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_dueno, 'role', 'authenticated')::text);
  v_j := public.admin_reserva_detalle(v_cap);
  if (v_j->>'comision')::int is distinct from 0
     -- Desde la 279 paga la pasarela: 28.000 × 3,19 % + IVA = 1.063.
     or (v_j->>'descuento_pasarela')::int is distinct from 1063
     or (v_j->>'neto')::int is distinct from 26937
     or (v_j->>'precio_total')::int is distinct from 28000
     or (v_j::jsonb ? 'cargo_servicio') or (v_j::jsonb ? 'total_jugador') or (v_j::jsonb ? 'cuota') then
    raise exception 'FALLÓ (caso 24): el recinto debería ver comisión 0, pasarela 1063, neto 26937 y nada del cargo: %', v_j::text;
  end if;
  -- 24b: la de `jugadores` del caso 23 (cuota 7.350 con cargo): el recinto
  -- no ve ni el cargo, ni el total del jugador, ni la cuota que lo delata.
  v_j := public.admin_reserva_detalle(v_res);
  execute 'reset role';
  if (v_j->>'ok')::boolean is not true
     or (v_j->>'modalidad') <> 'jugadores'
     or (v_j->>'precio_total')::int is distinct from 28000
     or (v_j::jsonb ? 'cargo_servicio') or (v_j::jsonb ? 'total_jugador') or (v_j::jsonb ? 'cuota') then
    raise exception 'FALLÓ (caso 24b): el detalle del recinto de una jugadores no debe traer cargo, total ni cuota: %', v_j::text;
  end if;
  raise notice 'OK (caso 24): el recinto ve comisión 0 y neto = precio_total menos la pasarela, sin cargo, total ni cuota';

  -- ── Caso 25: anon no ejecuta las lecturas nuevas ───────────────
  execute 'set local role anon';
  begin
    perform * from public.mis_reservas();
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true; end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 25a): anon no debería ejecutar mis_reservas';
  end if;
  begin
    perform public.detalle_reserva(v_cap);
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true; end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 25b): anon no debería ejecutar detalle_reserva';
  end if;
  execute 'reset role';
  raise notice 'OK (caso 25)';

  -- ── Caso 26: mis_reservas de una completa trae la cuota entera ─
  -- Misma regla que `detalle_reserva`: lo que paga quien organiza.
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_a, 'role', 'authenticated')::text);
  v_j := public.crear_reserva(v_c20, v_fecha, time '18:00', 'completa', 'balance',
    p_contacto_nombre := 'QA 205', p_contacto_telefono := '+56911111111');
  v_res := (v_j->>'reserva_id')::uuid;
  select m.cuota, m.precio_total, m.cargo_servicio, m.total_jugador into v_fila
    from public.mis_reservas() m where m.id = v_res;
  v_j := public.detalle_reserva(v_res);
  execute 'reset role';
  if v_fila.cuota is distinct from 21000 or v_fila.precio_total is distinct from 20000
     or v_fila.cargo_servicio is distinct from 1000 or v_fila.total_jugador is distinct from 21000
     or (v_j->'reserva'->>'cuota')::int is distinct from v_fila.cuota then
    raise exception 'FALLÓ (caso 26): mis_reservas de una completa debería traer cuota 21000 (= detalle_reserva): % / %',
      row_to_json(v_fila)::text, (v_j->'reserva')::text;
  end if;
  raise notice 'OK (caso 26): mis_reservas.cuota de una completa = total_jugador, igual que detalle_reserva';

  -- ── Caso 27: la 205 no deshace los blindajes de la 176 y la 178 ─
  -- La 205 reescribe funciones que la 176 (organizador nulo → `is
  -- distinct from`) y la 178 (candado `saldo_del_pagador`) habían
  -- parchado en el cuerpo desplegado. Si se transcriben desde una copia
  -- vieja, esos arreglos se pierden sin que falle nada más.
  select string_agg(p.proname, ', ') into v_txt
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('cuota_de_reserva', 'detalle_reserva', 'recalcular_cuota_reserva',
                       'recordar_pago_reserva', 'autorizar_cobro_reserva', 'confirmar_reserva_interna')
     and p.prosrc ~ '(organizador_id\s*<>|<>\s*[a-z_]+\.organizador_id)';
  if v_txt is not null then
    raise exception 'FALLÓ (caso 27): comparan al organizador con <> (176): %', v_txt;
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'confirmar_reserva_interna'
       and position('saldo_del_pagador' in p.prosrc) > 0
  ) then
    raise exception 'FALLÓ (caso 27): confirmar_reserva_interna perdió el candado saldo_del_pagador (178)';
  end if;
  raise notice 'OK (caso 27): siguen los blindajes de la 176 y la 178';

  raise notice '=== TODOS LOS CASOS DE LA MIGRACIÓN 205 PASARON ===';
end $$;

rollback;

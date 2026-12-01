-- =============================================================
-- FutFinder — pruebas de la migración 214 (cobrar al unirse).
--
--   1. Poner la parte en una dividida la cobra en el momento.
--   2. Apretar dos veces no cobra dos veces.
--   3. Sin saldo no se une, y no se cobra nada.
--   4. Salirse devuelve la parte y avisa al organizador; el organizador no
--      puede «salirse» (cancela).
--   5. Que el organizador te saque devuelve la parte.
--   6. Cambiar la cuota devuelve a todos; cada uno vuelve a pagar la nueva.
--   7. Cancelar devuelve el NETO: quien pagó, recibió devolución y volvió a
--      pagar recibe una sola vez. La reserva queda en cero.
--   8. Si otro grupo confirma la hora, el grupo que se armaba se cierra
--      (`rechazada`) con la devolución de cada parte y su aviso.
--   9. Con todos, la reserva se confirma sin cobrar nada más.
--  10. Si la hora pasa sin completarse, vence y se devuelve todo.
--  11. Si el recinto cancela, devuelve el neto.
--  12. La tarjeta no sirve para una dividida.
--  13. Capitanes: cada uno paga su mitad al unirse; no tienen «Salirme».
--  14. Permisos: `devolver_parte_reserva` es interna; `anon` no se sale.
--
-- Corre como `authenticated` con varias cuentas. Termina en ROLLBACK.
-- =============================================================

begin;

-- Lecturas de control: miran TODA la reserva como `postgres` (la RLS de
-- `balance_movimientos` sólo le muestra a cada uno lo suyo). Se crean dentro
-- de la transacción y el ROLLBACK final las borra.
create function public.r214_neto(p_reserva uuid, p_user uuid default null) returns integer
language sql security definer set search_path = public as $$
  select coalesce(sum(monto), 0)::integer from public.balance_movimientos
   where reserva_id = p_reserva and (p_user is null or user_id = p_user) $$;
create function public.r214_cobros(p_reserva uuid, p_user uuid default null) returns integer
language sql security definer set search_path = public as $$
  select count(*)::integer from public.balance_movimientos
   where reserva_id = p_reserva and tipo = 'cobro_reserva' and (p_user is null or user_id = p_user) $$;
create function public.r214_saldo(p_user uuid) returns integer
language sql security definer set search_path = public as $$
  select coalesce(sum(monto), 0)::integer from public.balance_movimientos where user_id = p_user $$;
create function public.r214_vigentes(p_reserva uuid) returns integer
language sql security definer set search_path = public as $$
  select count(*)::integer from public.autorizaciones_cobro where reserva_id = p_reserva and vigente $$;
grant execute on function public.r214_neto(uuid, uuid), public.r214_cobros(uuid, uuid),
  public.r214_saldo(uuid), public.r214_vigentes(uuid) to authenticated;

do $$
declare
  v_dueno    uuid := gen_random_uuid();
  v_a        uuid := gen_random_uuid();
  v_b        uuid := gen_random_uuid();
  v_c        uuid := gen_random_uuid();
  v_d        uuid := gen_random_uuid();
  v_complejo uuid := gen_random_uuid();
  v_cancha   uuid := gen_random_uuid();
  v_fecha    date := (now() at time zone 'America/Santiago')::date + 20;
  v_j        json;
  v_r        uuid;
  v_r2       uuid;
  v_r3       uuid;
  v_n        integer;
  v_saldo_a  integer;
  v_rechazado boolean;
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r214-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_a, v_b, v_c, v_d]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 214', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 20k', 'futbol_7', 20000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_complejo, v_dueno, 'dueño', true, true, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '08:00', time '23:00' from generate_series(0, 6) as d;

  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b, v_c]) as u;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  values (v_d, 'carga', 5000, 'transferencia');

  set local role authenticated;

  -- ── Caso 1: cobra al poner la parte ──────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '10:00', 'jugadores', 'balance', 3,
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  if (select cuota from public.reservas where id = v_r) <> 7000 then
    raise exception 'FALLÓ (montaje): la cuota debería ser 7000';
  end if;
  v_j := public.autorizar_cobro_reserva(v_r, 7000);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 1): poner la parte debería funcionar: %', v_j;
  end if;
  if public.r214_neto(v_r, v_a) <> -7000 then
    raise exception 'FALLÓ (caso 1): al poner la parte se tiene que cobrar 7000';
  end if;
  raise notice 'OK (caso 1): se cobra al unirse';

  -- ── Caso 2: doble toque ──────────────────────────────────────
  v_j := public.autorizar_cobro_reserva(v_r, 7000);
  if (v_j->>'ok')::boolean is not true or (v_j->>'ya_pagado')::boolean is not true then
    raise exception 'FALLÓ (caso 2): el segundo toque debería decir ya_pagado: %', v_j;
  end if;
  v_n := public.r214_cobros(v_r, v_a);
  if v_n <> 1 then
    raise exception 'FALLÓ (caso 2): se cobró % veces', v_n;
  end if;
  raise notice 'OK (caso 2): dos toques, un cobro';

  -- ── Caso 3: sin saldo no se une ──────────────────────────────
  perform public.invitar_participante_reserva(v_r, v_d, 'jugador');
  perform set_config('request.jwt.claims', json_build_object('sub', v_d, 'role', 'authenticated')::text, true);
  v_j := public.autorizar_cobro_reserva(v_r, 7000);
  if (v_j->>'ok')::boolean is not false or v_j->>'reason' <> 'saldo_insuficiente' then
    raise exception 'FALLÓ (caso 3): sin saldo debería rechazarse con saldo_insuficiente: %', v_j;
  end if;
  if public.r214_cobros(v_r, v_d) > 0 then
    raise exception 'FALLÓ (caso 3): a quien no le alcanza no se le cobra nada';
  end if;
  perform public.rechazar_invitacion_reserva(v_r);
  raise notice 'OK (caso 3): sin saldo no se une';

  -- ── Caso 4: salirse ──────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  perform public.invitar_participante_reserva(v_r, v_b, 'jugador');
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  perform public.autorizar_cobro_reserva(v_r, 7000);
  v_j := public.salir_de_reserva(v_r);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 4): salirse debería funcionar: %', v_j;
  end if;
  if public.r214_neto(v_r, v_b) <> 0 then
    raise exception 'FALLÓ (caso 4): al salirse se devuelve la parte entera';
  end if;
  if exists (select 1 from public.reserva_participantes where reserva_id = v_r and user_id = v_b) then
    raise exception 'FALLÓ (caso 4): quien se sale deja el grupo';
  end if;
  reset role;
  if not exists (select 1 from public.notifications where user_id = v_a
                  and type = 'reserva_participante_salio' and data->>'reservaId' = v_r::text) then
    raise exception 'FALLÓ (caso 4): se le avisa al organizador';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.salir_de_reserva(v_r);
  if (v_j->>'ok')::boolean is not false then
    raise exception 'FALLÓ (caso 4): el organizador no se sale, cancela: %', v_j;
  end if;
  raise notice 'OK (caso 4): salirse devuelve y avisa';

  -- ── Caso 5: sacar ────────────────────────────────────────────
  perform public.invitar_participante_reserva(v_r, v_c, 'jugador');
  perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  perform public.autorizar_cobro_reserva(v_r, 7000);
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.quitar_participante_reserva(v_r, v_c);
  if (v_j->>'ok')::boolean is not true
     or public.r214_neto(v_r, v_c) <> 0 then
    raise exception 'FALLÓ (caso 5): a quien sacan se le devuelve: %', v_j;
  end if;
  reset role;
  if not exists (select 1 from public.notifications where user_id = v_c
                  and type = 'reserva_parte_devuelta' and data->>'reservaId' = v_r::text) then
    raise exception 'FALLÓ (caso 5): se le avisa la devolución';
  end if;
  set local role authenticated;
  raise notice 'OK (caso 5): sacar devuelve';

  -- ── Caso 6: cambio de cuota ──────────────────────────────────
  perform public.invitar_participante_reserva(v_r, v_b, 'jugador');
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  perform public.autorizar_cobro_reserva(v_r, 7000);
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.recalcular_cuota_reserva(v_r, 4);
  if (v_j->>'cuota')::int <> 5250 then
    raise exception 'FALLÓ (caso 6): 21000 entre 4 = 5250, vino %', v_j;
  end if;
  if public.r214_neto(v_r) <> 0 then
    raise exception 'FALLÓ (caso 6): al cambiar la cuota se devuelve a todos';
  end if;
  if public.r214_vigentes(v_r) > 0 then
    raise exception 'FALLÓ (caso 6): no queda ninguna parte vigente';
  end if;
  v_j := public.autorizar_cobro_reserva(v_r, 7000);
  if (v_j->>'ok')::boolean is not false then
    raise exception 'FALLÓ (caso 6): la cuota vieja ya no sirve: %', v_j;
  end if;
  perform public.autorizar_cobro_reserva(v_r, 5250);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  perform public.autorizar_cobro_reserva(v_r, 5250);
  if public.r214_neto(v_r) <> -10500 then
    raise exception 'FALLÓ (caso 6): después de volver a pagar van 10500 cobrados, hay %: %', public.r214_neto(v_r), '';
  end if;
  raise notice 'OK (caso 6): cambio de cuota devuelve y se vuelve a pagar';

  -- ── Caso 7: cancelar devuelve el neto ────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.cancelar_reserva(v_r, 'Prueba 214');
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 7): no se pudo cancelar: %', v_j;
  end if;
  if public.r214_neto(v_r) <> 0 then
    raise exception 'FALLÓ (caso 7): la reserva cancelada tiene que quedar en cero, quedó %',
      public.r214_neto(v_r);
  end if;
  if public.r214_saldo(v_b) <> 100000 then
    raise exception 'FALLÓ (caso 7): B tiene que volver a su saldo inicial, tiene %',
      public.r214_saldo(v_b);
  end if;
  raise notice 'OK (caso 7): cancelar devuelve el neto, una sola vez';

  -- ── Caso 8: otro grupo toma la hora ──────────────────────────
  v_j := public.crear_reserva(v_cancha, v_fecha, time '11:00', 'jugadores', 'balance', 2,
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r2 := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r2, 10500);
  perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '11:00', 'completa', 'balance',
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r3 := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r3, 21000);
  v_j := public.confirmar_reserva(v_r3);
  if (v_j->>'ok')::boolean is not true then
    raise exception 'FALLÓ (caso 8): la completa debería confirmarse: %', v_j;
  end if;
  reset role;
  if (select estado from public.reservas where id = v_r2) <> 'rechazada' then
    raise exception 'FALLÓ (caso 8): el grupo que se armaba queda rechazado, está %',
      (select estado from public.reservas where id = v_r2);
  end if;
  if public.r214_neto(v_r2) <> 0 then
    raise exception 'FALLÓ (caso 8): al grupo que perdió la hora se le devuelve todo';
  end if;
  if not exists (select 1 from public.notifications where user_id = v_a
                  and type = 'reserva_parte_devuelta' and data->>'reservaId' = v_r2::text) then
    raise exception 'FALLÓ (caso 8): se avisa la devolución';
  end if;
  set local role authenticated;
  raise notice 'OK (caso 8): otro grupo tomó la hora y se devolvió';

  -- ── Caso 9: con todos se confirma sin cobrar más ─────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '12:00', 'jugadores', 'balance', 2,
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_r, v_b, 'jugador');
  perform public.autorizar_cobro_reserva(v_r, 10500);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  v_j := public.autorizar_cobro_reserva(v_r, 10500);
  if (v_j->>'confirmada')::boolean is not true then
    raise exception 'FALLÓ (caso 9): el último en pagar confirma: %', v_j;
  end if;
  v_n := public.r214_cobros(v_r);
  if v_n <> 2 or public.r214_neto(v_r) <> -21000 then
    raise exception 'FALLÓ (caso 9): dos cobros de 10500 y nada más (hay %)', v_n;
  end if;
  raise notice 'OK (caso 9): confirmar no cobra de nuevo';

  -- ── Caso 10: vence la hora ───────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '13:00', 'jugadores', 'balance', 3,
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r, 7000);
  reset role;
  update public.reservas set fecha = (now() at time zone 'America/Santiago')::date - 1 where id = v_r;
  perform public.vencer_reservas_pasadas();
  if (select estado from public.reservas where id = v_r) <> 'vencida'
     or public.r214_neto(v_r) <> 0 then
    raise exception 'FALLÓ (caso 10): la que vence queda vencida y en cero';
  end if;
  set local role authenticated;
  raise notice 'OK (caso 10): vence y se devuelve';

  -- ── Caso 11: el recinto cancela ──────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '14:00', 'jugadores', 'balance', 3,
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r, 7000);
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  v_j := public.admin_cancelar_reserva(v_r, 'Se inundó la cancha, lo sentimos');
  if public.r214_neto(v_r) <> 0 then
    raise exception 'FALLÓ (caso 11): si el recinto cancela, se devuelve todo: %', v_j;
  end if;
  raise notice 'OK (caso 11): el recinto cancela y se devuelve';

  -- ── Caso 12: sin tarjeta en las divididas ────────────────────
  reset role;
  v_r := gen_random_uuid();
  insert into public.reservas (id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, modalidad, medio_pago, n_jugadores, cuota, estado)
  values (v_r, v_cancha, v_a, v_fecha, time '15:00', time '16:00', 20000, 20000,
          'jugadores', 'tarjeta', 2, 10000, 'armando');
  insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
  values (v_r, v_a, 'organizador', 'aceptado');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.iniciar_pago_reserva(v_r);
  if (v_j->>'ok')::boolean is not false then
    raise exception 'FALLÓ (caso 12): una dividida no se paga con tarjeta: %', v_j;
  end if;
  raise notice 'OK (caso 12): la tarjeta queda cerrada para las divididas';

  -- ── Caso 13: capitanes ───────────────────────────────────────
  v_j := public.crear_reserva(v_cancha, v_fecha, time '16:00', 'capitanes', 'balance',
    p_contacto_nombre := 'QA 214', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_r, v_b, 'capitan');
  perform public.autorizar_cobro_reserva(v_r, 10500);
  if public.r214_neto(v_r) <> -10500 then
    raise exception 'FALLÓ (caso 13): el capitán organizador paga su mitad al unirse';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  v_j := public.salir_de_reserva(v_r);
  if (v_j->>'ok')::boolean is not false then
    raise exception 'FALLÓ (caso 13): los capitanes no tienen «Salirme»: %', v_j;
  end if;
  v_j := public.autorizar_cobro_reserva(v_r, 10500);
  if (v_j->>'confirmada')::boolean is not true
     or public.r214_neto(v_r) <> -21000 then
    raise exception 'FALLÓ (caso 13): con los dos capitanes se confirma: %', v_j;
  end if;
  raise notice 'OK (caso 13): capitanes pagan al unirse';

  -- ── Caso 14: permisos ────────────────────────────────────────
  begin
    perform public.devolver_parte_reserva(v_r, v_b, 'x', 'x');
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 14): devolver_parte_reserva no puede llamarse desde la app';
  end if;
  reset role;
  set local role anon;
  begin
    perform public.salir_de_reserva(v_r);
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true;
  end;
  reset role;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 14): anon no se sale de nada';
  end if;
  raise notice 'OK (caso 14): permisos';

  raise notice '=== TODOS LOS CASOS DE LA MIGRACIÓN 214 PASARON ===';
end $$;

rollback;

-- =============================================================
-- FutFinder — pruebas del Balance FutFinder / monedero interno
-- (migración 56).
--
-- QUÉ SE PRUEBA:
--   0. `cargar_balance` ya no existe (219).
--   1. Una carga con tarjeta sin su pago no entra (219).
--   2. Un método de carga inválido se rechaza.
--   3-4. Las cargas manuales del equipo se acumulan, el saldo no se sobrescribe.
--   6. get_mi_balance() devuelve el saldo y los movimientos correctos,
--      y ninguno de otro usuario.
--   7. RLS: un usuario no puede leer los movimientos de otro
--      directamente (privacidad de saldos).
--   8-10. Los CHECK de la tabla no dejan pasar un signo equivocado ni
--      una carga con reserva asociada.
--   11. Un usuario sin ningún movimiento tiene saldo 0, no NULL ni error.
--
-- Requiere la migración 56 aplicada (usa `public.notifications` y
-- `public.profiles`, previas).
--
-- Cómo correr: pega este archivo completo en Supabase → SQL Editor →
-- Run. Todo corre en una transacción que termina en ROLLBACK. Si un
-- caso falla, la ejecución se corta con RAISE EXCEPTION indicando cuál.
-- =============================================================

begin;

do $$
declare
  v_user1 uuid := gen_random_uuid();
  v_user2 uuid := gen_random_uuid();

  v_j     json;
  v_count int;
  v_rechazado boolean;
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values
    ('00000000-0000-0000-0000-000000000000', v_user1, 'authenticated', 'authenticated', 'balance-u1-' || v_user1 || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''),
    ('00000000-0000-0000-0000-000000000000', v_user2, 'authenticated', 'authenticated', 'balance-u2-' || v_user2 || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');

  -- Desde la 219 `cargar_balance` NO EXISTE: era un tapón que acreditaba sin
  -- cobrar y se borró. Cargar saldo de verdad vive en `iniciar_carga_saldo`
  -- y `confirmar_pago` y se prueba en el arnés de la 219. Acá se comprueba
  -- que el tapón no volvió y que la tabla se sigue comportando.

  -- ── Caso 0: la función vieja no existe ────────────────────────────
  if to_regprocedure('public.cargar_balance(integer,text)') is not null then
    raise exception 'FALLÓ (caso 0): cargar_balance volvió a existir; la 219 la borró';
  end if;
  raise notice 'OK (caso 0): cargar_balance ya no existe (migración 219)';

  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_user1, 'role', 'authenticated')::text);

  -- ── Caso 1: una carga con tarjeta sin su pago no entra ────────────
  begin
    insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (v_user1, 'carga', 5000, 'tarjeta');
    v_rechazado := false;
  exception when check_violation then
    v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 1): una carga con tarjeta sin pago debería violar el CHECK';
  end if;
  raise notice 'OK (caso 1): una carga con tarjeta exige su pago';

  -- ── Caso 2: un método de carga inválido se rechaza ────────────────
  begin
    insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (v_user1, 'carga', 5000, 'bitcoin');
    v_rechazado := false;
  exception when check_violation then
    v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 2): un método de carga inválido debería rechazarse';
  end if;
  raise notice 'OK (caso 2): un método de carga inválido se rechaza';

  -- ── Casos 3 y 4: las cargas manuales del equipo se acumulan ───────
  -- (Así se siembra saldo de prueba: con `service_role`, nunca desde la app.)
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (v_user1, 'carga', 1000, 'transferencia');
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (v_user1, 'carga', 5000, 'transferencia');
  v_j := public.get_mi_balance();
  if (v_j->>'saldo')::int <> 6000 then
    raise exception 'FALLÓ (casos 3-4): dos cargas 1000+5000 deberían dejar saldo 6000, respondió %', v_j;
  end if;
  raise notice 'OK (casos 3-4): las cargas se acumulan, el saldo nunca se sobrescribe';

  -- ── Caso 6: get_mi_balance() devuelve lo propio, completo ─────────
  v_j := public.get_mi_balance();
  if (v_j->>'ok')::boolean is not true or (v_j->>'saldo')::int <> 6000 then
    raise exception 'FALLÓ (caso 6): get_mi_balance debería devolver saldo=6000, respondió %', v_j;
  end if;
  if json_array_length(v_j->'movimientos') <> 2 then
    raise exception 'FALLÓ (caso 6): get_mi_balance debería devolver los 2 movimientos propios, respondió %', v_j;
  end if;
  raise notice 'OK (caso 6): get_mi_balance devuelve saldo y movimientos propios completos';

  -- ── Caso 7: RLS — un usuario no lee los movimientos de otro ───────
  -- Vuelve el rol `authenticated`: de acá en adelante lo que se mide es la
  -- RLS, y `postgres` se la salta. Los casos anteriores corrían sin él
  -- sin cambiar de rol.
  execute format('set local role authenticated');
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_user2, 'role', 'authenticated')::text);
  select count(*) into v_count from public.balance_movimientos where user_id = v_user1;
  if v_count <> 0 then
    raise exception 'FALLÓ (caso 7): un usuario no debería poder leer los movimientos de otro';
  end if;
  v_j := public.get_mi_balance();
  if (v_j->>'saldo')::int <> 0 or json_array_length(v_j->'movimientos') <> 0 then
    raise exception 'FALLÓ (caso 7): get_mi_balance de v_user2 no debería ver nada de v_user1, respondió %', v_j;
  end if;
  raise notice 'OK (caso 7): RLS de balance_movimientos es estrictamente por dueño';

  -- ── Caso 8: el signo de "carga" tiene que ser positivo ────────────
  -- `balance_movimientos` no tiene policy de insert (solo escriben las
  -- RPC): estos tres casos prueban el CHECK de la tabla, no la RLS, así
  -- que el insert directo va sin rol acotado para no confundir un
  -- rechazo de RLS con el rechazo del CHECK que se quiere medir.
  reset role;
  begin
    insert into public.balance_movimientos (user_id, tipo, monto) values (v_user2, 'carga', -100);
    v_rechazado := false;
  exception when check_violation then
    v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 8): una carga con monto negativo debería violar el CHECK de signo';
  end if;
  raise notice 'OK (caso 8): el CHECK rechaza una carga con monto negativo';

  -- ── Caso 9: el signo de "cobro_reserva" tiene que ser negativo ────
  begin
    insert into public.balance_movimientos (user_id, tipo, monto) values (v_user2, 'cobro_reserva', 100);
    v_rechazado := false;
  exception when check_violation then
    v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 9): un cobro_reserva con monto positivo debería violar el CHECK de signo';
  end if;
  raise notice 'OK (caso 9): el CHECK rechaza un cobro_reserva con monto positivo';

  -- ── Caso 10: una "carga" no puede llevar reserva_id ───────────────
  begin
    insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
    values (v_user2, 'carga', 1000, gen_random_uuid());
    v_rechazado := false;
  exception when others then
    v_rechazado := true;
  end;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 10): una carga con reserva_id asociada debería rechazarse';
  end if;
  raise notice 'OK (caso 10): una carga no puede llevar reserva_id asociada';

  -- ── Caso 11: sin ningún movimiento, el saldo es 0, no error ───────
  v_j := public.get_mi_balance();
  if (v_j->>'ok')::boolean is not true or (v_j->>'saldo')::int <> 0 then
    raise exception 'FALLÓ (caso 11): un usuario sin movimientos debería tener saldo 0, respondió %', v_j;
  end if;
  raise notice 'OK (caso 11): un usuario sin movimientos tiene saldo 0';

  raise notice 'TODAS LAS PRUEBAS DE BALANCE FUTFINDER PASARON';
end $$;

rollback;

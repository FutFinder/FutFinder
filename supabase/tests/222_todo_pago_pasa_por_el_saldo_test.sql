-- =============================================================
-- FutFinder — pruebas de la migración 222 (todo pago pasa por el saldo).
--
--   A  Iniciar una carga PARA una reserva: sólo la organiza quien la paga, sólo
--      completas por saldo y vigentes; el monto lo calcula la base (lo que
--      falta, con el mínimo) y nunca el cliente; los topes nuevos se aplican.
--   B  Acreditar la carga PAGA la reserva en la misma transacción: queda
--      confirmada, el saldo queda en cero, y una segunda confirmación no
--      cobra de nuevo.
--   C  Si la reserva no se puede pagar (otro grupo tomó la hora, se canceló, el
--      saldo se gastó en el medio) la carga NO se deshace: el dinero queda en el
--      saldo, se avisa, y no queda nada «por devolver».
--   D  Devolver es devolver al saldo: cancelar una reserva pagada así deja el
--      dinero en el saldo.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r222 (caso text, ok boolean, detalle text);
grant all on r222 to authenticated, anon;

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v; execute 'reset role'; v := 'ok:' || coalesce(v, '');
  exception when others then execute 'reset role'; v := 'err:' || sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  u4 uuid := gen_random_uuid(); u5 uuid := gen_random_uuid(); u_admin uuid := gen_random_uuid();
  v_comp uuid; v_cancha uuid;
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_r5 uuid; v_r6 uuid; v_r7 uuid; v_rj uuid; v_rt uuid; v_rg uuid; v_rpast uuid; v_otro uuid;
  v_j json; r text; v_n int; v_saldo int;
  v_pago uuid; v_orden text; v_pago2 uuid;
  v_ord text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r222-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[u1, u2, u3, u4, u5, u_admin]) u;
  insert into public.profiles (id, username) select u, 'r222' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u1, u2, u3, u4, u5, u_admin]) u on conflict (id) do nothing;
  update auth.users set created_at = now() - interval '30 days' where id in (u1, u2, u3, u4, u5, u_admin);

  insert into public.complejos (nombre, comuna, latitud, longitud, publicado) values ('r222 recinto', 'Ñuñoa', -33.45, -70.6, true) returning id into v_comp;
  insert into public.complejo_admins (complejo_id, user_id, rol) values (v_comp, u_admin, 'dueño');
  insert into public.canchas_reservables (complejo_id, nombre, tipo, precio_hora) values (v_comp, 'r222 cancha', 'futbol_7', 30000) returning id into v_cancha;

  -- Una reserva «completa» por saldo: total $31.500 (cancha + cargo).
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u1, current_date + 300, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_r1;

  -- ════════════════ A. Iniciar una carga para una reserva ════════════════
  r := pg_temp.como(u2, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r1));
  insert into r222 values ('A1 sólo quien organiza la reserva la paga', r like 'ok:%Solo quien organiza%', r);

  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio, n_jugadores, cuota)
  values (v_cancha, u1, current_date + 301, '05:00', '06:00', 30000, 'jugadores', 'balance', 30000, 'armando', 1500, 5, 6300) returning id into v_rj;
  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_rj));
  insert into r222 values ('A2 una reserva dividida no se paga así (se paga al unirse)', r like 'ok:%no se paga completa con saldo%', r);

  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u1, current_date + 302, '05:00', '06:00', 30000, 'completa', 'tarjeta', 30000, 'armando', 1500) returning id into v_rt;
  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_rt));
  insert into r222 values ('A3 una reserva de tarjeta directa tampoco', r like 'ok:%no se paga completa con saldo%', r);

  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u1, current_date - 2, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_rpast;
  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_rpast));
  insert into r222 values ('A4 una hora que ya pasó no se paga', r like 'ok:%ya pasó%', r);

  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, gen_random_uuid()));
  insert into r222 values ('A5 una reserva que no existe', r like 'ok:%no existe%', r);

  -- Saldo $10.000: faltan $21.500.
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u1, 'carga', 10000, 'transferencia');
  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(99999, %L)::text$q$, v_r1));
  insert into r222 values ('A6 el monto lo calcula la base (lo que falta), NO el que manda el cliente',
    r like 'ok:%"ok" : true%"monto" : 21500%', r);
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u1 and estado = 'pendiente';
  insert into r222 values ('A7 el cobro queda atado a la reserva y sin reserva propia',
    (select para_reserva_id = v_r1 and reserva_id is null and monto = 21500 from public.pagos where id = v_pago), '');

  r := pg_temp.como(u1, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r1));
  select count(*) into v_n from public.pagos where user_id = u1 and estado = 'pendiente';
  insert into r222 values ('A8 tocar dos veces no abre dos cobros', r like 'ok:%"reusado" : true%' and v_n = 1, r || ' n=' || v_n);

  -- El saldo alcanza: no hace falta cargar.
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u3, 'carga', 40000, 'transferencia');
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u3, current_date + 303, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_r3;
  r := pg_temp.como(u3, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r3));
  insert into r222 values ('A9 si el saldo alcanza se dice que se pague con el saldo', r like 'ok:%"codigo" : "saldo_alcanza"%', r);
  select count(*) into v_n from public.pagos where user_id = u3;
  insert into r222 values ('A10 y no se abre ningún cobro', v_n = 0, 'n=' || v_n);

  -- El mínimo de carga: faltan $500, se carga $1.000 (el resto queda en el saldo).
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u4, 'carga', 31000, 'transferencia');
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u4, current_date + 304, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_r4;
  r := pg_temp.como(u4, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r4));
  insert into r222 values ('A11 si faltan menos del mínimo se carga el mínimo', r like 'ok:%"monto" : 1000%', r);

  -- Una reserva más cara que el máximo por carga.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u5, current_date + 305, '05:00', '06:00', 180000, 'completa', 'balance', 180000, 'armando', 1500) returning id into v_r5;
  r := pg_temp.como(u5, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r5));
  insert into r222 values ('A12 una reserva que necesita más que el máximo por carga se dice, y se rechaza',
    r like 'ok:%máximo por carga es $150.000%', r);

  -- Otro grupo ya tiene la hora.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio, confirmada_at)
  values (v_cancha, u_admin, current_date + 306, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'confirmada', 1500, now()) returning id into v_otro;
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u2, current_date + 306, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_r2;
  r := pg_temp.como(u2, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r2));
  insert into r222 values ('A13 si la hora ya es de otro grupo, ni siquiera se empieza a cobrar', r like 'ok:%Otro grupo tomó%', r);

  -- Los topes nuevos.
  r := pg_temp.como(u2, $q$select public.mis_limites_de_carga()::text$q$);
  insert into r222 values ('A14 los límites nuevos', r like 'ok:%"maximo": 150000%' and r like '%"saldo_maximo": 200000%', r);

  -- ════════════════ B. Acreditar la carga paga la reserva ════════════════
  v_j := public.confirmar_pago(v_orden, 'TOKENR222AAAAAAAAAAAA', '{"amount": 21500}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r222 values ('B1 acreditar la carga PAGA la reserva (cargada_y_pagada)', (v_j->>'ok')::boolean and v_j->>'resultado' = 'cargada_y_pagada', v_j::text);
  insert into r222 values ('B2 la reserva quedó confirmada', (select estado from public.reservas where id = v_r1) = 'confirmada', '');
  insert into r222 values ('B3 el saldo quedó en cero (10.000 + 21.500 - 31.500)', v_saldo = 0, 'saldo=' || v_saldo);
  select count(*) into v_n from public.balance_movimientos where user_id = u1 and (
         (tipo = 'carga' and monto = 21500 and pago_id = v_pago) or (tipo = 'cobro_reserva' and monto = -31500 and reserva_id = v_r1));
  insert into r222 values ('B4 el libro tiene la carga atada a su pago y el cobro de la reserva', v_n = 2, 'n=' || v_n);
  insert into r222 values ('B5 avisa que la reserva quedó confirmada',
    exists (select 1 from public.notifications where user_id = u1 and type = 'reserva_confirmada'), '');
  insert into r222 values ('B6 y no manda además un «Saldo cargado» suelto',
    not exists (select 1 from public.notifications where user_id = u1 and title = 'Saldo cargado'), '');
  v_j := public.confirmar_pago(v_orden, 'TOKENR222AAAAAAAAAAAA', '{"amount": 21500}'::jsonb);
  select count(*) into v_n from public.balance_movimientos where user_id = u1 and tipo = 'cobro_reserva';
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r222 values ('B7 el aviso repetido no cobra otra vez la reserva', (v_j->>'ya_estaba')::boolean and v_n = 1 and v_saldo = 0, v_j::text || ' saldo=' || v_saldo);

  -- El mínimo de carga: sobra $500 en el saldo.
  select id, orden_comercio into v_pago2, v_ord from public.pagos where user_id = u4 and estado = 'pendiente';
  v_j := public.confirmar_pago(v_ord, 'TOKENR222MINIMO000000', '{"amount": 1000}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u4;
  insert into r222 values ('B8 con el mínimo de carga la reserva se paga y sobran $500 de saldo', v_j->>'resultado' = 'cargada_y_pagada' and v_saldo = 500, v_j::text || ' saldo=' || v_saldo);

  -- ════════════════ C. Cuando la reserva no se puede pagar ════════════════
  -- C1: mientras pagaba, otro grupo confirmó la misma hora.
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u2, 'carga', 5000, 'transferencia');
  update public.reservas set fecha = current_date + 307 where id = v_otro;   -- la hora estaba libre al empezar
  r := pg_temp.como(u2, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r2));
  insert into r222 values ('C0 con la hora libre sí se empieza (monto = 31.500 - 5.000)', r like 'ok:%"monto" : 26500%', r);
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u2 and estado = 'pendiente';
  update public.reservas set fecha = current_date + 306 where id = v_otro;   -- y ahora el otro la toma
  v_j := public.confirmar_pago(v_orden, 'TOKENR222BBBBBBBBBBBB', '{"amount": 26500}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u2;
  insert into r222 values ('C1 si otro grupo tomó la hora, la carga NO se deshace: queda en el saldo', (v_j->>'ok')::boolean and v_j->>'resultado' = 'cargada' and v_saldo = 31500, v_j::text || ' saldo=' || v_saldo);
  insert into r222 values ('C2 la reserva no se confirmó y no se cobró nada', (select estado from public.reservas where id = v_r2) <> 'confirmada'
    and not exists (select 1 from public.balance_movimientos where user_id = u2 and tipo = 'cobro_reserva'), '');
  insert into r222 values ('C3 se le avisa que el dinero está en su saldo',
    exists (select 1 from public.notifications where user_id = u2 and title = 'No pudimos tomar esa hora' and body like '%en tu saldo%'), '');
  insert into r222 values ('C4 y NO queda nada «por devolver» a mano',
    (select estado from public.pagos where id = v_pago) = 'pagado' and not exists (select 1 from public.pagos where user_id = u2 and estado = 'reversar'), '');
  insert into r222 values ('C5 la autorización de la reserva fallida no queda vigente',
    not exists (select 1 from public.autorizaciones_cobro where reserva_id = v_r2 and vigente), '');

  -- C2: la reserva se canceló mientras pagaba.
  update public.balance_movimientos set monto = 10000 where user_id = u3 and tipo = 'carga';   -- u3 tenía 40.000: ahora faltan 21.500
  r := pg_temp.como(u3, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r3));
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u3 and estado = 'pendiente';
  update public.reservas set estado = 'cancelada' where id = v_r3;
  v_j := public.confirmar_pago(v_orden, 'TOKENR222CCCCCCCCCCCC', '{"amount": 21500}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u3;
  insert into r222 values ('C6 si la reserva se canceló mientras pagaba, el dinero queda en el saldo', v_j->>'resultado' = 'cargada' and v_saldo = 31500, v_j::text || ' saldo=' || v_saldo);
  insert into r222 values ('C7 con un aviso que no dice «otro grupo»',
    exists (select 1 from public.notifications where user_id = u3 and title = 'No pudimos confirmar tu reserva'), '');

  -- C3: el saldo se gastó en otra cosa mientras pagaba.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
  values (v_cancha, u5, current_date + 308, '05:00', '06:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_r6;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u5, 'carga', 10000, 'transferencia');
  r := pg_temp.como(u5, format($q$select public.iniciar_carga_saldo(null, %L)::text$q$, v_r6));
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u5 and estado = 'pendiente' and para_reserva_id = v_r6;
  insert into public.balance_movimientos (user_id, tipo, monto) values (u5, 'cobro_reserva', -9000);   -- se gastó otra cosa
  v_j := public.confirmar_pago(v_orden, 'TOKENR222DDDDDDDDDDDD', '{"amount": 21500}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u5;
  insert into r222 values ('C8 si el saldo ya no alcanza, la reserva no se paga y el dinero queda en el saldo',
    v_j->>'resultado' = 'cargada' and v_saldo = 22500 and (select estado from public.reservas where id = v_r6) <> 'confirmada', v_j::text || ' saldo=' || v_saldo);

  -- ════════════════ D. Devolver es devolver al saldo ════════════════
  r := pg_temp.como(u_admin, format($q$select public.admin_cancelar_reserva(%L, 'Cierre por mantención de la cancha')::text$q$, v_r1));
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r222 values ('D1 cancelar una reserva pagada así devuelve al SALDO', v_saldo = 31500 and exists (
    select 1 from public.balance_movimientos where user_id = u1 and reserva_id = v_r1 and monto = 31500), r || ' saldo=' || v_saldo);
  insert into r222 values ('D2 y no deja ningún pago «por devolver»', not exists (select 1 from public.pagos where user_id = u1 and estado = 'reversar'), '');

  -- La carga sin reserva sigue igual que antes.
  r := pg_temp.como(u4, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r222 values ('E1 una carga común (sin reserva) sigue funcionando', r like 'ok:%"ok" : true%' and r like '%"para_reserva_id" : null%', r);
  r := pg_temp.como(u4, $q$select public.iniciar_carga_saldo(null)::text$q$);
  insert into r222 values ('E2 sin monto ni reserva se rechaza', r like 'ok:%Monto inválido%', r);
end $$;

select caso, ok, detalle from r222 order by length(split_part(caso, ' ', 1)), caso;

do $$
declare v_mal text;
begin
  select string_agg(caso, '; ') into v_mal from r222 where ok is not true;
  if v_mal is not null then
    raise exception 'FALLARON casos de la 222: %', v_mal;
  end if;
end $$;

rollback;

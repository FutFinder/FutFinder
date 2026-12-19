-- =============================================================
-- FutFinder — pruebas de la migración 219 (cargar saldo, con candados).
--
-- Es un arnés de ATAQUE: cada caso es algo que alguien intentaría para
-- tener saldo que no pagó, y tiene que fallar.
--
--   A  Las puertas: la app (authenticated) y anon no escriben en las tablas
--      del dinero ni ejecutan lo que acredita; sólo `confirmar_pago` escribe
--      cargas en el libro; el catálogo no concede escritura.
--   B  El libro se defiende solo: una carga con tarjeta sin su pago, con un
--      pago sin cobrar, de otro usuario o de otro monto, no entra; un pago
--      no acredita dos veces; un contracargo sólo anula una carga real.
--   C  Iniciar una carga: mínimo, máximo, tope de saldo, tope diario (con
--      la regla de cuenta nueva), un solo pendiente por persona.
--   D  Flow confirma: acredita una vez, notifica, es idempotente; un cobro
--      que no se puede acreditar queda para devolver y NO suma saldo.
--   E  Contracargo: resta lo acreditado, una sola vez, y SÓLO si el saldo sigue ahí.
--   F  La alarma ve cada anomalía.
--
-- Lo que este arnés NO ve: dos transacciones a la vez (corre en una sola).
-- La carrera se cubre con el candado `saldo_del_pagador`, comprobado por
-- presencia.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r219 (caso text, ok boolean, detalle text);
grant all on r219 to authenticated, anon;

-- Corre una consulta con la sesión de `p_uid` (null = anon) y dice cómo salió.
create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
    execute 'set local role authenticated';
  end if;
  begin
    execute p_sql into v; execute 'reset role'; v := 'ok:' || coalesce(v, '');
  exception when others then execute 'reset role'; v := 'err:' || sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

-- Igual, para sentencias que no devuelven nada (DML, truncate).
create or replace function pg_temp.como_sin_resultado(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
    execute 'set local role authenticated';
  end if;
  begin
    execute p_sql; execute 'reset role'; v := 'ok';
  exception when others then execute 'reset role'; v := 'err:' || sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u1 uuid := gen_random_uuid();   -- cuenta vieja
  u2 uuid := gen_random_uuid();   -- cuenta nueva
  u3 uuid := gen_random_uuid();   -- otro usuario
  r text; v_j json; v_n int; v_saldo int; t text;
  v_pago uuid; v_pago2 uuid; v_pago3 uuid; v_orden text; v_orden2 text;
  v_mov uuid; v_aud json;
  v_extra text[];
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r219-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[u1, u2, u3]) u;
  insert into public.profiles (id, username) select u, 'r219' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u1, u2, u3]) u on conflict (id) do nothing;
  update auth.users set created_at = now() - interval '30 days' where id = u1;

  -- ════════════════ A. Las puertas ════════════════
  r := pg_temp.como_sin_resultado(u1, format($q$insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (%L, 'carga', 999999, 'transferencia')$q$, u1));
  insert into r219 values ('A1 la app no escribe en el libro del saldo', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, format($q$update public.balance_movimientos set monto = 999999 where user_id = %L$q$, u1));
  insert into r219 values ('A2 ni lo edita', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, $q$delete from public.balance_movimientos$q$);
  insert into r219 values ('A3 ni lo borra', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, $q$truncate public.balance_movimientos$q$);
  insert into r219 values ('A4 ni lo vacía', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, format($q$insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado) values (%L, 50000, 'flow', 'ATAQUE-1', 'pagado')$q$, u1));
  insert into r219 values ('A5 la app no inventa un pago ya pagado', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, $q$update public.pagos set estado = 'pagado'$q$);
  insert into r219 values ('A6 ni cambia el estado de un pago', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, format($q$insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente) values (gen_random_uuid(), %L, 1, true)$q$, u1));
  insert into r219 values ('A7 ni escribe autorizaciones de cobro', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(u1, format($q$update public.reservas set estado = 'confirmada' where organizador_id = %L$q$, u1));
  insert into r219 values ('A8 ni confirma reservas a mano', r like 'err:42501%', r);
  r := pg_temp.como_sin_resultado(null, format($q$insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (%L, 'carga', 5, 'transferencia')$q$, u1));
  insert into r219 values ('A9 anon tampoco escribe', r like 'err:42501%', r);

  r := pg_temp.como(u1, $q$select public.confirmar_pago('X', 'T', '{}'::jsonb)::text$q$);
  insert into r219 values ('A10 la app no ejecuta confirmar_pago', r like 'err:42501%', r);
  r := pg_temp.como(u1, format($q$select public.revertir_carga(%L, 'x')::text$q$, gen_random_uuid()));
  insert into r219 values ('A11 ni revertir_carga', r like 'err:42501%', r);
  r := pg_temp.como(u1, $q$select public.auditar_saldos()::text$q$);
  insert into r219 values ('A12 ni auditar_saldos', r like 'err:42501%', r);
  r := pg_temp.como(null, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r219 values ('A13 anon no inicia cargas', r like 'err:42501%', r);
  r := pg_temp.como(null, $q$select public.mis_limites_de_carga()::text$q$);
  insert into r219 values ('A14 ni lee límites', r like 'err:42501%', r);
  insert into r219 values ('A15 cargar_balance ya no existe', to_regprocedure('public.cargar_balance(integer,text)') is null, '');

  -- El catálogo: ninguna tabla del dinero concede escritura a la app.
  select string_agg(table_name || ':' || grantee || ':' || privilege_type, ', ') into t
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name in ('balance_movimientos', 'pagos', 'autorizaciones_cobro', 'reservas', 'reserva_participantes', 'auditorias_de_saldo')
     and grantee in ('anon', 'authenticated', 'PUBLIC')
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
  insert into r219 values ('A16 ninguna tabla del dinero concede escritura a la app', t is null, coalesce(t, ''));
  select string_agg(grantee || ':' || privilege_type, ', ') into t
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'auditorias_de_saldo' and grantee in ('anon', 'authenticated');
  insert into r219 values ('A17 la bitácora de la auditoría no se ve desde la app', t is null, coalesce(t, ''));

  -- Quien escribe en el libro: sólo la lista conocida. Una función nueva que
  -- lo haga rompe esto y obliga a revisarla.
  select array_agg(p.proname order by p.proname) into v_extra
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prokind = 'f'
     and p.prosrc ~* 'insert\s+into\s+(public\.)?balance_movimientos'
     and p.proname not in ('admin_cancelar_reserva', 'autorizar_cobro_reserva', 'cancelar_reserva_interna',
                           'confirmar_reserva_interna', 'devolver_parte_reserva', 'confirmar_pago', 'revertir_carga');
  insert into r219 values ('A18 ninguna función desconocida escribe en el libro', v_extra is null, coalesce(array_to_string(v_extra, ', '), ''));
  select array_agg(p.proname order by p.proname) into v_extra
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prokind = 'f'
     and p.prosrc ~* 'insert\s+into\s+(public\.)?balance_movimientos[^;]*''carga'''
     and p.proname <> 'confirmar_pago';
  insert into r219 values ('A19 sólo confirmar_pago acredita cargas', v_extra is null, coalesce(array_to_string(v_extra, ', '), ''));
  select array_agg(p.proname order by p.proname) into v_extra
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('confirmar_pago', 'revertir_carga', 'auditar_saldos', 'registrar_auditoria_de_saldo',
                       'anotar_referencia_pago', 'rechazar_pago', 'pago_cobrado_sin_reserva')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  insert into r219 values ('A20 las funciones del dinero son sólo del servidor', v_extra is null, coalesce(array_to_string(v_extra, ', '), ''));

  -- ════════════════ B. El libro se defiende solo ════════════════
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado) values (u1, 5000, 'flow', 'R219-B-PEND', 'pendiente') returning id into v_pago;
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u1, 7000, 'flow', 'R219-B-PAGADO', 'pagado', now()) returning id into v_pago2;

  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u1, 'carga', 5000, 'tarjeta'); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B1 una carga con tarjeta sin pago no entra', r = 'rechazada', r);

  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 5000, 'tarjeta', v_pago); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B2 ni con un pago que todavía no se cobró', r = 'rechazada', r);

  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 70000, 'tarjeta', v_pago2); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B3 ni por más de lo que se cobró', r = 'rechazada', r);

  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u3, 'carga', 7000, 'tarjeta', v_pago2); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B4 ni a nombre de otra persona', r = 'rechazada', r);

  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 7000, 'transferencia', v_pago2); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B5 el pago no se cuelga de una carga manual', r = 'rechazada', r);

  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 7000, 'tarjeta', v_pago2) returning id into v_mov;
  insert into r219 values ('B6 control: con su pago pagado, mismo usuario y monto, sí entra', v_mov is not null, '');
  begin insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 7000, 'tarjeta', v_pago2); r := 'entró';
  exception when unique_violation then r := 'rechazada'; end;
  insert into r219 values ('B7 un pago no acredita dos veces', r = 'rechazada', r);

  begin insert into public.balance_movimientos (user_id, tipo, monto, pago_id) values (u1, 'contracargo', -7000, v_pago); r := 'entró';
  exception when others then r := 'rechazada ' || sqlstate; end;
  insert into r219 values ('B8 un contracargo sin carga detrás no entra', r like 'rechazada%', r);
  begin insert into public.balance_movimientos (user_id, tipo, monto, pago_id) values (u1, 'contracargo', -1, v_pago2); r := 'entró';
  exception when others then r := 'rechazada ' || sqlstate; end;
  insert into r219 values ('B9 ni por otro monto', r like 'rechazada%', r);
  begin insert into public.balance_movimientos (user_id, tipo, monto) values (u1, 'contracargo', -7000); r := 'entró';
  exception when check_violation then r := 'rechazada'; end;
  insert into r219 values ('B10 ni sin pago', r = 'rechazada', r);

  -- Se deshace lo sembrado en B para que C parta limpio.
  delete from public.balance_movimientos where user_id in (u1, u2, u3);
  delete from public.pagos where user_id in (u1, u2, u3);

  -- ════════════════ C. Iniciar una carga ════════════════
  r := pg_temp.como(null, $q$select 1$q$);  -- deja el rol en orden
  perform set_config('request.jwt.claims', '', true);
  v_j := public.iniciar_carga_saldo(5000);
  insert into r219 values ('C1 sin sesión no se inicia', (v_j->>'ok')::boolean is false and v_j->>'reason' = 'No autenticado', v_j::text);

  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(999)::text$q$);
  insert into r219 values ('C2 bajo el mínimo se rechaza', r like 'ok:%mínima es $1.000%', r);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(150001)::text$q$);
  insert into r219 values ('C3 sobre el máximo se rechaza', r like 'ok:%máxima es $150.000%', r);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(-5000)::text$q$);
  insert into r219 values ('C4 un monto negativo se rechaza', r like 'ok:%"ok" : false%', r);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(null)::text$q$);
  insert into r219 values ('C5 un monto vacío se rechaza', r like 'ok:%"ok" : false%', r);
  select count(*) into v_n from public.pagos where user_id = u1;
  insert into r219 values ('C6 ningún rechazo dejó un pago', v_n = 0, 'n=' || v_n);

  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r219 values ('C7 una carga válida crea su cobro', r like 'ok:%"ok" : true%"reusado" : false%', r);
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u1 and reserva_id is null and estado = 'pendiente';
  insert into r219 values ('C8 sin reserva, con orden propia', v_pago is not null and v_orden like 'FF-C-%' and length(v_orden) <= 45, v_orden);

  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  select count(*) into v_n from public.pagos where user_id = u1 and estado = 'pendiente';
  insert into r219 values ('C9 tocar dos veces no abre dos cobros', r like 'ok:%"reusado" : true%' and v_n = 1, r || ' n=' || v_n);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(8000)::text$q$);
  select monto into v_n from public.pagos where id = v_pago;
  insert into r219 values ('C10 cambiar el monto reusa el pendiente y lo ajusta', r like 'ok:%"reusado" : true%' and v_n = 8000, r || ' monto=' || v_n);

  r := pg_temp.como(u1, $q$select public.mis_limites_de_carga()::text$q$);
  insert into r219 values ('C11 la pantalla lee sus límites', r like 'ok:%"minimo": 1000%' and r like '%"maximo": 150000%' and r like '%"saldo_maximo": 200000%', r);

  -- Tope de saldo: con $195.000 ya cargados sólo caben $5.000 más.
  delete from public.pagos where user_id = u1;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u1, 'carga', 195000, 'transferencia');
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(10000)::text$q$);
  insert into r219 values ('C12 el saldo no pasa del tope', r like 'ok:%no puede pasar de $200.000%"puede_cargar_hasta" : 5000%', r);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r219 values ('C13 lo que cabe, sí', r like 'ok:%"ok" : true%', r);
  delete from public.pagos where user_id = u1;
  delete from public.balance_movimientos where user_id = u1;

  -- Tope diario (cuenta vieja: $200.000).
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u1, 100000, 'flow', 'R219-C-D1', 'pagado', now());
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u1, 95000, 'flow', 'R219-C-D2', 'pagado', now());
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(10000)::text$q$);
  insert into r219 values ('C14 el tope del día corta', r like 'ok:%límite de carga de hoy%', r);
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r219 values ('C15 lo que cabe en el día, sí', r like 'ok:%"ok" : true%', r);
  delete from public.pagos where user_id = u1;

  -- Cuenta nueva: $100.000 por día.
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u2, 95000, 'flow', 'R219-C-N1', 'pagado', now());
  r := pg_temp.como(u2, $q$select public.iniciar_carga_saldo(10000)::text$q$);
  insert into r219 values ('C16 una cuenta nueva tiene el tope más bajo', r like 'ok:%límite de carga de hoy ($100.000)%', r);
  r := pg_temp.como(u2, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  insert into r219 values ('C17 lo que cabe, sí', r like 'ok:%"ok" : true%', r);
  delete from public.pagos where user_id = u2;

  -- Un pago que hay que devolver también cuenta contra el tope del día.
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u2, 100000, 'flow', 'R219-C-N2', 'reversar', now());
  r := pg_temp.como(u2, $q$select public.iniciar_carga_saldo(1000)::text$q$);
  insert into r219 values ('C18 un cobro por devolver no libera cupo', r like 'ok:%límite de carga de hoy%', r);
  delete from public.pagos where user_id = u2;

  -- Pruebas de tarjetas: 5 cobros rechazados en el día cortan las cargas.
  for i in 1 .. 4 loop
    insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado) values (u3, 1000, 'flow', 'R219-C-F' || i, 'fallido');
  end loop;
  r := pg_temp.como(u3, $q$select public.iniciar_carga_saldo(1000)::text$q$);
  insert into r219 values ('C19 con 4 rechazados todavía se puede', r like 'ok:%"ok" : true%', r);
  delete from public.pagos where user_id = u3 and estado = 'pendiente';
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado) values (u3, 1000, 'flow', 'R219-C-F5', 'fallido');
  r := pg_temp.como(u3, $q$select public.iniciar_carga_saldo(1000)::text$q$);
  insert into r219 values ('C20 con 5 rechazados en el día se corta', r like 'ok:%pagos rechazados hoy%"puede_cargar_hasta" : 0%', r);
  r := pg_temp.como(u3, $q$select public.mis_limites_de_carga()::text$q$);
  insert into r219 values ('C21 y la pantalla lo sabe', r like 'ok:%"limita": "intentos"%', r);
  delete from public.pagos where user_id = u3;

  -- ════════════════ D. Flow confirma ════════════════
  r := pg_temp.como(u1, $q$select public.iniciar_carga_saldo(8000)::text$q$);
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u1 and estado = 'pendiente';
  v_j := public.confirmar_pago(v_orden, 'TOKENR219AAAAAAAAAA', '{"amount": 8000}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r219 values ('D1 confirmar acredita el saldo', (v_j->>'ok')::boolean and v_j->>'resultado' = 'cargada' and v_saldo = 8000, v_j::text || ' saldo=' || v_saldo);
  select count(*) into v_n from public.balance_movimientos where pago_id = v_pago and tipo = 'carga' and metodo_carga = 'tarjeta';
  insert into r219 values ('D2 el movimiento queda atado a su pago', v_n = 1, 'n=' || v_n);
  insert into r219 values ('D3 y avisa a la persona', exists (select 1 from public.notifications where user_id = u1 and type = 'balance_cargado' and data->>'pagoId' = v_pago::text), '');
  v_j := public.confirmar_pago(v_orden, 'TOKENR219AAAAAAAAAA', '{"amount": 8000}'::jsonb);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r219 values ('D4 el aviso repetido no acredita otra vez', (v_j->>'ya_estaba')::boolean and v_saldo = 8000, v_j::text || ' saldo=' || v_saldo);

  -- Un enlace viejo que igual se pagó: queda por devolver y NO suma.
  r := pg_temp.como(u3, $q$select public.iniciar_carga_saldo(3000)::text$q$);
  select id, orden_comercio into v_pago3, v_orden2 from public.pagos where user_id = u3 and estado = 'pendiente';
  perform public.rechazar_pago(v_orden2, 'expirado', null);
  v_j := public.confirmar_pago(v_orden2, 'TOKENR219BBBBBBBBBB', '{}'::jsonb);
  insert into r219 values ('D5 confirmar un pago ya expirado no acredita', (v_j->>'ok')::boolean is false, v_j::text);
  v_j := public.pago_cobrado_sin_reserva(v_orden2, 'TOKENR219BBBBBBBBBB', '{}'::jsonb, 'Cobrado cuando el pago ya no estaba pendiente');
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u3;
  insert into r219 values ('D6 queda para devolver y sin saldo', (v_j->>'ok')::boolean and (select estado from public.pagos where id = v_pago3) = 'reversar' and v_saldo = 0, v_j::text || ' saldo=' || v_saldo);
  insert into r219 values ('D7 el aviso habla de cargar saldo, no de una reserva',
    exists (select 1 from public.notifications where user_id = u3 and title = 'Te devolveremos un pago' and body like '%cargar saldo%'), '');

  -- Un monto que no coincide NO pasa por confirmar_pago (lo frena flowPagos);
  -- acá se comprueba que, aun así, el libro no acepta otro monto.
  begin
    insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id) values (u1, 'carga', 99999, 'tarjeta', v_pago);
    r := 'entró';
  exception when others then r := 'rechazada ' || sqlstate; end;
  insert into r219 values ('D8 ni forzando el monto sobre un pago ya acreditado', r like 'rechazada%', r);

  -- ════════════════ E. Contracargo ════════════════
  v_j := public.revertir_carga(v_pago, 'Contracargo de prueba');
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u1;
  insert into r219 values ('E1 el contracargo resta lo acreditado', (v_j->>'ok')::boolean and v_saldo = 0 and (select estado from public.pagos where id = v_pago) = 'reversado', v_j::text || ' saldo=' || v_saldo);
  v_j := public.revertir_carga(v_pago, 'otra vez');
  select count(*) into v_n from public.balance_movimientos where pago_id = v_pago and tipo = 'contracargo';
  insert into r219 values ('E2 una sola vez', (v_j->>'ya_estaba')::boolean and v_n = 1, v_j::text || ' n=' || v_n);
  v_j := public.revertir_carga(v_pago3, 'no se acreditó');
  insert into r219 values ('E3 una carga que nunca se acreditó no se revierte', (v_j->>'ok')::boolean is false, v_j::text);

  -- Si el saldo ya se gastó, NO se revierte: no hay nada que restar y el
  -- saldo nunca queda negativo.
  delete from public.balance_movimientos where user_id = u2;
  r := pg_temp.como(u2, $q$select public.iniciar_carga_saldo(5000)::text$q$);
  select id, orden_comercio into v_pago, v_orden from public.pagos where user_id = u2 and estado = 'pendiente';
  perform public.confirmar_pago(v_orden, 'TOKENR219CCCCCCCCCC', '{}'::jsonb);
  insert into public.balance_movimientos (user_id, tipo, monto) values (u2, 'cobro_reserva', -5000);
  v_j := public.revertir_carga(v_pago, 'Contracargo tras gastar');
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u2;
  insert into r219 values ('E4 si el saldo ya se gastó, no se revierte', (v_j->>'ok')::boolean is false and v_j->>'reason' = 'saldo_gastado' and v_saldo = 0, v_j::text || ' saldo=' || v_saldo);
  select count(*) into v_n from public.balance_movimientos where pago_id = v_pago and tipo = 'contracargo';
  insert into r219 values ('E5 y no deja ningún contracargo ni cambia el pago', v_n = 0 and (select estado from public.pagos where id = v_pago) = 'pagado', 'n=' || v_n);
  -- Con la mitad gastada tampoco: es todo o nada.
  insert into public.balance_movimientos (user_id, tipo, monto) values (u2, 'devolucion_reserva', 2000);
  v_j := public.revertir_carga(v_pago, 'Contracargo con saldo parcial');
  insert into r219 values ('E6 con saldo parcial tampoco', (v_j->>'ok')::boolean is false and (v_j->>'saldo')::int = 2000, v_j::text);
  -- Si el saldo vuelve a cubrir la carga (devoluciones), sí se revierte.
  insert into public.balance_movimientos (user_id, tipo, monto) values (u2, 'devolucion_reserva', 3000);
  v_j := public.revertir_carga(v_pago, 'Contracargo con el saldo completo');
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u2;
  insert into r219 values ('E7 con el saldo completo, sí', (v_j->>'ok')::boolean and v_saldo = 0, v_j::text || ' saldo=' || v_saldo);

  -- ════════════════ F. La alarma ════════════════
  -- Ya no puede pasar por `revertir_carga`; se fuerza a mano para comprobar que,
  -- si algún día pasara por otro camino, la alarma lo ve.
  insert into public.balance_movimientos (user_id, tipo, monto) values (u2, 'cobro_reserva', -5000);
  v_aud := public.auditar_saldos();
  insert into r219 values ('F1 con un saldo negativo la alarma suena', (v_aud->>'ok')::boolean is false and ((v_aud->'hallazgos')::jsonb) ? 'saldos_negativos', v_aud::text);
  delete from public.balance_movimientos where user_id = u2 and tipo = 'cobro_reserva';

  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u3, 4000, 'flow', 'R219-F-SINACRED', 'pagado', now());
  v_aud := public.auditar_saldos();
  insert into r219 values ('F2 un pago cobrado y sin acreditar se ve', ((v_aud->'hallazgos')::jsonb) ? 'pagos_sin_acreditar', v_aud::text);
  delete from public.pagos where orden_comercio = 'R219-F-SINACRED';

  -- Una carga cuyo pago se cae después de acreditar (alguien tocó la base).
  r := pg_temp.como(u3, $q$select public.iniciar_carga_saldo(2000)::text$q$);
  select id, orden_comercio into v_pago3, v_orden2 from public.pagos where user_id = u3 and estado = 'pendiente';
  perform public.confirmar_pago(v_orden2, 'TOKENR219DDDDDDDDDD', '{}'::jsonb);
  update public.pagos set estado = 'fallido' where id = v_pago3;
  v_aud := public.auditar_saldos();
  insert into r219 values ('F3 una carga sin su pago pagado se ve', ((v_aud->'hallazgos')::jsonb) ? 'cargas_sin_su_pago', v_aud::text);
  update public.pagos set estado = 'pagado' where id = v_pago3;

  -- Una carga manual reciente se informa, pero no es una falla.
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u3, 'carga', 1000, 'transferencia');
  v_aud := public.auditar_saldos();
  insert into r219 values ('F4 una carga manual se lista', ((v_aud->'hallazgos')::jsonb) ? 'cargas_manuales_recientes', v_aud::text);

  -- El saldo sobre el tope se ve (sin contar lo manual).
  delete from public.balance_movimientos where user_id = u3;
  delete from public.pagos where user_id = u3;
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u3, 150000, 'flow', 'R219-F-T1', 'pagado', now());
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u3, 50000, 'flow', 'R219-F-T2', 'pagado', now());
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at) values (u3, 1000, 'flow', 'R219-F-T3', 'pagado', now());
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id)
    select u3, 'carga', monto, 'tarjeta', id from public.pagos where user_id = u3;
  v_aud := public.auditar_saldos();
  insert into r219 values ('F5 un saldo sobre el tope se ve', ((v_aud->'hallazgos')::jsonb) ? 'saldos_sobre_el_tope', v_aud::text);

  -- La auditoría diaria deja su fila.
  select count(*) into v_n from public.auditorias_de_saldo;
  perform public.registrar_auditoria_de_saldo();
  insert into r219 values ('F6 la auditoría diaria deja su fila', (select count(*) from public.auditorias_de_saldo) = v_n + 1, '');
  insert into r219 values ('F7 y está agendada', exists (select 1 from cron.job where jobname = 'futfinder-auditar-saldos'), '');
end $$;

select caso, ok, detalle from r219 order by length(split_part(caso, ' ', 1)), caso;

do $$
declare v_mal text;
begin
  select string_agg(caso, '; ') into v_mal from r219 where ok is not true;
  if v_mal is not null then
    raise exception 'FALLARON casos de la 219: %', v_mal;
  end if;
end $$;

rollback;

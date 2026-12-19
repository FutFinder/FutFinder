-- =============================================================
-- FutFinder — pruebas de la migración 221 (devoluciones a la tarjeta).
--
--   A  Las puertas: ni la app ni anon leen o escriben `reembolsos` ni ejecutan
--      ninguna de las funciones; el catálogo no concede nada.
--   B  La bandera apagada: no se ofrece ni se inicia nada.
--   C  Qué pagos se piden: sólo `reversar`, con referencia y con 10 minutos de
--      espera; nunca uno que ya tiene un reembolso vivo o aceptado.
--   D  El ciclo: iniciar → solicitado → aceptado deja el pago `reversado`, una
--      sola vez; rechazado lo deja en `reversar` y se puede reintentar hasta 3.
--   E  Los topes de abuso: a una misma persona no se le piden más de 3 en 7
--      días, y un pago con 3 intentos fallidos pasa a revisión manual.
--   F  Dos reembolsos vivos o dos aceptados de un pago son imposibles.
--   G  El seguimiento y el cron.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r221 (caso text, ok boolean, detalle text);
grant all on r221 to authenticated, anon;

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

do $$
declare
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  r text; v_j json; v_n int; t text;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_p4 uuid; v_p5 uuid; v_pc uuid;
  v_orden text; v_orden2 text; v_ref text;
  v_ids uuid[]; v_estado text; v_i int;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r221-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[u1, u2]) u;
  insert into public.profiles (id, username) select u, 'r221' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u1, u2]) u on conflict (id) do nothing;

  -- ════════════════ A. Las puertas ════════════════
  r := pg_temp.como(u1, $q$select count(*)::text from public.reembolsos$q$);
  insert into r221 values ('A1 la app no lee reembolsos', r like 'err:42501%', r);
  r := pg_temp.como(u1, $q$select public.devoluciones_por_solicitar(10)::text$q$);
  insert into r221 values ('A2 la app no pide la cola', r like 'err:42501%', r);
  r := pg_temp.como(u1, format($q$select public.iniciar_reembolso(%L)::text$q$, gen_random_uuid()));
  insert into r221 values ('A3 ni inicia un reembolso', r like 'err:42501%', r);
  r := pg_temp.como(u1, $q$select public.resolver_reembolso('X', 'aceptado', null)::text$q$);
  insert into r221 values ('A4 ni dice «ya me devolvieron»', r like 'err:42501%', r);
  r := pg_temp.como(null, $q$select public.resolver_reembolso('X', 'aceptado', null)::text$q$);
  insert into r221 values ('A5 anon tampoco', r like 'err:42501%', r);
  select string_agg(p.proname, ', ') into t
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('devoluciones_por_solicitar', 'iniciar_reembolso', 'anotar_token_reembolso', 'fallar_reembolso',
                       'resolver_reembolso', 'reembolsos_por_revisar', 'llamar_devolver_pagos')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  insert into r221 values ('A6 ninguna función de devoluciones es de la app', t is null, coalesce(t, ''));
  select string_agg(grantee || ':' || privilege_type, ', ') into t
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'reembolsos' and grantee in ('anon', 'authenticated', 'PUBLIC');
  insert into r221 values ('A7 la tabla no concede nada', t is null, coalesce(t, ''));
  insert into r221 values ('A8 la bandera existe y nace apagada',
    exists (select 1 from public.feature_flags where nombre = 'devoluciones_automaticas') and not public.flag_activo('devoluciones_automaticas'), '');

  -- Pagos de prueba (todos `reversar`, cobrados hace 20 minutos).
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 31500, 'flow', 'R221-P1', 'reversar', 'TOKENR221P1AAAAAAAAAA', now() - interval '20 minutes', '{"payer":"ana@correo.cl","amount":31500}') returning id into v_p1;

  -- ════════════════ B. La bandera apagada ════════════════
  v_j := public.devoluciones_por_solicitar(10);
  insert into r221 values ('B1 apagada, no se ofrece nada', json_array_length(v_j) = 0, v_j::text);
  v_j := public.iniciar_reembolso(v_p1);
  insert into r221 values ('B2 apagada, no se inicia', (v_j->>'ok')::boolean is false and v_j->>'reason' like '%apagadas%', v_j::text);
  select count(*) into v_n from public.reembolsos;
  insert into r221 values ('B3 y no quedó ninguna fila', v_n = 0, 'n=' || v_n);

  update public.feature_flags set activo = true where nombre = 'devoluciones_automaticas';

  -- ════════════════ C. Qué pagos se piden ════════════════
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 1000, 'flow', 'R221-RECIENTE', 'reversar', 'TOKENR221RECIENTE000', now() - interval '1 minute', '{"payer":"ana@correo.cl"}');
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 2000, 'flow', 'R221-PAGADO', 'pagado', 'TOKENR221PAGADO00000', now() - interval '1 hour', '{"payer":"ana@correo.cl"}');
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 3000, 'flow', 'R221-REVERSADO', 'reversado', 'TOKENR221REVERSADO0', now() - interval '1 hour', '{"payer":"ana@correo.cl"}');
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, pagado_at, datos)
  values (u1, 4000, 'flow', 'R221-SINREF', 'reversar', now() - interval '1 hour', '{"payer":"ana@correo.cl"}');
  -- Una carga de saldo que no se pudo acreditar también se devuelve.
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u2, 5000, 'flow', 'R221-CARGA', 'reversar', 'TOKENR221CARGA000000', now() - interval '30 minutes', '{"payer":"beto@correo.cl"}') returning id into v_pc;

  v_j := public.devoluciones_por_solicitar(10);
  insert into r221 values ('C1 sólo se ofrecen los reversar con referencia y 10 minutos de espera',
    json_array_length(v_j) = 2 and (select bool_and((e->>'orden_comercio') in ('R221-P1', 'R221-CARGA')) from json_array_elements(v_j) e), v_j::text);
  insert into r221 values ('C2 la cola trae el pago, el monto y los datos con el correo de quien pagó',
    exists (select 1 from json_array_elements(v_j) e where e->>'orden_comercio' = 'R221-P1' and (e->>'monto')::int = 31500 and e->'datos'->>'payer' = 'ana@correo.cl'), '');
  insert into r221 values ('C3 una carga sin acreditar también', exists (select 1 from json_array_elements(v_j) e where e->>'orden_comercio' = 'R221-CARGA'), '');
  v_j := public.devoluciones_por_solicitar(1);
  insert into r221 values ('C4 respeta el límite', json_array_length(v_j) = 1, v_j::text);

  -- ════════════════ D. El ciclo ════════════════
  v_j := public.iniciar_reembolso(v_p1);
  v_orden := v_j->>'orden_reembolso';
  insert into r221 values ('D1 iniciar crea la fila con el monto del PAGO', (v_j->>'ok')::boolean and (v_j->>'monto')::int = 31500 and v_orden like 'RF-%' and length(v_orden) <= 45, v_j::text);
  insert into r221 values ('D2 nace «creado»', (select estado from public.reembolsos where orden_reembolso = v_orden) = 'creado', '');
  v_j := public.iniciar_reembolso(v_p1);
  insert into r221 values ('D3 un segundo inicio no abre otro', (v_j->>'ok')::boolean is false and v_j->>'reason' like '%ya tiene%', v_j::text);
  insert into r221 values ('D4 y el pago deja de ofrecerse', not exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-P1'), '');

  v_j := public.anotar_token_reembolso(v_orden, 'TOKENREEMBOLSOR221AAAAAA', '{"status":"created","fee":"240.00"}');
  insert into r221 values ('D5 anotar el token lo pasa a «solicitado»', (v_j->>'ok')::boolean and (select estado from public.reembolsos where orden_reembolso = v_orden) = 'solicitado', v_j::text);
  insert into r221 values ('D6 y avisa a la persona que acepte', exists (select 1 from public.notifications where user_id = u1 and title = 'Acepta tu devolución'), '');
  v_j := public.anotar_token_reembolso(v_orden, 'OTROTOKENDISTINTOR221BB', null);
  insert into r221 values ('D7 anotar dos veces no cambia nada', (v_j->>'ya_estaba')::boolean and (select referencia_externa from public.reembolsos where orden_reembolso = v_orden) = 'TOKENREEMBOLSOR221AAAAAA', v_j::text);

  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221AAAAAA', 'esperar', null);
  insert into r221 values ('D8 «esperar» no cambia nada', (v_j->>'ok')::boolean and (select estado from public.reembolsos where orden_reembolso = v_orden) = 'solicitado' and (select estado from public.pagos where id = v_p1) = 'reversar', v_j::text);

  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221AAAAAA', 'aceptado', '{"status":"accepted"}');
  insert into r221 values ('D9 aceptado deja el reembolso aceptado y el pago REVERSADO con su nota',
    (v_j->>'ok')::boolean and (select estado from public.reembolsos where orden_reembolso = v_orden) = 'aceptado'
      and (select estado from public.pagos where id = v_p1) = 'reversado'
      and (select reversa_nota from public.pagos where id = v_p1) like 'Reembolso aceptado%' || v_orden || '%', v_j::text);
  insert into r221 values ('D10 y avisa a la persona', exists (select 1 from public.notifications where user_id = u1 and title = 'Devolución aceptada'), '');
  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221AAAAAA', 'aceptado', null);
  select count(*) into v_n from public.notifications where user_id = u1 and title = 'Devolución aceptada';
  insert into r221 values ('D11 el aviso repetido de Flow no hace nada dos veces', (v_j->>'ya_estaba')::boolean and v_n = 1, v_j::text || ' n=' || v_n);
  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221AAAAAA', 'rechazado', null);
  insert into r221 values ('D12 un aceptado no se vuelve rechazado', (v_j->>'ya_estaba')::boolean and (select estado from public.pagos where id = v_p1) = 'reversado', v_j::text);
  v_j := public.resolver_reembolso('TOKENQUENOEXISTE12345678', 'aceptado', null);
  insert into r221 values ('D13 un token que no es nuestro no resuelve nada', (v_j->>'ok')::boolean is false, v_j::text);
  begin
    perform public.resolver_reembolso('TOKENREEMBOLSOR221AAAAAA', 'inventado', null);
    r := 'aceptó';
  exception when others then r := 'rechazó';
  end;
  insert into r221 values ('D14 un resultado inventado se rechaza', r = 'rechazó', r);
  v_j := public.iniciar_reembolso(v_p1);
  insert into r221 values ('D15 un pago ya reversado no se vuelve a pedir', (v_j->>'ok')::boolean is false, v_j::text);

  -- Rechazado: el pago sigue por devolver y se puede reintentar.
  v_j := public.iniciar_reembolso(v_pc);
  v_orden2 := v_j->>'orden_reembolso';
  perform public.anotar_token_reembolso(v_orden2, 'TOKENREEMBOLSOR221CARGA1', null);
  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221CARGA1', 'rechazado', '{"status":"rejected"}');
  insert into r221 values ('D16 rechazado deja el pago EN reversar (a mano) y el reembolso rechazado',
    (v_j->>'ok')::boolean and (select estado from public.pagos where id = v_pc) = 'reversar' and (select estado from public.reembolsos where orden_reembolso = v_orden2) = 'rechazado', v_j::text);
  insert into r221 values ('D17 y le explica a la persona cómo seguir', exists (select 1 from public.notifications where user_id = u2 and title = 'No pudimos devolverte el pago'), '');
  insert into r221 values ('D18 se vuelve a ofrecer (intento 2 de 3)', exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-CARGA'), '');

  -- Fallido: tampoco bloquea el reintento, hasta 3.
  v_j := public.iniciar_reembolso(v_pc);
  v_j := public.fallar_reembolso(v_j->>'orden_reembolso', 'Flow rechazó el pedido');
  insert into r221 values ('D19 fallar_reembolso lo marca fallido', (v_j->>'ok')::boolean and (select count(*) from public.reembolsos where pago_id = v_pc and estado = 'fallido') = 1, v_j::text);
  v_j := public.iniciar_reembolso(v_pc);
  perform public.fallar_reembolso(v_j->>'orden_reembolso', 'otra vez');
  v_j := public.iniciar_reembolso(v_pc);
  insert into r221 values ('D20 con 3 intentos malos ya no se inicia: pasa a manual', (v_j->>'ok')::boolean is false and v_j->>'reason' like '%a mano%', v_j::text);
  insert into r221 values ('D21 ni se ofrece', not exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-CARGA'), '');

  -- ════════════════ E. El tope de abuso ════════════════
  -- u1 ya tiene 1 aceptado (v_p1). Se suman 2 solicitados: con 3 en 7 días, el cuarto no se ofrece.
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 6000, 'flow', 'R221-A2', 'reversar', 'TOKENR221A2AAAAAAAAA', now() - interval '1 hour', '{"payer":"ana@correo.cl"}') returning id into v_p2;
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 7000, 'flow', 'R221-A3', 'reversar', 'TOKENR221A3AAAAAAAAA', now() - interval '1 hour', '{"payer":"ana@correo.cl"}') returning id into v_p3;
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u1, 8000, 'flow', 'R221-A4', 'reversar', 'TOKENR221A4AAAAAAAAA', now() - interval '1 hour', '{"payer":"ana@correo.cl"}') returning id into v_p4;
  v_j := public.iniciar_reembolso(v_p2); perform public.anotar_token_reembolso(v_j->>'orden_reembolso', 'TOKENREEMBOLSOR221ABUSO2', null);
  insert into r221 values ('E1 con 2 en la semana todavía se ofrece el siguiente', exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-A3'), '');
  v_j := public.iniciar_reembolso(v_p3); perform public.anotar_token_reembolso(v_j->>'orden_reembolso', 'TOKENREEMBOLSOR221ABUSO3', null);
  insert into r221 values ('E2 con 3 en 7 días el cuarto NO se ofrece (a mano)', not exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-A4'), '');
  insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
  values (u2, 9000, 'flow', 'R221-OTRA-PERSONA', 'reversar', 'TOKENR221OTRAPERSONA0', now() - interval '1 hour', '{"payer":"beto@correo.cl"}');
  insert into r221 values ('E3 el tope es por persona: otra persona sí se ofrece',
    exists (select 1 from json_array_elements(public.devoluciones_por_solicitar(10)) e where e->>'orden_comercio' = 'R221-OTRA-PERSONA'), '');

  -- ════════════════ F. Imposibles ════════════════
  begin
    insert into public.reembolsos (pago_id, orden_reembolso, monto, estado) values (v_p2, 'RF-DUP-VIVO', 6000, 'creado');
    r := 'entró';
  exception when unique_violation then r := 'rechazada';
  end;
  insert into r221 values ('F1 un pago no tiene dos reembolsos vivos', r = 'rechazada', r);
  begin
    insert into public.reembolsos (pago_id, orden_reembolso, monto, estado) values (v_p1, 'RF-DUP-ACEPTADO', 31500, 'aceptado');
    r := 'entró';
  exception when unique_violation then r := 'rechazada';
  end;
  insert into r221 values ('F2 ni dos aceptados', r = 'rechazada', r);
  begin
    insert into public.reembolsos (pago_id, orden_reembolso, monto, estado) values (v_p4, 'RF-MONTO-0', 0, 'creado');
    r := 'entró';
  exception when check_violation then r := 'rechazada';
  end;
  insert into r221 values ('F3 un monto de cero no existe', r = 'rechazada', r);
  begin
    insert into public.reembolsos (pago_id, orden_reembolso, monto, estado) values (v_p4, 'RF-ESTADO', 100, 'devuelto');
    r := 'entró';
  exception when check_violation then r := 'rechazada';
  end;
  insert into r221 values ('F4 un estado inventado no existe', r = 'rechazada', r);

  -- ════════════════ G. El seguimiento y el cron ════════════════
  v_j := public.reembolsos_por_revisar(20);
  insert into r221 values ('G1 uno recién anotado todavía no se revisa', json_array_length(v_j) = 0, v_j::text);
  update public.reembolsos set actualizado_at = now() - interval '30 minutes' where referencia_externa = 'TOKENREEMBOLSOR221ABUSO2';
  v_j := public.reembolsos_por_revisar(20);
  insert into r221 values ('G2 uno solicitado hace más de 20 minutos sí', json_array_length(v_j) = 1 and v_j->0->>'referencia_externa' = 'TOKENREEMBOLSOR221ABUSO2', v_j::text);
  insert into r221 values ('G3 el cron de las devoluciones está agendado', exists (select 1 from cron.job where jobname = 'futfinder-devolver-pagos'), '');
  update public.feature_flags set activo = false where nombre = 'devoluciones_automaticas';
  perform public.llamar_devolver_pagos();
  insert into r221 values ('G4 la llamada del cron no lanza, con la bandera apagada y reembolsos solicitados', true, '');
  v_j := public.devoluciones_por_solicitar(10);
  insert into r221 values ('G5 y apagar la bandera detiene los pedidos nuevos', json_array_length(v_j) = 0, v_j::text);
  v_j := public.resolver_reembolso('TOKENREEMBOLSOR221ABUSO2', 'aceptado', null);
  insert into r221 values ('G6 pero lo ya solicitado sigue pudiendo resolverse',
    (v_j->>'ok')::boolean and (select estado from public.pagos where id = v_p2) = 'reversado', v_j::text);
end $$;

select caso, ok, detalle from r221 order by length(split_part(caso, ' ', 1)), caso;

do $$
declare v_mal text;
begin
  select string_agg(caso, '; ') into v_mal from r221 where ok is not true;
  if v_mal is not null then
    raise exception 'FALLARON casos de la 221: %', v_mal;
  end if;
end $$;

rollback;

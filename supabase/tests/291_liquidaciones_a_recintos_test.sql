-- =============================================================
-- FutFinder — pruebas de la migración 291.
--
--   A  Quién ve y quién escribe.
--   B  Armar: desde cuándo, qué entra, una sola vez, día de pago.
--   C  Retener y liberar.
--   D  Pagar: cuenta, monto, repetido y que quede fija.
--   E  Anular, antes y después de pagada; neto negativo.
--   F  Resumen mensual.
--   G  Permiso «ingresos» y apps instaladas.
--
-- Llama como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r291 (caso text, ok boolean, detalle text);

create or replace function pg_temp.como(p_uid uuid, p_aal text, p_sql text)
returns text language plpgsql as $$
declare v text; v_d text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then
    get stacked diagnostics v_d = pg_exception_detail;
    v := 'err:' || sqlerrm || coalesce('|' || nullif(v_d, ''), '');
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

-- Una reserva ya jugada y pagada con saldo: $30.000 + $1.500.
create or replace function pg_temp.jugada(p_cancha uuid, p_quien uuid, p_fecha date, p_hora time, p_confirmada timestamptz default now())
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.reservas (id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, precio_cancha,
    cargo_servicio, modalidad, medio_pago, estado, confirmada_at, created_at)
  values (v, p_cancha, p_quien, p_fecha, p_hora, p_hora + interval '1 hour', 30000, 30000, 1500, 'completa', 'balance',
    'confirmada', p_confirmada, p_confirmada);
  insert into public.reserva_descuentos_pasarela (reserva_id, base, tasa, iva_tasa, monto) values (v, 30000, 0.0319, 0.19, 1139);
  insert into public.balance_movimientos (user_id, tipo, monto, reserva_id, created_at) values (p_quien, 'cobro_reserva', -31500, v, p_confirmada);
  return v;
end $$;

do $$
declare
  d uuid := gen_random_uuid(); a uuid := gen_random_uuid(); a2 uuid := gen_random_uuid();
  j uuid := gen_random_uuid(); j2 uuid := gen_random_uuid(); t uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); k uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); k2 uuid := gen_random_uuid();
  hoy date := (now() at time zone 'America/Santiago')::date;
  dom date := hoy - extract(isodow from hoy)::int;
  v text; v2 text; n int; r1 uuid; r2 uuid; r3 uuid; r4 uuid; r5 uuid; r0 uuid; q uuid; q2 uuid; l public.liquidaciones; previo int; trans int;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r291-' || x || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[d, a, a2, j, j2, t]) x;
  insert into public.profiles (id, username) select x, 'r291' || substr(replace(x::text, '-', ''), 1, 10) from unnest(array[d, a, a2, j, j2, t]) x
  on conflict (id) do nothing;
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (c, 'Complejo 291', 'Ñuñoa', -33.45, -70.60, true, true), (c2, 'Otro 291', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k, c, 'Cancha 291', 'futbol_7', 30000, 60, true), (k2, c2, 'Cancha B', 'futbol_7', 30000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (c, d, 'dueño', true, true, true), (c, a, 'admin', true, true, true), (c, a2, 'admin', false, false, false);
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (j, 'carga', 300000, 'transferencia'), (j2, 'carga', 31500, 'transferencia');
  insert into public.tesoreros (user_id) values (t);
  update public.feature_flags set activo = false, activado_at = null where nombre = 'mandato_recinto_obligatorio';

  r0 := pg_temp.jugada(k, j, dom - 20, '10:00', now() - interval '30 days');

  -- ── B. Armar ──
  insert into r291 values ('B1 sin encender el control no se arma nada', public.armar_liquidaciones() = 0, null);
  update public.feature_flags set activo = true where nombre = 'mandato_recinto_obligatorio';
  insert into r291 values ('B2 encenderlo fija la fecha aunque se olvide',
    (select activado_at is not null from public.feature_flags where nombre = 'mandato_recinto_obligatorio'), null);
  -- Apagada se puede corregir la fecha; encenderla de nuevo no la mueve.
  update public.feature_flags set activo = false, activado_at = now() - interval '9 days' where nombre = 'mandato_recinto_obligatorio';
  update public.feature_flags set activo = true, activado_at = now() where nombre = 'mandato_recinto_obligatorio';
  insert into r291 values ('B2b y no se mueve al volver a encenderlo', (select activado_at < now() - interval '8 days'
    from public.feature_flags where nombre = 'mandato_recinto_obligatorio'), null);
  update public.feature_flags set activo = false where nombre = 'mandato_recinto_obligatorio';
  -- Lo que ya hubiera en la base: F3 mira sólo la diferencia.
  trans := (pg_temp.como(t, 'aal2', format('select public.tesoreria_resumen_mes(%L)::text', hoy))::jsonb ->> 'transferido')::int;
  previo := (pg_temp.como(t, 'aal2', format('select public.tesoreria_resumen_mes(%L)::text', hoy))::jsonb ->> 'pendiente')::int;

  r1 := pg_temp.jugada(k, j, dom, '20:00', now() - interval '8 days');
  r2 := pg_temp.jugada(k, j, dom - 2, '21:00', now() - interval '8 days');
  -- Todavía no se juega: no entra.
  r3 := pg_temp.jugada(k, j, hoy + 1, '12:00');
  n := public.armar_liquidaciones();
  select * into l from public.liquidaciones where complejo_id = c; q := l.id;
  insert into r291 values ('B3 arma una por recinto con movimiento, también con la bandera apagada después', n = 1, n::text);
  insert into r291 values ('B4 entran las dos jugadas; no la de prueba anterior ni la futura',
    (select array_agg(reserva_id order by reserva_id) from public.liquidacion_lineas where liquidacion_id = q)
      = (select array_agg(x order by x) from unnest(array[r1, r2]) x), null);
  insert into r291 values ('B5 el total es la suma de las filas', (select sum(monto) from public.liquidacion_lineas where liquidacion_id = q) = 57722, null);
  insert into r291 values ('B6 cierra el domingo y se paga después', l.hasta = dom and l.desde = dom - 6 and l.fecha_pago >= dom + 4, l.fecha_pago::text);
  insert into r291 values ('B7 armar de nuevo no repite', public.armar_liquidaciones() = 0 and (select count(*) from public.liquidaciones where complejo_id = c) = 1, null);
  insert into r291 values ('B8 jueves normal, jueves feriado y 18 de septiembre en jueves',
    public.dia_de_pago('2027-01-10') = '2027-01-14' and public.dia_de_pago('2026-12-27') = '2027-01-04'
    and public.dia_de_pago('2025-12-21') = '2025-12-26' and public.dia_de_pago('2025-09-14') = '2025-09-22', null);
  begin
    insert into public.liquidacion_lineas (liquidacion_id, complejo_id, reserva_id, tipo, base, descuento) values (q, c, r1, 'reserva', 1, 0);
    insert into r291 values ('B9 una reserva no entra dos veces', false, null);
  exception when unique_violation then insert into r291 values ('B9 una reserva no entra dos veces', true, null); end;
  insert into r291 values ('B10 avisa a tesorería', exists (select 1 from public.notifications where user_id = t and title = 'Pagos de la semana listos'), null);

  -- ── A. Permisos ──
  v := pg_temp.como(a, 'aal2', format('select public.admin_ingresos(%L)::text', c));
  v2 := pg_temp.como(j, 'aal2', format('select public.admin_liquidacion(%L)::text', q));
  insert into r291 values ('A1 un administrador sin el permiso no los ve; un jugador tampoco', v like 'err:No tienes permiso%' and v2 like 'err:No tienes permiso%', v || v2);
  v := pg_temp.como(d, 'aal1', format('select public.admin_ingresos(%L)::text', c));
  insert into r291 values ('A2 el dueño ve lo que se le debe', v::jsonb #>> '{por_pagar,0,neto}' = '57722' and v::jsonb #>> '{por_pagar,0,reservas}' = '2', v);
  v := pg_temp.como(d, 'aal1', format('select public.admin_liquidacion(%L)::text', q));
  insert into r291 values ('A3 el detalle cuadra y no trae datos de jugadores ni del banco',
    jsonb_array_length(v::jsonb -> 'lineas') = 2 and v !~ '(username|telefono|rut|numero_cuenta)', v);
  v := pg_temp.como(d, 'aal2', 'select public.tesoreria_pagos()::text');
  v2 := pg_temp.como(t, 'aal1', 'select public.tesoreria_pagos()::text');
  insert into r291 values ('A4 sólo tesorería, y con dos pasos', v = 'err:NO_TESORERIA' and v2 like '%MFA_REQUERIDA', v || ' / ' || v2);
  select count(*) into n from unnest(array['liquidaciones', 'liquidacion_lineas', 'reserva_retenciones']) x
   where pg_temp.como(t, 'aal2', format('select count(*)::text from public.%I', x)) like 'err:permission denied%';
  insert into r291 values ('A5 las tablas están cerradas', n = 3, n::text);
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('admin_ingresos','admin_liquidacion','tesoreria_pagos','tesoreria_liquidacion','tesoreria_por_liquidar','tesoreria_retener',
       'tesoreria_liberar','tesoreria_anular_reserva','tesoreria_empezar_pago','tesoreria_soltar_pago','tesoreria_marcar_pagada','tesoreria_resumen_mes','admin_mis_complejos','admin_permisos_admin')
     and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute');
  insert into r291 values ('A6 catorce puertas, ninguna para anon', n = 14, n::text);
  insert into r291 values ('A7 lo interno no se puede llamar', not has_function_privilege('authenticated', 'public.armar_liquidaciones()', 'execute')
    and not has_function_privilege('authenticated', 'public._por_liquidar(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public._retenidas(uuid)', 'execute'), null);
  select count(*) into n from unnest(array[
    format('select public.tesoreria_retener(%L, %L)::text', r1, 'motivo de prueba'), format('select public.tesoreria_liberar(%L)::text', r1),
    format('select public.tesoreria_anular_reserva(%L, %L)::text', r1, 'motivo de prueba'), format('select public.tesoreria_marcar_pagada(%L, %L, current_date)::text', q, '123'),
    format('select public.tesoreria_empezar_pago(%L, 1, 57722)::text', q), format('select public.tesoreria_soltar_pago(%L)::text', q),
    format('select public.tesoreria_liquidacion(%L)::text', q), format('select public.tesoreria_por_liquidar(%L)::text', c),
    'select public.tesoreria_resumen_mes(current_date)::text']) x where pg_temp.como(d, 'aal2', x) = 'err:NO_TESORERIA';
  insert into r291 values ('A8 el dueño no puede ninguna acción de tesorería', n = 9, n::text);

  -- ── D1. Pagar exige cuenta confirmada ──
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 1, 57722)::text', q));
  insert into r291 values ('D1 sin cuenta confirmada no se paga', v like '%no está confirmada%', v);
  insert into public.recinto_datos_pago (complejo_id, rut, razon_social, correo, banco, tipo_cuenta, numero_cuenta, telefono_pagos, version_cuenta, cuenta_confirmada, confirmada_at)
  values (c, '76543210-3', 'Recinto de Prueba SpA', 'pagos@recinto.test', 'Banco de Chile', 'corriente', '1234567890', '+56911111111', 3, true, now());

  -- ── C. Retener ──
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r2, 'corto'));
  insert into r291 values ('C1 sin motivo no se retiene', v like '%Escribe el motivo%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r3, 'La cancha estaba cerrada'));
  insert into r291 values ('C2 lo que no se juega todavía, tampoco', v like '%todavía no se juega%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r2, 'La cancha estaba cerrada'));
  insert into r291 values ('C3 sale de la liquidación', v like '%"ok": true%' and (select sum(monto) from public.liquidacion_lineas where liquidacion_id = q) = 28861, v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r2, 'La cancha estaba cerrada'));
  insert into r291 values ('C4 dos veces deja una', v like '%"ya": true%' and (select count(*) from public.reserva_retenciones where reserva_id = r2) = 1, v);
  v := pg_temp.como(d, 'aal1', format('select public.admin_ingresos(%L)::text', c));
  insert into r291 values ('C5 el recinto ve cuál y por qué', v::jsonb #>> '{retenidas,0,motivo}' = 'La cancha estaba cerrada' and v::jsonb #>> '{retenidas,0,monto}' = '28861', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 3, 57722)::text', q));
  insert into r291 values ('D2 si el monto cambió mientras miraba, no se paga', v like '%monto cambió%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 2, 28861)::text', q));
  insert into r291 values ('D3 si cambió la cuenta, tampoco', v like '%cuenta cambió%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP 48213', hoy));
  insert into r291 values ('D3b no se marca sin haber fijado la cuenta', v like '%Voy a transferir%', v);

  -- ── D. Pagar: el recinto cambia la cuenta con la transferencia ya hecha ──
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 3, 28861)::text', q));
  v2 := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 3, 28861)::text', q));
  insert into r291 values ('D3c empezar fija cuenta y monto; dos veces no', v like '%"ok": true%' and v2 like '%ya se empezó%'
    and (select estado = 'transfiriendo' and neto = 28861 and titular ->> 'numero_cuenta' = '1234567890' from public.liquidaciones where id = q), v || v2);
  update public.recinto_datos_pago set numero_cuenta = '9999999999', rut = '11111111-1', version_cuenta = 4, cuenta_confirmada = false, confirmada_at = null where complejo_id = c;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_liquidacion(%L)::text', q));
  insert into r291 values ('D3d se sigue viendo la cuenta a la que se transfiere, y que cambió', v::jsonb #>> '{datos,numero_cuenta}' = '1234567890'
    and v::jsonb ->> 'cuenta_cambio' = 'true', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r1, 'Reclamo mientras se transfiere'));
  insert into r291 values ('D3e transfiriéndose no se retiene', v like '%se está transfiriendo%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, '  ', hoy));
  insert into r291 values ('D4 no se marca sin número de operación', v like '%número de operación%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP 48213', hoy + 1));
  v2 := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP 48213', dom));
  insert into r291 values ('D4b ni con un día futuro o anterior al cierre', v like '%Revisa el día%' and v2 like '%Revisa el día%', v || v2);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP  48213', hoy));
  select * into l from public.liquidaciones where id = q;
  insert into r291 values ('D5 se paga y guarda la cuenta que recibió el dinero', v like '%"ok": true%' and l.estado = 'pagada' and l.neto = 28861
    and l.operacion = 'OP 48213' and l.titular ->> 'numero_cuenta' = '1234567890' and l.pagada_por = t, v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP 48213', hoy));
  v2 := pg_temp.como(t, 'aal2', format('select public.tesoreria_marcar_pagada(%L, %L, %L)::text', q, 'OP 999', hoy));
  insert into r291 values ('D6 un doble toque no paga dos veces', v like '%"ya": true%' and v2 like '%Ya estaba pagada%', v || v2);
  select count(*) into n from public.notifications where user_id in (d, a, a2) and title = 'Te hicimos una transferencia';
  insert into r291 values ('D7 un aviso, sólo al dueño', n = 1, n::text);
  insert into r291 values ('D8 ningún aviso trae datos del banco', not exists (select 1 from public.notifications
    where type = 'recinto_pagos' and (title || body || data::text) ~ '(1234567890|76543210|48213)'), null);
  begin update public.liquidaciones set neto = 1 where id = q; insert into r291 values ('D9 pagada no cambia', false, null);
  exception when raise_exception then insert into r291 values ('D9 pagada no cambia', true, null); end;
  begin delete from public.liquidacion_lineas where liquidacion_id = q; insert into r291 values ('D10 ni sus líneas', false, null);
  exception when raise_exception then insert into r291 values ('D10 ni sus líneas', true, null); end;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r1, 'Reclamo que llega tarde'));
  insert into r291 values ('D11 lo ya pagado no se retiene', v like '%ya se pagó%', v);
  v := pg_temp.como(d, 'aal1', format('select public.admin_liquidacion(%L)::text', q));
  insert into r291 values ('D12 el recinto ve la operación, no la cuenta', v::jsonb ->> 'operacion' = 'OP 48213' and v !~ 'titular|1234567890', v);

  -- ── C6. Liberar: entra en la siguiente ──
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_liberar(%L)::text', r2));
  v2 := pg_temp.como(d, 'aal1', format('select public.admin_ingresos(%L)::text', c));
  insert into r291 values ('C6 liberada, queda esperando el próximo pago', v like '%"ok": true%' and v2::jsonb #>> '{por_liquidar,neto}' = '28861'
    and v2::jsonb -> 'retenidas' = '[]'::jsonb, v2);

  -- ── E. Anular lo ya pagado ──
  select coalesce(sum(monto), 0) into n from public.balance_movimientos where user_id = j;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r1, 'La cancha estaba cerrada'));
  insert into r291 values ('E1 el jugador recupera todo, con el cargo', v like '%"se_descuenta": true%'
    and (select sum(monto) from public.balance_movimientos where user_id = j) = n + 31500, v);
  insert into r291 values ('E2 queda un ajuste por lo transferido, con su motivo', exists (select 1 from public.liquidacion_lineas
    where reserva_id = r1 and tipo = 'ajuste' and monto = -28861 and liquidacion_id is null and motivo = 'La cancha estaba cerrada'), null);
  insert into r291 values ('E3 la pagada no se toca', (select sum(monto) from public.liquidacion_lineas where liquidacion_id = q) = 28861, null);
  insert into r291 values ('E4 nadie recibe «la hora quedó libre»', not exists (select 1 from public.notifications
    where user_id in (d, a) and body like '%hora quedó libre%'), null);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r1, 'La cancha estaba cerrada'));
  insert into r291 values ('E5 anular dos veces no devuelve dos veces', v like '%ya no está confirmada%'
    and (select sum(monto) from public.balance_movimientos where user_id = j) = n + 31500, v);

  -- Otra semana: se corre la ya armada hacia atrás para poder armar de nuevo.
  alter table public.liquidaciones disable trigger trg_liquidacion_pagada_fija;
  update public.liquidaciones set hasta = hasta - 7, desde = desde - 7 where id = q;
  alter table public.liquidaciones enable trigger trg_liquidacion_pagada_fija;
  n := public.armar_liquidaciones();
  insert into r291 values ('E6 con neto cero no hay liquidación: todo sigue esperando', n = 0 and (select count(*) from public.liquidacion_lineas
    where complejo_id = c and liquidacion_id is null) = 1, n::text);
  r4 := pg_temp.jugada(k, j2, dom - 1, '18:00', now() - interval '3 days');
  n := public.armar_liquidaciones();
  select id into q2 from public.liquidaciones where complejo_id = c and estado = 'por_pagar';
  insert into r291 values ('E7 a la siguiente entran las dos y se descuenta el ajuste', n = 1
    and (select count(*) from public.liquidacion_lineas where liquidacion_id = q2) = 3
    and (select sum(monto) from public.liquidacion_lineas where liquidacion_id = q2) = 28861, n::text);

  -- Empezada y soltada, con una anulación entre medio: no queda nada suelto.
  update public.recinto_datos_pago set cuenta_confirmada = true, confirmada_at = now() where complejo_id = c;
  v := pg_temp.como(d, 'aal1', format('select public.admin_liquidacion(%L)::text', q2));
  insert into r291 values ('E7b el recinto sabe si su pago está detenido', v::jsonb ->> 'cuenta_confirmada' = 'true', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_empezar_pago(%L, 4, 28861)::text', q2));
  v2 := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r2, 'La cancha estaba cerrada'));
  insert into r291 values ('E7c anulada mientras se transfiere: queda el ajuste', v like '%"ok": true%' and v2 like '%"se_descuenta": true%'
    and exists (select 1 from public.liquidacion_lineas where reserva_id = r2 and tipo = 'ajuste' and liquidacion_id is null), v || v2);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_soltar_pago(%L)::text', q2));
  insert into r291 values ('E7d si no se transfirió, se van la reserva y su ajuste', v like '%"ok": true%'
    and not exists (select 1 from public.liquidacion_lineas where reserva_id = r2), v);
  insert into r291 values ('E7e sin neto positivo se deshace', not exists (select 1 from public.liquidaciones where id = q2), null);
  -- Otra jugada, para que vuelva a haber qué pagar.
  r5 := pg_temp.jugada(k, j, dom - 1, '12:00', now() - interval '3 days');
  n := public.armar_liquidaciones();
  select id into q2 from public.liquidaciones where complejo_id = c and estado = 'por_pagar';

  -- Quien pagó borró su cuenta: anular no falla, y la que estaba por pagar se deshace.
  delete from auth.users where id = j2;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r4, 'La cancha estaba cerrada'));
  insert into r291 values ('E8 se anula aunque quien pagó ya no tenga cuenta, y se dice cuánto no llegó a nadie', v like '%"se_descuenta": false%'
    and v::jsonb ->> 'sin_destinatario' = '31500', v);
  insert into r291 values ('E9 sin nada que pagar se deshace y el ajuste vuelve a esperar', not exists (select 1 from public.liquidaciones where id = q2)
    and exists (select 1 from public.liquidacion_lineas where reserva_id = r1 and tipo = 'ajuste' and liquidacion_id is null), null);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_liquidacion(%L)::text', q2));
  v2 := pg_temp.como(d, 'aal1', format('select public.admin_liquidacion(%L)::text', q2));
  insert into r291 values ('E10b y el recinto también', v2 like '%Este pago cambió%', v2);
  insert into r291 values ('E10 quien la tenía abierta entiende qué pasó', v like '%ya no existe%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r3, 'La cancha estaba cerrada'));
  insert into r291 values ('E11 una por jugar no se anula por acá', v like '%todavía no se juega%', v);
  -- Retenida y después anulada.
  perform pg_temp.como(t, 'aal2', format('select public.tesoreria_retener(%L, %L)::text', r5, 'La cancha estaba cerrada'));
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_anular_reserva(%L, %L)::text', r5, 'La cancha estaba cerrada'));
  insert into r291 values ('E12 anular una retenida cierra la retención sin descontar nada', v like '%"se_descuenta": false%'
    and (select bool_and(resultado is not null) from public.reserva_retenciones where reserva_id = r5)
    and not exists (select 1 from public.liquidacion_lineas where reserva_id = r5), v);

  -- ── F. El mes ──
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_resumen_mes(%L)::text', hoy));
  insert into r291 values ('F1 lo transferido y el descuento, por recinto', (v::jsonb ->> 'transferido')::int - trans = 28861
    and (select x ->> 'descuento' from jsonb_array_elements(v::jsonb -> 'descuentos') x where x ->> 'recinto' = 'Complejo 291') = '1139', v);
  insert into r291 values ('F2 cargos devueltos: las cuatro anuladas', (select count(*) from jsonb_array_elements(v::jsonb -> 'cargos') x
    where x ->> 'tipo' = 'devuelto' and x ->> 'recinto' = 'Complejo 291' and x ->> 'cargo' = '-1500') = 4, v);
  insert into r291 values ('F3 pendiente: la que falta jugar menos lo pagado de más', (v::jsonb ->> 'pendiente')::int = previo, (v::jsonb ->> 'pendiente') || ' / ' || previo);
  -- Dos titulares en el mismo mes son dos facturas, y manda el día del banco.
  insert into public.liquidaciones (complejo_id, desde, hasta, fecha_pago) values (c2, dom - 6, dom, dom + 4) returning id into q2;
  insert into public.liquidacion_lineas (liquidacion_id, complejo_id, reserva_id, tipo, base, descuento) values (q2, c2, pg_temp.jugada(k2, j, dom, '10:00', now() - interval '8 days'), 'reserva', 30000, 1139);
  update public.liquidaciones set estado = 'pagada', neto = 28861, version_cuenta = 1, operacion = 'A1', transferida_el = hoy, pagada_at = now(), titular = '{"rut":"1-9","razon_social":"Uno"}' where id = q2;
  insert into public.liquidaciones (complejo_id, desde, hasta, fecha_pago) values (c2, dom - 13, dom - 7, dom - 3) returning id into q2;
  insert into public.liquidacion_lineas (liquidacion_id, complejo_id, reserva_id, tipo, base, descuento) values (q2, c2, pg_temp.jugada(k2, j, dom - 7, '10:00', now() - interval '8 days'), 'reserva', 30000, 1139);
  update public.liquidaciones set estado = 'pagada', neto = 28861, version_cuenta = 2, operacion = 'A2', transferida_el = hoy, pagada_at = now(), titular = '{"rut":"2-7","razon_social":"Dos"}' where id = q2;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_resumen_mes(%L)::text', hoy));
  insert into r291 values ('F5 un recinto que cambió de RUT sale en dos filas', (select count(*) from jsonb_array_elements(v::jsonb -> 'descuentos') x
    where x ->> 'recinto' = 'Otro 291' and x ->> 'descuento' = '1139') = 2, v);
  alter table public.liquidaciones disable trigger trg_liquidacion_pagada_fija;
  update public.liquidaciones set transferida_el = date_trunc('month', hoy)::date - 1 where id = q2;
  alter table public.liquidaciones enable trigger trg_liquidacion_pagada_fija;
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_resumen_mes(%L)::text', hoy));
  insert into r291 values ('F6 cuenta el mes en que se transfirió, no cuando se marcó', (select count(*) from jsonb_array_elements(v::jsonb -> 'pagos') x
    where x ->> 'recinto' = 'Otro 291') = 1, v);
  insert into r291 values ('F4 la de antes de encender no aparece', v not like '%' || r0 || '%', null);

  -- ── G. El permiso ──
  v := pg_temp.como(d, 'aal2', format('select public.admin_permisos_admin(%L, %L, true, true, true, true)::text', c, a));
  v2 := pg_temp.como(a, 'aal1', format('select public.admin_ingresos(%L)::text', c));
  insert into r291 values ('G1 con el permiso, el administrador los ve', v2 like '%"ok": true%', v || left(v2, 80));
  v := pg_temp.como(a, 'aal1', 'select puede_ingresos::text from public.admin_mis_complejos()');
  v2 := pg_temp.como(a2, 'aal1', 'select puede_ingresos::text from public.admin_mis_complejos()');
  insert into r291 values ('G2 y el panel lo sabe', v = 'true' and v2 = 'false', v || v2);
  v := pg_temp.como(d, 'aal2', format('select public.admin_permisos_admin(p_complejo_id => %L, p_user_id => %L, p_canchas => false, p_cobros => false, p_ficha => false)::text', c, a));
  insert into r291 values ('G3 una app instalada, que no lo manda, no lo borra', (select puede_ingresos and not puede_canchas
    from public.complejo_admins where complejo_id = c and user_id = a), v);
  v := pg_temp.como(a, 'aal2', format('select public.admin_datos_pago(%L)::text', c));
  insert into r291 values ('G4 ver ingresos no abre la cuenta bancaria', v like 'err:Solo quien es dueño%', v);
  insert into r291 values ('G5 hay dos tareas', (select count(*) from cron.job where jobname in ('futfinder-armar-liquidaciones', 'futfinder-recordar-pagos')) = 2, null);
end $$;

select case when ok then '✅' else '❌' end || ' ' || caso || case when ok then '' else coalesce(' — ' || detalle, '') end from r291 order by caso;

do $$ begin
  if exists (select 1 from r291 where ok is not true) then
    raise exception 'FALLÓ la 291: %', (select string_agg(caso, '; ') from r291 where ok is not true);
  end if;
end $$;

rollback;

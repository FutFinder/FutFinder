-- =============================================================
-- FutFinder — pruebas de la migración 279.
--
--   A  Quién ve y quién escribe los datos de pago.
--   B  Validación, guardado, repetido y aviso sin datos bancarios.
--   C  Mandato: versión vigente, nueva versión con plazo, dueño que se va.
--   D  Tesorería: teléfono, confirmación y cuenta que cambia entre medio.
--   E  Con el control encendido: publicar, ver horas, crear y confirmar.
--   F  El descuento se congela al confirmar y el dueño lo ve.
--   G  Borrar la cuenta siendo el único dueño.
--
-- Llama como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r279 (caso text, ok boolean, detalle text);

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

create or replace function pg_temp.guardar(c uuid, rut text default '76.543.210-3', num text default '1234567890',
  correo text default 'pagos@recinto.test', tipo text default 'corriente')
returns text language sql as $$
  select format('select public.admin_guardar_datos_pago(%L,%L,%L,%L,%L,%L,%L)::text',
    c, rut, 'Recinto de Prueba SpA', correo, 'Banco de Chile', tipo, num);
$$;

do $$
declare
  d uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); a uuid := gen_random_uuid();
  j uuid := gen_random_uuid(); t uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); k uuid := gen_random_uuid();
  f date := (now() at time zone 'America/Santiago')::date + 20;
  v text; v2 text; n int; r1 uuid; r2 uuid; ver text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r279-' || x || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[d, d2, a, j, t]) x;
  insert into public.profiles (id, username) select x, 'r279' || substr(replace(x::text, '-', ''), 1, 10) from unnest(array[d, d2, a, j, t]) x
  on conflict (id) do nothing;
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (c, 'Complejo 279', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k, c, 'Cancha 279', 'futbol_7', 30000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (c, d, 'dueño', true, true, true), (c, d2, 'dueño', true, true, true), (c, a, 'admin', true, true, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, x, time '00:00', time '24:00' from generate_series(0, 6) x;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (j, 'carga', 200000, 'transferencia');
  insert into public.tesoreros (user_id) values (t);

  update public.feature_flags set activo = false where nombre = 'mandato_recinto_obligatorio';

  -- ── A. Permisos ──
  v := pg_temp.como(a, 'aal2', format('select public.admin_datos_pago(%L)::text', c));
  insert into r279 values ('A1 un administrador con todos los permisos no los ve', v like 'err:Solo quien es dueño%', v);
  v := pg_temp.como(j, 'aal2', format('select public.admin_datos_pago(%L)::text', c));
  insert into r279 values ('A2 un jugador tampoco', v like 'err:Solo quien es dueño%', v);
  v := pg_temp.como(d, 'aal1', format('select public.admin_datos_pago(%L)::text', c));
  v2 := pg_temp.como(d, 'aal1', pg_temp.guardar(c));
  insert into r279 values ('A3 el dueño necesita dos pasos, para ver y para guardar',
    v like '%|MFA_REQUERIDA' and v2 like '%|MFA_REQUERIDA', v);
  v := pg_temp.como(d, 'aal2', 'select count(*)::text from public.recinto_datos_pago');
  v2 := pg_temp.como(d, 'aal2', 'select count(*)::text from public.tesoreros');
  insert into r279 values ('A4 las tablas están cerradas también para el dueño', v like 'err:permission denied%' and v2 like 'err:permission denied%', v);
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('admin_datos_pago','admin_estado_pago','admin_guardar_datos_pago','admin_aceptar_mandato','soy_tesorero','tesoreria_recintos','tesoreria_fijar_telefono','tesoreria_confirmar_cuenta')
     and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute');
  insert into r279 values ('A5 ocho puertas, ninguna para anon', n = 8, n::text);
  v := pg_temp.como(d, 'aal1', format('select public.admin_estado_pago(%L)::text', c));
  insert into r279 values ('A6 el estado para el panel no pide dos pasos ni trae datos', v like '%"faltan_datos"%' and v not like '%rut%', v);

  v := pg_temp.como(a, 'aal1', format('select public.admin_estado_pago(%L)::text', c));
  v2 := pg_temp.como(j, 'aal1', format('select public.admin_estado_pago(%L)::text', c));
  insert into r279 values ('A7 el administrador sólo sabe si se reciben reservas; un jugador nada',
    v::jsonb = '{"ok": true, "recibe": true}'::jsonb and v2 like 'err:Solo quien es dueño%', v || ' / ' || v2);

  -- ── B. Guardar ──
  v := pg_temp.como(d, 'aal2', pg_temp.guardar(c, '76.543.210-4'));
  insert into r279 values ('B1 un RUT mal escrito se rechaza', v like '%Revisa el RUT%', v);
  v := pg_temp.como(d, 'aal2', pg_temp.guardar(c, num => '12a'));
  insert into r279 values ('B2 un número de cuenta con letras también', v like '%número de cuenta%', v);
  v := pg_temp.como(d, 'aal2', pg_temp.guardar(c, correo => 'sin arroba'));
  insert into r279 values ('B3 y un correo inválido', v like '%correo%' and v like '%"ok": false%', v);
  v := pg_temp.como(d, 'aal2', pg_temp.guardar(c));
  insert into r279 values ('B4 guarda y queda por confirmar', v like '%"ok": true%' and exists (
    select 1 from public.recinto_datos_pago where complejo_id = c and rut = '76543210-3' and not cuenta_confirmada and version_cuenta = 1), v);
  select count(*) into n from public.notifications where type = 'recinto_pagos' and user_id in (d, d2, t);
  insert into r279 values ('B5 avisa a los dos dueños y a tesorería, no al administrador', n = 3
    and not exists (select 1 from public.notifications where user_id in (a, j) and type = 'recinto_pagos'), n::text);
  insert into r279 values ('B6 el aviso no trae RUT ni cuenta', not exists (
    select 1 from public.notifications where type = 'recinto_pagos' and (title || body || data::text) ~ '(1234567890|76543210|76\.543)'), null);
  perform pg_temp.como(d, 'aal2', pg_temp.guardar(c, '765432103', '1234-567 890'));
  select count(*) into n from public.notifications where type = 'recinto_pagos' and user_id in (d, d2, t);
  insert into r279 values ('B7 guardar lo mismo escrito distinto no cambia ni avisa', n = 3
    and (select version_cuenta from public.recinto_datos_pago where complejo_id = c) = 1, n::text);

  -- ── D. Tesorería ──
  v := pg_temp.como(d, 'aal2', 'select public.tesoreria_recintos()::text');
  v2 := pg_temp.como(t, 'aal1', 'select public.tesoreria_recintos()::text');
  insert into r279 values ('D1 sólo tesorería, y con dos pasos', v = 'err:NO_TESORERIA' and v2 like '%MFA_REQUERIDA', v || ' / ' || v2);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_confirmar_cuenta(%L, 1)::text', c));
  insert into r279 values ('D2 sin teléfono de pagos no se confirma', v like '%teléfono de pagos%' and v like '%"ok": false%', v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_fijar_telefono(%L, %L)::text', c, '9 1111 1111'));
  insert into r279 values ('D3 registra el teléfono', v like '%"ok": true%' and
    (select telefono_pagos from public.recinto_datos_pago where complejo_id = c) = '+56911111111', v);
  perform pg_temp.como(d, 'aal2', pg_temp.guardar(c, num => '9999999999'));
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_confirmar_cuenta(%L, 1)::text', c));
  insert into r279 values ('D4 si la cuenta cambió entre medio, no se confirma la nueva', v like '%cambió%'
    and not (select cuenta_confirmada from public.recinto_datos_pago where complejo_id = c), v);
  v := pg_temp.como(t, 'aal2', format('select public.tesoreria_confirmar_cuenta(%L, 2)::text', c));
  insert into r279 values ('D5 con la que se leyó, sí', v like '%"ok": true%'
    and (select cuenta_confirmada from public.recinto_datos_pago where complejo_id = c), v);
  perform pg_temp.como(d, 'aal2', pg_temp.guardar(c, num => '9999999999', correo => 'otro@recinto.test'));
  insert into r279 values ('D6 cambiar sólo el correo no detiene los pagos',
    (select cuenta_confirmada and correo = 'otro@recinto.test' from public.recinto_datos_pago where complejo_id = c), null);

  -- ── E1. Control encendido, sin mandato ──
  update public.feature_flags set activo = true where nombre = 'mandato_recinto_obligatorio';
  v := pg_temp.como(j, 'aal1', format('select public.crear_reserva(%L,%L,%L,%L,%L,null,p_contacto_nombre:=%L,p_contacto_telefono:=%L)::text', k, f, '10:00', 'completa', 'balance', 'QA', '+56911111111'));
  insert into r279 values ('E1 cuenta confirmada pero sin mandato: no se reserva', v like '%Cancha no disponible%', v);
  update public.complejos set publicado = false where id = c;
  v := pg_temp.como(d, 'aal2', format('select public.admin_publicar_complejo(%L, true)::text', c));
  insert into r279 values ('E2 ni se publica, y dice qué falta', v like 'err:%Datos de pago%', v);
  update public.complejos set publicado = true where id = c;

  -- ── C. Mandato ──
  select version into ver from public.mandato_versiones order by exigible_desde desc limit 1;
  v := pg_temp.como(d, 'aal2', format('select public.admin_aceptar_mandato(%L, %L)::text', c, 'inventada'));
  insert into r279 values ('C1 una versión que no es la vigente se rechaza', v like '%"ok": false%', v);
  v := pg_temp.como(d, 'aal2', format('select public.admin_aceptar_mandato(%L, %L)::text', c, ver));
  v2 := pg_temp.como(d, 'aal2', format('select public.admin_aceptar_mandato(%L, %L)::text', c, ver));
  select count(*) into n from public.recinto_mandatos where complejo_id = c;
  insert into r279 values ('C2 aceptar dos veces deja una sola aceptación', v like '%"ok": true%' and v2 like '%"ok": true%' and n = 1, n::text);
  v := pg_temp.como(d, 'aal1', format('select public.admin_estado_pago(%L)::text', c));
  insert into r279 values ('C3 el estado queda listo', v like '%"listo"%', v);

  -- ── E3/F. Se reserva, se paga y se congela ──
  v := pg_temp.como(j, 'aal1', format('select public.crear_reserva(%L,%L,%L,%L,%L,null,p_contacto_nombre:=%L,p_contacto_telefono:=%L)::text', k, f, '10:00', 'completa', 'balance', 'QA', '+56911111111'));
  r1 := (v::json->>'reserva_id')::uuid;
  v2 := pg_temp.como(d, 'aal1', format('select public.admin_reserva_detalle(%L)::text', r1));
  insert into r279 values ('F0 antes de confirmar el descuento es estimado y no se guarda',
    (v2::json->>'descuento_pasarela') = '1139' and not exists (select 1 from public.reserva_descuentos_pasarela where reserva_id = r1), v2);
  perform pg_temp.como(j, 'aal1', format('select public.autorizar_cobro_reserva(%L, 31500)::text', r1));
  v := pg_temp.como(j, 'aal1', format('select public.confirmar_reserva(%L)::text', r1));
  insert into r279 values ('F1 $30.000 congela $1.139', (select monto = 1139 and base = 30000 from public.reserva_descuentos_pasarela where reserva_id = r1), v);
  v := pg_temp.como(d, 'aal1', format('select public.admin_reserva_detalle(%L)::text', r1));
  insert into r279 values ('F2 el detalle: bruto 30.000, descuento 1.139, neto 28.861',
    (v::json->>'descuento_pasarela') = '1139' and (v::json->>'neto') = '28861', v);
  v := pg_temp.como(d, 'aal1', format('select (public.admin_agenda_complejo(%L, %L)->''resumen'')::text', c, f));
  insert into r279 values ('F3 el resumen del día', (v::json->>'descuento_confirmado') = '1139' and (v::json->>'neto_confirmado') = '28861', v);
  v := pg_temp.como(d, 'aal1', format('select ((public.admin_reservas_proximas(%L, 20)->''reservas'')->0)::text', c));
  insert into r279 values ('F4 y las próximas', (v::json->>'neto') = '28861', v);
  v := pg_temp.como(j, 'aal1', 'select count(*)::text from public.reserva_descuentos_pasarela');
  insert into r279 values ('F5 el jugador no lee el descuento', v like 'err:permission denied%' or v = '0', v);
  v := pg_temp.como(j, 'aal1', format('select public.cancelar_reserva(%L)::text', r1));
  v2 := pg_temp.como(d, 'aal1', format('select public.admin_reserva_detalle(%L)::text', r1));
  insert into r279 values ('F6 cancelada, el recinto no paga descuento y el jugador recupera todo',
    (v2::json->>'descuento_pasarela') = '0' and (select sum(monto) from public.balance_movimientos where user_id = j) = 200000, v2);

  -- ── E4. Una cuenta nueva detiene las reservas a medio pagar ──
  v := pg_temp.como(j, 'aal1', format('select public.crear_reserva(%L,%L,%L,%L,%L,null,p_contacto_nombre:=%L,p_contacto_telefono:=%L)::text', k, f, '12:00', 'completa', 'balance', 'QA', '+56911111111'));
  r2 := (v::json->>'reserva_id')::uuid;
  perform pg_temp.como(d, 'aal2', pg_temp.guardar(c, num => '555555555'));
  perform pg_temp.como(j, 'aal1', format('select public.autorizar_cobro_reserva(%L, 31500)::text', r2));
  v := pg_temp.como(j, 'aal1', format('select public.confirmar_reserva(%L)::text', r2));
  insert into r279 values ('E4 no se confirma ni se cobra con la cuenta sin confirmar', v like '%"ok"%false%'
    and (select sum(monto) from public.balance_movimientos where user_id = j) = 200000, v);
  v := pg_temp.como(j, 'aal1', format('select public.get_disponibilidad_cancha(%L, %L)::text', k, f));
  insert into r279 values ('E5 y no se ofrecen horas que después se rechazan', v like '%Cancha no disponible%', left(v, 120));
  perform pg_temp.como(t, 'aal2', format('select public.tesoreria_confirmar_cuenta(%L, 3)::text', c));

  -- ── C4. Versión nueva con plazo ──
  insert into public.mandato_versiones (version, texto, exigible_desde) values ('2099-01-01', 'Texto nuevo', current_date + 30);
  v := pg_temp.como(d, 'aal1', format('select public.admin_estado_pago(%L)::text', c));
  insert into r279 values ('C4 versión nueva dentro del plazo: sigue recibiendo y se le avisa', public.recinto_recibe_reservas(c) and v like '%"mandato_nuevo": true%', v);
  update public.mandato_versiones set exigible_desde = (now() at time zone 'America/Santiago')::date - 60 where version = ver;
  update public.mandato_versiones set exigible_desde = (now() at time zone 'America/Santiago')::date where version = '2099-01-01';
  insert into r279 values ('C5 pasado el plazo, deja de recibir', not public.recinto_recibe_reservas(c), null);
  perform pg_temp.como(d, 'aal2', format('select public.admin_aceptar_mandato(%L, %L)::text', c, '2099-01-01'));
  insert into r279 values ('C6 al aceptarla vuelve', public.recinto_recibe_reservas(c), null);

  -- ── G. Se va un dueño ──
  v := pg_temp.como(d, 'aal2', 'select public.delete_my_account()::text');
  insert into r279 values ('G1 habiendo otro dueño puede borrar su cuenta, y se pide mandato y cuenta de nuevo',
    not exists (select 1 from auth.users where id = d) and not public.recinto_recibe_reservas(c)
    and not (select cuenta_confirmada from public.recinto_datos_pago where complejo_id = c), v);
  insert into r279 values ('G4 la cuenta que anotó se borra, y el acuerdo que aceptó se conserva',
    (select rut is null and numero_cuenta is null and telefono_pagos is null and correo is null from public.recinto_datos_pago where complejo_id = c)
    and (select bool_and(aceptado_por is null and aceptado_usuario is not null and titular_rut = '76543210-3') from public.recinto_mandatos where complejo_id = c), null);
  v := pg_temp.como(d2, 'aal2', 'select public.delete_my_account()::text');
  insert into r279 values ('G2 el último dueño no, aunque quede un administrador', v like 'err:%Complejo 279%' and exists (select 1 from auth.users where id = d2), v);
  v := pg_temp.como(a, 'aal2', 'select public.delete_my_account()::text');
  insert into r279 values ('G3 el administrador sí', not exists (select 1 from auth.users where id = a), v);

  -- ── H. Apagado, nada cambia ──
  update public.feature_flags set activo = false where nombre = 'mandato_recinto_obligatorio';
  insert into r279 values ('H1 con el control apagado el recinto recibe igual', public.recinto_recibe_reservas(c), null);
end $$;

select case when ok then '✅' else '❌' end || ' ' || caso || case when ok then '' else coalesce(' — ' || detalle, '') end from r279 order by caso;

do $$ begin
  if exists (select 1 from r279 where ok is not true) then
    raise exception 'FALLÓ la 279: %', (select string_agg(caso, '; ') from r279 where ok is not true);
  end if;
end $$;

rollback;

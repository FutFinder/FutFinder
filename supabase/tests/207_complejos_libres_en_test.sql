-- =============================================================
-- FutFinder — pruebas de la migración 207 (`complejos_libres_en`).
--
--   1. Un día que no es hoy y una hora: el recinto aparece con esa hora.
--   2. Con una reserva confirmada en ese bloque, a esa hora ya no aparece;
--      una hora después, sí.
--   3. Con un bloqueo del recinto en ese bloque, tampoco aparece.
--   4. Sin hora, trae la primera libre del día.
--   5. Una hora fuera del horario de la cancha no trae el recinto.
--   6. Un recinto sin publicar no aparece nunca.
--   7. Una fecha a más de 30 días se toma como hoy (no revienta).
--   8. `anon` no la ejecuta.
--
-- Corre como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_yo uuid := gen_random_uuid();
  v_pub uuid := gen_random_uuid();
  v_oculto uuid := gen_random_uuid();
  v_cancha uuid := gen_random_uuid();
  v_cancha_oculta uuid := gen_random_uuid();
  v_dia date := (now() at time zone 'America/Santiago')::date + 3;
  v_hora text;
  v_n integer;
  v_rechazado boolean;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_yo, 'authenticated', 'authenticated',
    'r207-' || v_yo || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_pub, 'Recinto 207', 'Ñuñoa', -33.45, -70.60, true, true),
         (v_oculto, 'Recinto 207 oculto', 'Ñuñoa', -33.45, -70.60, false, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_pub, 'Cancha 207', 'futbol_7', 20000, 60, true),
         (v_cancha_oculta, v_oculto, 'Cancha 207 oculta', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '09:00', time '23:00'
    from unnest(array[v_cancha, v_cancha_oculta]) k, generate_series(0, 6) d;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_yo, 'role', 'authenticated')::text, true);

  -- ── Caso 1 ──
  select c.proxima_hora_libre into v_hora
    from public.complejos_libres_en(v_dia, time '20:00') c where c.id = v_pub;
  if v_hora is distinct from '20:00' then
    raise exception 'FALLÓ (caso 1): esperaba 20:00, vino %', v_hora;
  end if;
  raise notice 'OK (caso 1)';

  -- ── Caso 2 ──
  reset role;
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, modalidad, medio_pago, estado)
  values (v_cancha, v_yo, v_dia, time '20:00', time '21:00', 20000, 20000, 'completa', 'balance', 'confirmada');
  set local role authenticated;
  select count(*) into v_n from public.complejos_libres_en(v_dia, time '20:00') c where c.id = v_pub;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 2): con la hora reservada el recinto no debería aparecer';
  end if;
  select c.proxima_hora_libre into v_hora
    from public.complejos_libres_en(v_dia, time '21:00') c where c.id = v_pub;
  if v_hora is distinct from '21:00' then
    raise exception 'FALLÓ (caso 2): a las 21:00 sigue libre, vino %', v_hora;
  end if;
  raise notice 'OK (caso 2)';

  -- ── Caso 3 ──
  reset role;
  insert into public.cancha_bloqueos (cancha_id, fecha, hora_inicio, hora_fin, motivo)
  values (v_cancha, v_dia, time '21:00', time '22:00', 'Mantención');
  set local role authenticated;
  select count(*) into v_n from public.complejos_libres_en(v_dia, time '21:00') c where c.id = v_pub;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 3): con la hora bloqueada el recinto no debería aparecer';
  end if;
  raise notice 'OK (caso 3)';

  -- ── Caso 4 ──
  select c.proxima_hora_libre into v_hora
    from public.complejos_libres_en(v_dia, null) c where c.id = v_pub;
  if v_hora is distinct from '09:00' then
    raise exception 'FALLÓ (caso 4): sin hora esperaba la primera (09:00), vino %', v_hora;
  end if;
  raise notice 'OK (caso 4)';

  -- ── Caso 5 ──
  select count(*) into v_n from public.complejos_libres_en(v_dia, time '03:00') c where c.id = v_pub;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 5): a las 03:00 la cancha está cerrada';
  end if;
  raise notice 'OK (caso 5)';

  -- ── Caso 6 ──
  select count(*) into v_n from public.complejos_libres_en(v_dia, null) c where c.id = v_oculto;
  if v_n <> 0 then
    raise exception 'FALLÓ (caso 6): un recinto sin publicar no debería aparecer';
  end if;
  raise notice 'OK (caso 6)';

  -- ── Caso 7 ──
  perform * from public.complejos_libres_en(v_dia + 400, time '20:00');
  raise notice 'OK (caso 7)';

  -- ── Caso 8 ──
  reset role;
  set local role anon;
  begin
    perform * from public.complejos_libres_en(v_dia, null);
    v_rechazado := false;
  exception when insufficient_privilege then v_rechazado := true;
  end;
  reset role;
  if not v_rechazado then
    raise exception 'FALLÓ (caso 8): anon no debería ejecutarla';
  end if;
  raise notice 'OK (caso 8)';

  raise notice '=== TODOS LOS CASOS DE LA MIGRACIÓN 207 PASARON ===';
end $$;

rollback;

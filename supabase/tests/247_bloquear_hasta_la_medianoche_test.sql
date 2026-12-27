-- =============================================================
-- FutFinder — pruebas de la migración 247.
-- 00:00 como término es la medianoche, al bloquear y en el calendario.
-- Llama a las funciones como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_dueno    uuid := gen_random_uuid();
  v_adm      uuid := gen_random_uuid();
  v_a        uuid := gen_random_uuid();
  v_b        uuid := gen_random_uuid();
  v_complejo uuid := gen_random_uuid();
  v_cancha   uuid := gen_random_uuid();
  v_hoy      date := (now() at time zone 'America/Santiago')::date;
  v_fecha    date := (now() at time zone 'America/Santiago')::date + 20;
  v_j        json;
  v_r        uuid;
  v_bloqueo uuid;
  v_slot json;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r247-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_adm, v_a, v_b]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 247', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 247', 'futbol_7', 20000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_complejo, v_dueno, 'dueño', true, true, true),
         (v_complejo, v_adm, 'admin', false, false, false);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '00:00', time '24:00' from generate_series(0, 6) as d;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b]) as u;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  v_bloqueo := public.admin_crear_bloqueo(v_cancha, v_fecha, time '23:00', time '00:00');
  select s into v_slot from json_array_elements(public.admin_calendario_cancha(v_cancha, v_fecha)->'slots') s
   where s->>'hora_inicio' = '23:00';
  if v_slot->>'estado' <> 'bloqueada' then
    raise exception 'FALLÓ: el bloque de las 23:00 debería quedar bloqueado';
  end if;
  raise notice 'OK: se bloquea de 23:00 a 00:00';
  perform public.admin_actualizar_bloqueo(v_bloqueo, p_hora_inicio := time '22:00', p_hora_fin := time '00:00');
  perform public.admin_eliminar_bloqueo(v_bloqueo);
  raise notice 'OK: y se corrige hasta las 00:00';

  -- Con una reserva confirmada de 23:00 a 00:00 en esa hora.
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '23:00', 'completa', 'balance', p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r, (select total_jugador from public.reservas where id = v_r));
  perform public.confirmar_reserva(v_r);
  if (select estado from public.reservas where id = v_r) <> 'confirmada' then
    raise exception 'FALLÓ (montaje): la reserva tenía que quedar confirmada';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  select s into v_slot from json_array_elements(public.admin_calendario_cancha(v_cancha, v_fecha)->'slots') s
   where s->>'hora_inicio' = '23:00';
  if v_slot->>'estado' <> 'reservada' then
    raise exception 'FALLÓ: el calendario del recinto muestra «%» un bloque de 23:00 ya vendido', v_slot->>'estado';
  end if;
  raise notice 'OK: el calendario ve la reserva de medianoche';
  begin
    perform public.admin_crear_bloqueo(v_cancha, v_fecha, time '23:00', time '24:00');
    raise exception 'FALLÓ: se bloqueó encima de una reserva confirmada';
  exception when others then
    if sqlerrm not like '%reserva confirmada%' then raise; end if;
  end;
  raise notice 'OK: no se bloquea encima de ella';
end $$;

rollback;

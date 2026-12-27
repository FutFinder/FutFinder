-- =============================================================
-- FutFinder — pruebas de la migración 248.
-- El recinto ve partes pagadas sobre los cupos, no aceptados sobre invitados.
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
  v_det json;
  v_ag json;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r248-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_adm, v_a, v_b]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 248', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 248', 'futbol_7', 20000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_complejo, v_dueno, 'dueño', true, true, true),
         (v_complejo, v_adm, 'admin', false, false, false);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '00:00', time '24:00' from generate_series(0, 6) as d;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b]) as u;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '10:00', 'jugadores', 'balance', 10, p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.invitar_participante_reserva(v_r, v_b, 'jugador');
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  v_det := public.admin_reserva_detalle(v_r);
  select s into v_ag from json_array_elements(public.admin_agenda_complejo(v_complejo, v_fecha)->'reservas') s;
  for v_j in select unnest(array[v_det, v_ag]) loop
    if (v_j->>'participantes_aceptados')::int <> 0 or (v_j->>'participantes_total')::int <> 10
       or (v_j->>'partes_pagadas') is distinct from '0' or (v_j->>'partes_total') is distinct from '10' then
      raise exception 'FALLÓ: nadie pagó y el recinto lee % de %', v_j->>'participantes_aceptados', v_j->>'participantes_total';
    end if;
  end loop;
  raise notice 'OK: 0 de 10';
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  perform public.autorizar_cobro_reserva(v_r, (select cuota from public.reservas where id = v_r));
  perform set_config('request.jwt.claims', json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  v_det := public.admin_reserva_detalle(v_r);
  if (v_det->>'partes_pagadas') <> '1' or (v_det->>'partes_total') <> '10' then
    raise exception 'FALLÓ: pagó uno: % de %', v_det->>'partes_pagadas', v_det->>'partes_total';
  end if;
  raise notice 'OK: 1 de 10';
  -- La cuenta suelta no se llama desde fuera: diría cuánto va cualquier reserva.
  begin
    perform public.partes_de_reserva(v_r);
    raise exception 'FALLÓ: partes_de_reserva se puede llamar como usuario';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: la función interna está cerrada';
end $$;

rollback;

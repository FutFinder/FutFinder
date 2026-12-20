-- =============================================================
-- FutFinder — pruebas de la migración 226
--   1. No se confirma sobre una hora que el recinto bloqueó.
--   2. No se confirma una reserva que se cruza con otra confirmada,
--      aunque empiece a otra hora.
--   3. La disponibilidad no ofrece el bloque cruzado.
--   4. Lo que no se cruza se sigue pudiendo confirmar.
-- Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  u uuid := gen_random_uuid(); v_comp uuid; v_cancha uuid;
  v_a uuid; v_b uuid; v_f date := current_date + 300; v_err text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'r226-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');
  insert into public.profiles (id, username) values (u, 'r226' || substr(replace(u::text, '-', ''), 1, 10))
    on conflict (id) do nothing;
  insert into public.complejos (nombre, comuna, latitud, longitud, publicado)
    values ('r226 recinto', 'Ñuñoa', -33.45, -70.6, true) returning id into v_comp;
  insert into public.canchas_reservables (complejo_id, nombre, tipo, precio_hora, duracion_slot_min)
    values (v_comp, 'r226 cancha', 'futbol_7', 30000, 60) returning id into v_cancha;
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
    select v_cancha, d, '18:30', '22:30' from generate_series(0, 6) d;

  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
    values (v_cancha, u, v_f, '19:00', '20:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_a;

  -- Caso 1: el recinto bloquea después.
  insert into public.cancha_bloqueos (cancha_id, fecha, hora_inicio, hora_fin, creado_por, tipo)
    values (v_cancha, v_f, '19:00', '20:00', u, 'cerrado');
  v_err := null;
  begin update public.reservas set estado = 'confirmada' where id = v_a;
  exception when check_violation then v_err := sqlerrm; end;
  if v_err is null then raise exception 'CASO 1 FALLA: se confirmó sobre un bloqueo'; end if;
  delete from public.cancha_bloqueos where cancha_id = v_cancha;
  update public.reservas set estado = 'confirmada' where id = v_a;

  -- Caso 2: la grilla se desplazó (19:30) y choca con la de las 19:00.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
    values (v_cancha, u, v_f, '19:30', '20:30', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_b;
  v_err := null;
  begin update public.reservas set estado = 'confirmada' where id = v_b;
  exception when check_violation then v_err := sqlerrm; end;
  if v_err is null then raise exception 'CASO 2 FALLA: se confirmó una reserva cruzada'; end if;

  -- Caso 3: la disponibilidad no la ofrece (18:30-19:30 y 19:30-20:30 cruzan).
  if exists (
    select 1 from json_array_elements(public.get_disponibilidad_cancha(v_cancha, v_f) -> 'slots') s
     where s ->> 'hora_inicio' in ('18:30', '19:30') and (s ->> 'disponible')::boolean
  ) then raise exception 'CASO 3 FALLA: ofrece un bloque cruzado'; end if;

  -- Caso 4: lo contiguo sí.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad, medio_pago, precio_cancha, estado, cargo_servicio)
    values (v_cancha, u, v_f, '20:00', '21:00', 30000, 'completa', 'balance', 30000, 'armando', 1500) returning id into v_b;
  update public.reservas set estado = 'confirmada' where id = v_b;

  raise notice '226: 4/4 casos OK';
end;
$$;

rollback;

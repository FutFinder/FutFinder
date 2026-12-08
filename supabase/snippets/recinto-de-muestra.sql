-- =============================================================
-- Recinto de muestra: «Complejo Deportivo Alameda»
-- =============================================================
-- Un recinto que NO existe, para mostrarle FutFinder a dueños de
-- recintos: tiene las tres modalidades (5, 7 y 11, una de 90 min),
-- tarifas por franja, los seis cobros adicionales, todos los
-- servicios y bloqueos de ejemplo («cerrado» y «externo»).
-- Se creó en producción el 2026-12-07 a pedido de Vicente; el nombre
-- va sin «demo» a propósito. Ver docs/memoria/funcionalidades/reservas.md.
--
-- USO (como postgres, dentro de una transacción):
--   begin;
--   select set_config('demo.dueno', '<correo del dueño>', true);
--   select set_config('demo.encargado', '<correo de un encargado o el mismo del dueño>', true);
--   \i supabase/snippets/recinto-de-muestra.sql
--   commit;
-- Con el mismo correo en los dos, no se crea encargado.
do $$
declare
  v_dueno uuid := (select id from auth.users where email = current_setting('demo.dueno'));
  v_enc   uuid := (select id from auth.users where email = current_setting('demo.encargado'));
  v_c  uuid;
  k5 uuid; k7a uuid; k7b uuid; k11 uuid;
  d int;
  hoy date := (now() at time zone 'America/Santiago')::date;
begin
  if v_dueno is null then raise exception 'No existe la cuenta del dueño'; end if;

  insert into complejos (nombre, descripcion, direccion, region, comuna, latitud, longitud,
                         verificado_futfinder, publicado, aprobado_futfinder, created_by)
  values (
    'Complejo Deportivo Alameda',
    'Cuatro canchas de pasto sintético en pleno Santiago Centro: una de fútbol 5, dos de fútbol 7 y una de fútbol 11 reglamentaria. '
    || 'Camarines con duchas, iluminación LED para jugar de noche, estacionamiento y quincho para el tercer tiempo. '
    || 'Arrendamos balones y petos, y si quieren un partido serio les conseguimos árbitro.',
    'Av. Matta 520, Santiago',
    'Región Metropolitana de Santiago', 'Santiago',
    -33.4579, -70.6479,
    true, true, true, v_dueno)
  returning id into v_c;

  insert into complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_c, v_dueno, 'dueño', true, true, true);
  if v_enc is not null and v_enc <> v_dueno then
    -- Un encargado de turno: maneja la agenda y las canchas, no los precios ni la ficha.
    insert into complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
    values (v_c, v_enc, 'admin', true, false, false);
  end if;

  insert into canchas_reservables (complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values
    (v_c, 'Cancha 1',  'futbol_5',  25000, 60, true) returning id into k5;
  insert into canchas_reservables (complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values
    (v_c, 'Cancha 2',  'futbol_7',  35000, 60, true) returning id into k7a;
  insert into canchas_reservables (complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values
    (v_c, 'Cancha 3',  'futbol_7',  35000, 60, true) returning id into k7b;
  insert into canchas_reservables (complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values
    (v_c, 'Cancha 4', 'futbol_11', 80000, 90, true) returning id into k11;

  -- Horario: lunes a viernes 09–23, sábado y domingo 09–22. La de 11, de 10 a 22.
  for d in 0..6 loop
    insert into cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
    select k, d, '09:00', case when d in (0,6) then '22:00'::time else '23:00'::time end
      from unnest(array[k5, k7a, k7b]) k;
    -- 10 a 22: ocho bloques exactos de 90 minutos.
    insert into cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
    values (k11, d, '10:00', '22:00');
  end loop;

  -- Tarifas por franja: mañana más barata, noche de semana (punta) y fin de semana más caros.
  for d in 1..5 loop
    insert into cancha_tarifas (cancha_id, dia_semana, hora_desde, hora_hasta, precio) values
      (k5,  d, '09:00', '13:00', 20000), (k5,  d, '18:00', '23:00', 30000),
      -- Fútbol 7: «de 11 a 17 vale $20.000 y después el precio normal» ($35.000).
      (k7a, d, '11:00', '17:00', 20000),
      (k7b, d, '11:00', '17:00', 20000),
      (k11, d, '19:00', '22:00', 95000);
  end loop;
  foreach d in array array[0,6] loop
    insert into cancha_tarifas (cancha_id, dia_semana, hora_desde, hora_hasta, precio) values
      (k5, d, '09:00', '22:00', 30000), (k7a, d, '09:00', '22:00', 42000),
      (k7b, d, '09:00', '22:00', 42000), (k11, d, '10:00', '22:00', 95000);
  end loop;

  -- Adicionales: siempre opcionales, se cobran una vez por reserva junto con la cancha.
  insert into complejo_cobros (complejo_id, nombre, precio, activo) values
    (v_c, 'Árbitro', 15000, true),
    (v_c, 'Arriendo de balón', 2000, true),
    (v_c, 'Petos (2 equipos)', 3000, true),
    (v_c, 'Grabación del partido', 10000, true),
    (v_c, 'Quincho (2 horas)', 20000, true),
    (v_c, 'Pack de hidratación', 6000, true);

  insert into complejo_servicios (complejo_id, servicio)
  select v_c, s from unnest(array['estacionamiento','camarines','duchas','banos','quincho',
                                  'iluminacion','arriendo_balon','kiosco','graderias','wifi']) s;

  -- La agenda con vida los próximos días: una mantención y dos reservas tomadas por teléfono.
  insert into cancha_bloqueos (cancha_id, fecha, hora_inicio, hora_fin, motivo, creado_por, tipo, contacto_nombre, contacto_telefono) values
    (k11, hoy + 1, '10:00', '13:00', 'Mantención del pasto sintético', v_dueno, 'cerrado', null, null),
    (k7a, hoy + 2, '20:00', '21:00', 'Reserva por teléfono', v_dueno, 'externo', 'Equipo Los del Barrio', '+56900000001'),
    (k7b, hoy + 3, '21:00', '22:00', 'Liga semanal', v_dueno, 'externo', 'Liga Oficinas Centro', '+56900000002');

  raise notice 'Recinto demo creado: %', v_c;
end $$;

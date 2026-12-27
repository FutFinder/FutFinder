-- =============================================================
-- FutFinder — pruebas de la migración 246.
-- La solicitud de cancelación vence 12 horas antes del partido.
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
  v_c1 uuid; v_c2 uuid;
  v_cuando timestamp;
  v_caso record;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r246-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_adm, v_a, v_b]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 246', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 246', 'futbol_7', 20000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_complejo, v_dueno, 'dueño', true, true, true),
         (v_complejo, v_adm, 'admin', false, false, false);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '00:00', time '24:00' from generate_series(0, 6) as d;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b]) as u;

  insert into public.clubs (nombre, slug, created_by) values ('Uno 246', 'uno-' || v_a, v_a) returning id into v_c1;
  insert into public.clubs (nombre, slug, created_by) values ('Dos 246', 'dos-' || v_b, v_b) returning id into v_c2;
  insert into public.club_members (club_id, user_id, rol) values (v_c1, v_a, 'admin'), (v_c2, v_b, 'admin')
  on conflict (club_id, user_id) do update set rol = 'admin';

  -- En hora de Chile: un partido de hace 3 días, uno en 6 horas y uno en 20 días.
  for v_caso in select * from (values (interval '-3 days', false), (interval '6 hours', false),
                                      (interval '20 days', true)) as t(dentro_de, vale)
  loop
    reset role;
    v_cuando := date_trunc('hour', (now() + v_caso.dentro_de) at time zone 'America/Santiago');
    insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total,
      precio_cancha, modalidad, medio_pago, estado, es_desafio_club, club_organizador_id, club_rival_id,
      cancelacion_estado, cancelacion_solicitada_por_club_id)
    values (v_cancha, v_a, v_cuando::date, v_cuando::time, v_cuando::time + interval '1 hour', 20000,
      20000, 'capitanes', 'balance', 'confirmada', true, v_c1, v_c2, 'solicitada', v_c1)
    returning id into v_r;
    set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    v_j := public.responder_cancelacion_desafio(v_r, true);
    reset role;
    if (v_j->>'ok')::boolean is distinct from v_caso.vale then
      raise exception 'FALLÓ: aceptar un partido a % debería dar ok=%: %', v_caso.dentro_de, v_caso.vale, v_j;
    end if;
    if not v_caso.vale then
      if (select estado from public.reservas where id = v_r) <> 'confirmada' then
        raise exception 'FALLÓ: con el plazo vencido la reserva tiene que seguir confirmada';
      end if;
      set local role authenticated;
      v_j := public.responder_cancelacion_desafio(v_r, false);
      if (v_j->>'ok')::boolean is not false then
        raise exception 'FALLÓ: vencida tampoco se responde que no: %', v_j;
      end if;
    end if;
    raise notice 'OK: partido a %', v_caso.dentro_de;
  end loop;
end $$;

rollback;

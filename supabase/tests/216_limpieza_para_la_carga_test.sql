-- =============================================================
-- FutFinder — pruebas de la migración 216
--
--   1. Existe el trabajo `futfinder-limpiar-historial-cron`, diario, y su
--      orden borra lo de más de 7 días SIN tocar lo reciente ni la última
--      corrida de cada trabajo (la revisión diaria la mira; hay uno mensual).
--      Se ejecuta su comando de verdad sobre filas sembradas.
--   2. `reserva_cargos_servicio_select` ya no llama a `auth.uid()` suelto.
--   3. La política deja ver EXACTAMENTE lo mismo que antes: para cada
--      usuario y cada fila, verla como `authenticated` equivale a ser
--      organizador o participante de la reserva. Con filas, falla si no hay
--      ningún par visible (una comparación vacía no prueba nada); sin filas
--      (producción al 2026-12-01) lo avisa y sigue.
--   4. Las siete llaves foráneas tienen un índice que empieza por su columna.
--
-- Cómo correr: después de aplicar la 216 (o pegando la migración antes de
-- este archivo, dentro de la misma transacción). Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_cmd text; v_viejo bigint; v_nuevo bigint; v_n int;
  v_u uuid; v_r record; v_ve boolean; v_deberia boolean;
  v_pares int := 0; v_visibles int := 0; v_mal text := '';
  v_fk record;
begin
  -- ── Caso 1 ────────────────────────────────────────────────────
  select command into v_cmd from cron.job
   where jobname = 'futfinder-limpiar-historial-cron' and schedule = '40 3 * * *' and active;
  if v_cmd is null then
    raise exception 'CASO 1 FALLA: no está el trabajo diario futfinder-limpiar-historial-cron';
  end if;
  -- Trabajo -216001: una corrida vieja y una reciente → la vieja se va.
  -- Trabajo -216002 (como uno mensual): dos corridas viejas → queda la última.
  -- `runid` crece con el tiempo, como en el cron de verdad.
  insert into cron.job_run_details (jobid, runid, database, username, command, status, start_time, end_time)
  values (-216001, 9000000216001, current_database(), 'postgres', 'prueba 216', 'succeeded', now() - interval '9 days',  now() - interval '9 days'),
         (-216001, 9000000216002, current_database(), 'postgres', 'prueba 216', 'succeeded', now() - interval '1 day',   now() - interval '1 day'),
         (-216002, 9000000216003, current_database(), 'postgres', 'prueba 216', 'succeeded', now() - interval '60 days', now() - interval '60 days'),
         (-216002, 9000000216004, current_database(), 'postgres', 'prueba 216', 'succeeded', now() - interval '30 days', now() - interval '30 days');
  execute v_cmd;
  select count(*) into v_viejo from cron.job_run_details where runid = 9000000216001;
  select count(*) into v_nuevo from cron.job_run_details where runid = 9000000216002;
  if v_viejo <> 0 or v_nuevo <> 1 then
    raise exception 'CASO 1 FALLA: tras la limpieza quedan % viejas (debía 0) y % recientes (debía 1)', v_viejo, v_nuevo;
  end if;
  if (select array_agg(runid order by runid) from cron.job_run_details where jobid = -216002)
     is distinct from array[9000000216004::bigint] then
    raise exception 'CASO 1 FALLA: del trabajo mensual debía quedar sólo su última corrida (%)',
      (select array_agg(runid order by runid) from cron.job_run_details where jobid = -216002);
  end if;
  if exists (select 1 from cron.job_run_details where end_time < now() - interval '7 days'
              and runid not in (select max(runid) from cron.job_run_details group by jobid)) then
    raise exception 'CASO 1 FALLA: quedaron corridas de más de 7 días que no son la última de su trabajo';
  end if;

  -- ── Caso 2 ────────────────────────────────────────────────────
  -- Postgres guarda `(select auth.uid())` como `( SELECT auth.uid() AS uid)`:
  -- cada `auth.uid()` de la política tiene que ir dentro de un SELECT.
  select count(*) into v_n from pg_policies
   where tablename = 'reserva_cargos_servicio' and policyname = 'reserva_cargos_servicio_select'
     and roles = '{authenticated}' and cmd = 'SELECT'
     and (select count(*) from regexp_matches(qual, 'auth\.uid\(\)', 'g'))
       = (select count(*) from regexp_matches(qual, 'SELECT auth\.uid\(\)', 'gi'))
     and qual ~ 'auth\.uid\(\)';
  if v_n <> 1 then
    raise exception 'CASO 2 FALLA: la política sigue llamando a auth.uid() por fila';
  end if;

  -- ── Caso 3: ve exactamente lo mismo ───────────────────────────
  for v_u in select id from auth.users order by id loop
    for v_r in select reserva_id from public.reserva_cargos_servicio loop
      -- Los claims van ANTES de calcular lo esperado: las dos funciones
      -- miran `auth.uid()` y se niegan a contestar por otra persona.
      execute format('set local request.jwt.claims to %L',
        json_build_object('sub', v_u, 'role', 'authenticated', 'aal', 'aal2')::text);
      v_deberia := coalesce(public.es_organizador_de_reserva(v_r.reserva_id, v_u), false)
                or coalesce(public.es_participante_de_reserva(v_r.reserva_id, v_u), false);
      execute 'set local role authenticated';
      select exists (select 1 from public.reserva_cargos_servicio where reserva_id = v_r.reserva_id) into v_ve;
      execute 'reset role';
      v_pares := v_pares + 1;
      if v_ve then v_visibles := v_visibles + 1; end if;
      if v_ve is distinct from v_deberia then
        v_mal := v_mal || format(E'\n  usuario %s fila %s: ve=%s debería=%s', v_u, v_r.reserva_id, v_ve, v_deberia);
      end if;
    end loop;
  end loop;
  if v_mal <> '' then
    raise exception 'CASO 3 FALLA:%', v_mal;
  end if;
  -- Producción no tenía filas al 2026-12-01 (aún no se cobra el cargo):
  -- ahí no hay nada que comparar y se avisa. Con filas, al menos una tiene
  -- que verse, o la comparación no probó nada.
  if v_pares = 0 then
    raise notice '216: CASO 3 sin filas en reserva_cargos_servicio, nada que comparar';
  elsif v_visibles = 0 then
    raise exception 'CASO 3 FALLA: ningún par visible entre % (la comparación no probó nada)', v_pares;
  end if;

  -- ── Caso 4 ────────────────────────────────────────────────────
  for v_fk in
    select c.conrelid, c.conname, c.conkey[1] as col
      from pg_constraint c
     where c.conname in ('club_challenge_proposals_cancha_reservable_id_fkey', 'club_logros_match_id_fkey',
                         'club_nominas_cerrada_por_fkey', 'club_nominas_editada_por_fkey',
                         'club_recordatorios_cobro_deudor_id_fkey', 'club_recordatorios_cobro_pagador_id_fkey',
                         'club_trofeos_created_by_fkey')
  loop
    if not exists (select 1 from pg_index i where i.indrelid = v_fk.conrelid and i.indkey[0] = v_fk.col) then
      raise exception 'CASO 4 FALLA: % sigue sin índice', v_fk.conname;
    end if;
  end loop;
  select count(*) into v_n from pg_constraint where conname like any (array[
    'club_challenge_proposals_cancha_reservable_id_fkey', 'club_logros_match_id_fkey',
    'club_nominas_cerrada_por_fkey', 'club_nominas_editada_por_fkey',
    'club_recordatorios_cobro_deudor_id_fkey', 'club_recordatorios_cobro_pagador_id_fkey',
    'club_trofeos_created_by_fkey']);
  if v_n <> 7 then
    raise exception 'CASO 4 FALLA: se esperaban 7 llaves y hay %', v_n;
  end if;

  raise notice '216: 4/4 casos OK (% pares usuario-fila comparados, % visibles)', v_pares, v_visibles;
end;
$$;

rollback;

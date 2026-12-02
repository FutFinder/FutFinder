-- =============================================================
-- 216. LIMPIEZA ANTES DE LA CARGA
--
-- Tres arreglos chicos que salieron del diagnóstico «100 usuarios a la
-- vez» del 2026-12-01 (get_advisors de rendimiento y tamaño de la base).
-- Ninguno cambia lo que ve un usuario.
--
-- 1. EL HISTORIAL DEL CRON SE BORRA SOLO. `cron.job_run_details` guarda una
--    fila por cada ejecución de cada trabajo y nadie la borraba: 260 202
--    filas y 48 MB, el 60 % de una base de 81 MB (el plan Free tiene 500 MB).
--    Un trabajo diario borra lo de más de 7 días, salvo la última corrida
--    de cada trabajo: la revisión diaria (docs/memoria/operacion/
--    revision-diaria.md) mira `max(end_time)` para saber si el cron sigue
--    vivo, y `truescore-inactividad` corre una vez al mes. La primera pasada se lleva
--    unas 240 000 filas; el espacio lo reutiliza Postgres para lo nuevo
--    (el archivo no se achica sin un VACUUM FULL, que no hace falta).
--
-- 2. `reserva_cargos_servicio_select` llamaba a `auth.uid()` por cada fila
--    (advisor `auth_rls_initplan`). Con `(select auth.uid())` se evalúa una
--    vez por consulta. Misma condición, mismos roles.
--
-- 3. ÍNDICES PARA SIETE LLAVES FORÁNEAS que no tenían (advisor
--    `unindexed_foreign_keys`). Sin ellos, borrar un perfil, un partido o
--    una cancha reservable recorre esas tablas enteras para revisar la
--    llave. Hoy son tablas chicas, así que `create index` normal (dentro de
--    la transacción) basta.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/216_limpieza_para_la_carga_test.sql
-- =============================================================

-- ── 1. Historial del cron ────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'futfinder-limpiar-historial-cron';
    perform cron.schedule(
      'futfinder-limpiar-historial-cron',
      '40 3 * * *',
      -- `not in` sobre el máximo de cada trabajo: se calcula una vez (son
      -- ~17 valores), no una vez por fila. La tabla no tiene índice por jobid.
      $q$delete from cron.job_run_details
          where end_time < now() - interval '7 days'
            and runid not in (select max(runid) from cron.job_run_details group by jobid);$q$
    );
  end if;
end $$;

-- ── 2. La política que evaluaba auth.uid() por fila ───────────
drop policy if exists "reserva_cargos_servicio_select" on public.reserva_cargos_servicio;
create policy "reserva_cargos_servicio_select"
  on public.reserva_cargos_servicio
  for select
  to authenticated
  using (
    public.es_organizador_de_reserva(reserva_id, (select auth.uid()))
    or public.es_participante_de_reserva(reserva_id, (select auth.uid()))
  );

-- ── 3. Índices de llaves foráneas ─────────────────────────────
create index if not exists club_challenge_proposals_cancha_reservable_id_idx
  on public.club_challenge_proposals (cancha_reservable_id);
create index if not exists club_logros_match_id_idx
  on public.club_logros (match_id);
create index if not exists club_nominas_cerrada_por_idx
  on public.club_nominas (cerrada_por);
create index if not exists club_nominas_editada_por_idx
  on public.club_nominas (editada_por);
create index if not exists club_recordatorios_cobro_deudor_id_idx
  on public.club_recordatorios_cobro (deudor_id);
create index if not exists club_recordatorios_cobro_pagador_id_idx
  on public.club_recordatorios_cobro (pagador_id);
create index if not exists club_trofeos_created_by_idx
  on public.club_trofeos (created_by);

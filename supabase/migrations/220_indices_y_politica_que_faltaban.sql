-- =============================================================
-- 220. LOS ÍNDICES Y LA POLÍTICA QUE LA 170 YA ESTABA CANTANDO
--
-- El arnés de la 170 (`170_la_base_aguanta_mas_gente_a_la_vez_test.sql`) mide
-- dos cosas que se fueron desfasando con las migraciones nuevas, y llevaba
-- rojo sin que nadie lo corriera (el CI de arneses ni siquiera llegaba a él;
-- ver «Pendientes»):
--
--   E1. Ninguna política llama `auth.uid()` a secas. Postgres evalúa una
--       llamada a secas UNA VEZ POR FILA; envuelta en `(select auth.uid())`
--       la evalúa una vez por consulta. `reserva_cargos_servicio_select` (la
--       205) lo llamaba a secas dos veces.
--   E2. Toda llave foránea tiene un índice que la cubra. Sin índice, borrar
--       o actualizar la fila de la que depende obliga a recorrer la tabla
--       entera, y los joins por esa columna también. Nueve llaves de las
--       tablas de clubes (nóminas, logros, trofeos, recordatorios de cobro,
--       partidos de afuera, propuestas) nacieron sin él.
--
-- No cambia ningún comportamiento: sólo la forma de ejecutarlo.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── E1. La política del cargo por servicio ───────────────────────
drop policy if exists "reserva_cargos_servicio_select" on public.reserva_cargos_servicio;
create policy "reserva_cargos_servicio_select"
    on public.reserva_cargos_servicio for select
    to authenticated
    using (
        public.es_organizador_de_reserva(reserva_id, (select auth.uid()))
        or public.es_participante_de_reserva(reserva_id, (select auth.uid()))
    );

-- ── E2. Los índices de las llaves foráneas ───────────────────────
create index if not exists idx_club_challenge_proposals_cancha_reservable
    on public.club_challenge_proposals(cancha_reservable_id);
create index if not exists idx_club_logros_match
    on public.club_logros(match_id);
create index if not exists idx_club_nominas_cerrada_por
    on public.club_nominas(cerrada_por);
create index if not exists idx_club_nominas_editada_por
    on public.club_nominas(editada_por);
create index if not exists idx_club_partidos_externos_creado_por
    on public.club_partidos_externos(creado_por);
create index if not exists idx_club_partidos_externos_editado_por
    on public.club_partidos_externos(editado_por);
create index if not exists idx_club_recordatorios_cobro_deudor
    on public.club_recordatorios_cobro(deudor_id);
create index if not exists idx_club_recordatorios_cobro_pagador
    on public.club_recordatorios_cobro(pagador_id);
create index if not exists idx_club_trofeos_created_by
    on public.club_trofeos(created_by);

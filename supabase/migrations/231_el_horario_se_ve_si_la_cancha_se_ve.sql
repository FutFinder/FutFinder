-- =============================================================
-- 231. EL HORARIO Y LA TARIFA SE VEN SI LA CANCHA SE VE
--
-- `cancha_horario_reglas_select` (54) y `cancha_tarifas_select` (64) son
-- `using (true)`: con el id de una cancha apagada, o de un recinto
-- despublicado o todavía en armado, cualquiera (incluso sin cuenta) leía su
-- horario y sus precios. La 65 acotó `complejos` y `canchas_reservables`
-- pero estas dos quedaron abiertas. Reservar ya no se podía (228–230); esto
-- cierra lo que quedaba a la vista.
--
-- La regla nueva es la misma que ya decide quién ve la cancha: la fila se ve
-- si la cancha se ve. La subconsulta sobre `canchas_reservables` corre con
-- la RLS de quien pregunta, así que hereda sus dos políticas tal cual:
--   · `canchas_reservables_select_publico`: cancha activa en recinto
--     publicado → la ve cualquiera (jugador o sin cuenta), como hoy.
--   · `canchas_reservables_select_admin` (`es_admin_cancha`): el personal
--     del recinto ve las suyas aunque estén apagadas o el recinto no esté
--     publicado → el panel (`horariosDeCancha`, tarifas) sigue igual.
-- No se duplica la regla: si mañana cambia quién ve una cancha, el horario y
-- la tarifa lo siguen solos.
--
-- Las funciones `security definer` que leen estas tablas (disponibilidad,
-- precio del bloque, `complejos_libres_en`, `crear_reserva`) no pasan por la
-- RLS y no cambian. Las escrituras siguen sólo por RPC (no hay políticas de
-- insert/update/delete).
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

drop policy if exists cancha_horario_reglas_select on public.cancha_horario_reglas;
create policy cancha_horario_reglas_select on public.cancha_horario_reglas
    for select
    using (exists (
        select 1 from public.canchas_reservables k
         where k.id = cancha_horario_reglas.cancha_id
    ));

drop policy if exists cancha_tarifas_select on public.cancha_tarifas;
create policy cancha_tarifas_select on public.cancha_tarifas
    for select
    using (exists (
        select 1 from public.canchas_reservables k
         where k.id = cancha_tarifas.cancha_id
    ));

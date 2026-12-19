-- =============================================================
-- 220. LOS ÍNDICES QUE LE FALTABAN A LOS PARTIDOS DE AFUERA
--
-- El arnés de la 170 (`170_la_base_aguanta_mas_gente_a_la_vez_test.sql`, caso
-- E2) exige que toda llave foránea de `public` tenga un índice que la cubra.
-- Sin él, borrar o actualizar la fila de la que depende obliga a recorrer la
-- tabla entera, y los joins por esa columna también.
--
-- Las tablas de clubes de la 209 a la 212 nacieron sin esos índices y la 216
-- («limpieza para la carga») los agregó. La 218 (partidos fuera de la app)
-- repitió el descuido en sus dos llaves a `profiles`: `creado_por` y
-- `editado_por` de `club_partidos_externos`. Eso es lo único que faltaba
-- (medido contra producción el 2026-12-19 con un ensayo en seco: antes, 2
-- llaves sin índice; después, 0).
--
-- No cambia ningún comportamiento.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create index if not exists club_partidos_externos_creado_por_idx
    on public.club_partidos_externos(creado_por);
create index if not exists club_partidos_externos_editado_por_idx
    on public.club_partidos_externos(editado_por);

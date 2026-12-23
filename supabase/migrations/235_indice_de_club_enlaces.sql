-- =============================================================
-- 235. ÍNDICE PARA LA LLAVE FORÁNEA DE `club_enlaces.creado_por`
--
-- La 233 creó `club_enlaces` con `creado_por → auth.users` sin índice, y el
-- arnés de la 170 («toda llave foránea tiene índice») lo cazó en el CI el
-- mismo día. Sin él, borrar una cuenta recorre la tabla entera para poner
-- `creado_por` en NULL. `club_id` ya está cubierto por la llave primaria.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create index if not exists club_enlaces_creado_por_idx on public.club_enlaces (creado_por);

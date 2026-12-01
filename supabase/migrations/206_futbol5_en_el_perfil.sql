-- =============================================================
-- FutFinder migration 206: el perfil del jugador admite Fútbol 5
-- =============================================================
-- `profiles.modalidad` (migración 30) sólo aceptaba 'futbol7', 'futbol11' y
-- 'ambos', aunque desde la 183 se publican partidos de Fútbol 5 y desde la
-- 201 un club puede jugar varias modalidades. El perfil pasa a usar el MISMO
-- vocabulario que `clubs.modalidad`: una o varias de 5 · 7 · 11 con un valor
-- canónico por combinación, en la misma columna de texto
-- (`src/utils/clubModalidad.js`).
--
-- La columna es descriptiva: ninguna función de la base lee
-- `profiles.modalidad` (comprobado en `pg_proc` el 2026-12-01; la única que
-- menciona «modalidad» junto a perfiles es `aprobar_propuesta`, y lee la del
-- partido). Los valores que ya existen ('ambos' en dos perfiles, el resto
-- nulo) siguen siendo válidos y significan lo mismo, así que no hay que
-- migrar filas.
--
-- Se aplica ANTES de publicar la app que ofrece Fútbol 5 en «Editar
-- perfil»: con el `check` viejo, guardar un perfil con 'futbol5' falla.
--
-- Idempotente.
-- =============================================================

alter table public.profiles drop constraint if exists profiles_modalidad_check;
alter table public.profiles
    add constraint profiles_modalidad_check
    check (modalidad is null or modalidad in (
        'futbol5', 'futbol7', 'futbol11',
        'futbol5_7', 'futbol5_11', 'ambos',
        'futbol5_7_11'
    ));

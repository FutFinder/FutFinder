-- 217. Cinco niveles para el partido.
--
-- `matches_nivel_check` sólo aceptaba 'recreativo', 'intermedio' y
-- 'competitivo'. El formulario de publicar y el de editar tienen que ofrecer
-- cinco, y el vocabulario de cinco que ya existe es el de `clubs.nivel`
-- (migración 199): recreativo, amateur, intermedio, competitivo, elite.
-- Se usa el mismo, para que «nivel» signifique lo mismo en toda la app.
--
-- Basta con ampliar el CHECK: `publicar_partido_con_asientos` (182) y el
-- `update` de editar pasan el valor tal cual, y ninguna función del esquema
-- compara contra la lista de niveles (revisado en `pg_proc` el 2026-12-08).
--
-- Lo que NO cambia, a propósito:
--   · `club_challenge_proposals.nivel` (156) sigue en tres: los desafíos
--     entre clubes son otro producto y abrirlos es otra decisión.
--   · El valor por omisión sigue siendo 'recreativo'.
--
-- Orden: esta migración va ANTES del cliente que ofrece los cinco. Con el
-- CHECK viejo, publicar un partido «Amateur» o «Élite» falla.
--
-- Idempotente: se puede correr dos veces.

alter table public.matches drop constraint if exists matches_nivel_check;
alter table public.matches
    add constraint matches_nivel_check
    check (nivel in ('recreativo', 'amateur', 'intermedio', 'competitivo', 'elite'));

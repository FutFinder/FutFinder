-- =============================================================
-- 224. `messages` SALE DE LA PUBLICACIÓN DE REALTIME
--
-- CUÁNDO APLICARLA: el día del lanzamiento, cuando la gente use el build con
-- el chat por Broadcast (175). NO antes: los builds viejos escuchan `messages`
-- con `postgres_changes` y se quedarían sin chat en vivo (tendrían que salir y
-- volver a entrar al hilo para ver lo nuevo). La web siempre trae el cliente
-- nuevo, así que no le afecta.
--
-- POR QUÉ. Desde la 175 cada mensaje ya llega a sus destinatarios por
-- Broadcast (`realtime.send` en un disparador). Mientras `messages` siga en
-- `supabase_realtime`, Realtime además decodifica cada mensaje del registro de
-- cambios y evalúa la RLS por cada suscriptor de `postgres_changes`: trabajo
-- doble por cada mensaje, que con 100–200 personas a la vez es lo que más
-- crece. `attendees` (nómina en vivo) y `notifications` (la campana) siguen en
-- la publicación: todavía se escuchan con `postgres_changes`.
--
-- Comprobar antes de aplicar: en el cliente no queda ningún
-- `postgres_changes` sobre `messages`:
--   grep -rn "table: 'messages'" src   → nada
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

do $$
begin
  if exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime drop table public.messages;
  end if;
end $$;

-- =============================================================
-- 277. PEDIR EL MISMO CUPO TIENE TOPE
--
-- Pedir un cupo, retirarlo y volver a pedirlo le manda un aviso nuevo a quien
-- organiza cada vez. La 273 puso tope por destino a la amistad, los clubes y
-- los desafíos; los partidos quedaron fuera. Es el mismo tope y el mismo
-- mensaje: 5 veces al día por persona y partido.
--
-- Cuenta sólo cuando la persona se anota a sí misma: sentar amigos o formar
-- la nómina de un club no gasta de este tope. No toca datos.
-- Pruebas: supabase/tests/277_pedir_el_mismo_cupo_tiene_tope_test.sql
-- =============================================================

drop trigger if exists trg_limite_por_destino on public.attendees;
create trigger trg_limite_por_destino before insert on public.attendees
  for each row when (new.id_jugador = auth.uid())
  execute function public.tg_limite_por_destino('cupo', 'id_partido', '5', '86400');

-- =============================================================
-- 250 · Unirse a un club por enlace pide el alta terminada.
--
-- `unirse_al_club_por_enlace` (233) sólo exigía sesión: una cuenta a medias
-- (sin edad ni términos) quedaba dentro del club antes de que la app la
-- mandara a completar el alta. `onboarding_completed` se marca al final de
-- «¿Dónde juegas?», después de la fecha de nacimiento y los términos.
--
-- Idéntica a la 233 salvo ese chequeo. `create or replace` conserva los
-- privilegios. No toca datos.
-- =============================================================

create or replace function public.unirse_al_club_por_enlace(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_club uuid;
begin
  if v_uid is null then raise exception 'Inicia sesión para unirte' using errcode = '42501'; end if;

  select club_id into v_club from public.club_enlaces
   where token = p_token and length(coalesce(p_token, '')) = 32;
  if v_club is null then
    return jsonb_build_object('ok', false, 'reason', 'Este enlace ya no sirve. Pídele uno nuevo a quien te invitó.');
  end if;

  if exists (select 1 from public.club_members where club_id = v_club and user_id = v_uid) then
    return jsonb_build_object('ok', true, 'club_id', v_club, 'ya_era', true);
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and onboarding_completed) then
    return jsonb_build_object('ok', false, 'reason', 'Termina de crear tu cuenta antes de unirte al club.');
  end if;

  -- Los topes (3 clubes por persona, integrantes por plan) los hacen cumplir
  -- los disparadores de `club_members`; su mensaje sube tal cual.
  insert into public.club_members (club_id, user_id, rol) values (v_club, v_uid, 'jugador');

  -- Una solicitud pendiente en este club ya no tiene sentido. Se borra: darla
  -- por aprobada dispararía `handle_club_request_approved`, que vuelve a
  -- insertar en `club_members` y chocaría con la fila recién puesta.
  delete from public.club_join_requests
   where club_id = v_club and user_id = v_uid and status = 'pending';

  return jsonb_build_object('ok', true, 'club_id', v_club, 'ya_era', false);
end $function$;

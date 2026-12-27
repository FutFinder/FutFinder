-- =============================================================
-- FutFinder migration 254: sacar a alguien del club no es que se vaya
-- =============================================================
-- Auditoría profunda #97 y #98. El disparador de `club_members` corría en
-- cualquier DELETE: avisaba «abandonó el club» aunque lo hubieran sacado, el
-- afectado no se enteraba y podía volver con el mismo enlace.
-- `unirse_al_club_por_enlace` parte de la versión de la 250.
-- Idempotente.
-- =============================================================

create table if not exists public.club_expulsados (
    club_id    uuid not null references public.clubs(id) on delete cascade,
    user_id    uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (club_id, user_id)
);
alter table public.club_expulsados enable row level security;
revoke all on public.club_expulsados from public, anon, authenticated;
create index if not exists club_expulsados_user_idx on public.club_expulsados (user_id);

CREATE OR REPLACE FUNCTION public.notify_club_member_left()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_club_nombre text;
    v_username    text;
    v_admin       record;
    v_quien       uuid := auth.uid();
    v_expulsion   boolean;
begin
    -- Si el club ya no existe (cascade delete porque era el último
    -- miembro y se borró el club) la query devuelve null y no pasa nada.
    select nombre into v_club_nombre from public.clubs where id = old.club_id;
    if v_club_nombre is null then
        return old;
    end if;

    -- Borrando el club entero nadie «abandona» ni es sacado.
    if coalesce(current_setting('futfinder.borrando_club', true), '') = 'si' then
        return old;
    end if;

    select username into v_username from public.profiles where id = old.user_id;

    -- Quien borra la fila de otra persona la está sacando del club.
    v_expulsion := v_quien is not null and v_quien <> old.user_id;

    if v_expulsion then
        insert into public.club_expulsados (club_id, user_id)
        values (old.club_id, old.user_id)
        on conflict (club_id, user_id) do update set created_at = now();

        insert into public.notifications (user_id, type, title, body, data)
        values (
            old.user_id,
            'club_member_left',
            'Ya no eres parte de ' || v_club_nombre,
            'Un administrador te sacó del club.',
            jsonb_build_object('clubId', old.club_id)
        );
    end if;

    -- Solo notifica a admins (excepto si el que se fue era admin y ya no está)
    for v_admin in
        select user_id from public.club_members
        where club_id = old.club_id
          and rol = 'admin'
          and user_id <> old.user_id
          and user_id is distinct from v_quien
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_admin.user_id,
            'club_member_left',
            '👋 ' || coalesce(v_username, 'Un jugador')
                || case when v_expulsion then ' ya no está en ' else ' abandonó ' end || v_club_nombre,
            'Puedes invitar a otros jugadores para completar el equipo.',
            jsonb_build_object(
                'clubId',     old.club_id,
                'fromUserId', old.user_id
            )
        );
    end loop;

    return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.unirse_al_club_por_enlace(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- 250: el alta terminada.
  if not exists (select 1 from public.profiles where id = v_uid and onboarding_completed) then
    return jsonb_build_object('ok', false, 'reason', 'Termina de crear tu cuenta antes de unirte al club.');
  end if;

  -- A quien sacaron del club el enlace no lo vuelve a meter; una invitación
  -- o una solicitud aprobada sí (la borra de `club_expulsados`).
  if exists (select 1 from public.club_expulsados where club_id = v_club and user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason',
      'Te sacaron de este club, así que este enlace no te sirve. Si fue un error, pide que te inviten de nuevo.');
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

CREATE OR REPLACE FUNCTION public.delete_club_as_admin(p_club_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'No autenticado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM club_members
    WHERE club_id = p_club_id
      AND user_id = v_user_id
      AND rol = 'admin'
  ) THEN
    RETURN jsonb_build_object('error', 'No tienes permiso para eliminar este club');
  END IF;

  perform set_config('futfinder.borrando_club', 'si', true);

  -- Orden explícito de borrado para respetar las FK
  DELETE FROM messages          WHERE club_id = p_club_id;
  DELETE FROM club_join_requests WHERE club_id = p_club_id;
  DELETE FROM club_members      WHERE club_id = p_club_id;
  DELETE FROM clubs             WHERE id       = p_club_id;
  perform set_config('futfinder.borrando_club', '', true);

  RETURN jsonb_build_object('success', true);
END;
$function$;

-- Si vuelve a entrar (invitación o solicitud aprobada), se olvida la expulsión.
create or replace function public.club_olvida_expulsion()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.club_expulsados where club_id = new.club_id and user_id = new.user_id;
  return new;
end $$;
revoke all on function public.club_olvida_expulsion() from public, anon, authenticated;

drop trigger if exists trg_club_olvida_expulsion on public.club_members;
create trigger trg_club_olvida_expulsion
  after insert on public.club_members
  for each row execute function public.club_olvida_expulsion();

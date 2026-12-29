-- =============================================================
-- 278. UN SOLO AVISO POR INGRESO AL CLUB
--
-- Cuando alguien aceptaba una invitación, cada administrador recibía dos
-- avisos por lo mismo: «aceptó tu invitación» y «se unió». Y quien aprobaba
-- una solicitud recibía el aviso de lo que acababa de hacer. El resto del club
-- sigue recibiendo «se unió», igual que al entrar por el enlace.
--
-- Mismo cuerpo que el vigente, más esas dos condiciones. No toca datos.
-- Pruebas: supabase/tests/278_un_solo_aviso_por_ingreso_al_club_test.sql
-- =============================================================

CREATE OR REPLACE FUNCTION public.notify_club_member_joined()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_club_nombre text;
    v_username    text;
    v_member      record;
    v_por_invitacion boolean;
begin
    -- El alta la hace `handle_club_request_approved` desde el disparador de la
    -- solicitud (profundidad 2 o más), antes de cerrarla. Entrar por el enlace
    -- inserta directo (profundidad 1), aunque haya una invitación pendiente.
    v_por_invitacion := pg_trigger_depth() > 1 and exists (
        select 1 from public.club_join_requests
         where club_id = new.club_id and user_id = new.user_id
           and tipo = 'invitacion' and status = 'pending');

    select nombre into v_club_nombre from public.clubs where id = new.club_id;
    select username into v_username  from public.profiles where id = new.user_id;

    -- Notifica a todos los miembros existentes, excepto al recién llegado
    for v_member in
        select user_id from public.club_members
        where club_id = new.club_id
          and user_id <> new.user_id
          -- 278: quien aprueba la solicitud ya lo sabe.
          and user_id is distinct from auth.uid()
          -- 278: al aceptar una invitación, a los administradores les llega
          -- `club_invite_accepted`; este sería el segundo por lo mismo.
          and not (v_por_invitacion and rol = 'admin')
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_member.user_id,
            'club_member_joined',
            '⚽ ' || coalesce(v_username, 'Un jugador') || ' se unió a ' || coalesce(v_club_nombre, 'tu club'),
            'El club sigue creciendo.',
            jsonb_build_object(
                'clubId',     new.club_id,
                'fromUserId', new.user_id
            )
        );
    end loop;

    return new;
end;
$function$;

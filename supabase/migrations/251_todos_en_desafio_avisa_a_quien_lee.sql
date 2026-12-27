-- =============================================================
-- 251. `/todos` EN UN DESAFÍO AVISA A QUIEN PUEDE LEER EL HILO
--
-- Auditoría profunda, error 34. El hilo del desafío lo leen quienes tienen
-- el permiso `chatClubs` (migraciones 119 y 200), pero el aviso seguía
-- saliendo sólo para `rol = 'admin'`: capitanes y delegados no se enteraban
-- de un `/todos` (`/importante` sólo existe en el chat de club).
--
-- El cuerpo es el de la 241 con sólo ese cambio. Idempotente.
-- Pruebas: supabase/tests/251_todos_en_desafio_avisa_a_quien_lee_test.sql
-- =============================================================

CREATE OR REPLACE FUNCTION public.chat_notify_mention_all()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_sender_username text;
    v_thread_key      text;
    v_thread_title    text;
    v_recipient_ids   uuid[];
    v_recipient_id    uuid;
    v_existing_id     uuid;
    v_existing_count  int;
    v_important       boolean := coalesce(new.is_important, false);
begin
    -- 241: `/importante` también avisa. Un mensaje lleva un solo comando, así
    -- que nunca traía `mention_all` y no avisaba a nadie.
    if not (new.mention_all or v_important) then
        return new;
    end if;

    select username into v_sender_username
    from public.profiles where id = new.sender_id;

    if new.club_id is not null then
        v_thread_key := 'club:' || new.club_id::text;
        select nombre into v_thread_title from public.clubs where id = new.club_id;

        select array_agg(user_id) into v_recipient_ids
        from public.club_members
        where club_id = new.club_id
          and user_id <> new.sender_id;

    elsif new.match_id is not null then
        v_thread_key := 'match:' || new.match_id::text;
        select titulo into v_thread_title from public.matches where id = new.match_id;

        select array_agg(id_jugador) into v_recipient_ids
        from public.attendees
        where id_partido = new.match_id
          and estado in ('inscrito', 'confirmado_gps')
          and id_jugador <> new.sender_id;

    elsif new.challenge_id is not null then
        v_thread_key := 'challenge:' || new.challenge_id::text;

        select cr.nombre || ' vs ' || cd.nombre
        into   v_thread_title
        from   public.club_challenges c
        join   public.clubs cr on cr.id = c.club_retador_id
        join   public.clubs cd on cd.id = c.club_retado_id
        where  c.id = new.challenge_id;

        -- 251: los participantes son quienes pueden LEER el hilo (permiso
        -- `chatClubs`: admins, y capitanes o delegados), la misma regla de
        -- la RLS y de `chat_destinatarios`. Antes, sólo los admins.
        select array_agg(distinct m.user_id) into v_recipient_ids
        from public.club_challenges c
        join public.club_members m
          on m.club_id in (c.club_retador_id, c.club_retado_id)
        where c.id = new.challenge_id
          and m.user_id <> new.sender_id
          and public.chat_puede_ver_desafio(c.id, m.user_id);
    else
        return new;
    end if;

    foreach v_recipient_id in array coalesce(v_recipient_ids, array[]::uuid[])
    loop
        -- 241: `/importante` llega igual a quien silenció, y cada uno es un
        -- aviso NUEVO: el push sale en el INSERT de `notifications`, así que
        -- agruparlo con uno sin leer lo dejaba mudo.
        if v_important then
            insert into public.notifications (user_id, type, title, body, data)
            values (
                v_recipient_id,
                'chat_mention_all',
                coalesce(v_sender_username, 'Alguien') || ' envió un aviso importante en '
                    || coalesce(v_thread_title, 'el chat'),
                left(new.content, 100),
                jsonb_build_object(
                    'threadKey',  v_thread_key,
                    'fromUserId', new.sender_id::text,
                    'messageId',  new.id::text,
                    'important',  true
                )
            );
            continue;
        end if;

        -- 169: quien silenció el hilo no recibe el `/todos`.
        if exists (
            select 1 from public.chat_mutes
             where user_id = v_recipient_id and thread_key = v_thread_key
        ) then
            continue;
        end if;

        select id, coalesce((data->>'mentionCount')::int, 1)
        into v_existing_id, v_existing_count
        from public.notifications
        where user_id = v_recipient_id
          and type = 'chat_mention_all'
          and read = false
          and data->>'threadKey' = v_thread_key
          -- 241: un `/todos` no se monta sobre un aviso importante.
          and coalesce(data->>'important', 'false') <> 'true'
        order by created_at desc
        limit 1;

        if v_existing_id is not null then
            update public.notifications
            set title = coalesce(v_sender_username, 'Alguien')
                        || ' mencionó a todos en '
                        || coalesce(v_thread_title, 'el chat')
                        || ' (' || (v_existing_count + 1) || ')',
                body  = left(new.content, 100),
                data  = data || jsonb_build_object(
                    'mentionCount', v_existing_count + 1,
                    'fromUserId',   new.sender_id::text,
                    'messageId',    new.id::text,
                    'important',    false
                ),
                read  = false
            where id = v_existing_id;
        else
            insert into public.notifications (user_id, type, title, body, data)
            values (
                v_recipient_id,
                'chat_mention_all',
                coalesce(v_sender_username, 'Alguien') || ' mencionó a todos en '
                    || coalesce(v_thread_title, 'el chat'),
                left(new.content, 100),
                jsonb_build_object(
                    'threadKey',    v_thread_key,
                    'fromUserId',   new.sender_id::text,
                    'messageId',    new.id::text,
                    'mentionCount', 1,
                    'important',    false
                )
            );
        end if;
    end loop;

    return new;
end;
$function$;

revoke all on function public.chat_notify_mention_all() from public, anon, authenticated;

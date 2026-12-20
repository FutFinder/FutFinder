-- =============================================================
-- 223. LOS NO LEÍDOS CUENTAN SÓLO LO NUEVO
--
-- POR QUÉ. `get_chat_unread_total` es la RPC más cara del cliente (43 ms de
-- promedio en producción el 2026-12-20, con apenas 69 mensajes en toda la
-- base) y la llama la barra de pestañas de cada persona conectada. Además la
-- usa `get_my_threads` (la bandeja, 171 ms). La versión anterior
-- (`get_chat_unread_counts`, migración 32 y siguientes) arma primero TODOS los
-- mensajes de TODAS las conversaciones de la persona —el historial entero— y
-- recién después descarta los ya leídos. Con 100–200 personas usando la app a
-- la vez y meses de historial, eso crece con el total de mensajes, no con lo
-- que falta por leer.
--
-- QUÉ CAMBIA. Se parte de las conversaciones de la persona (sus partidos,
-- sus clubes, los desafíos que administra, los DM que le llegaron) y, por
-- cada una, se cuentan sólo los mensajes POSTERIORES a su marca de lectura,
-- con los índices `(match_id|club_id|challenge_id, created_at desc)` que ya
-- existen. En los DM la comprobación de amistad / DM de desafío se hace una
-- vez por remitente y no una vez por mensaje (las dos funciones sólo
-- dependen del par de personas).
--
-- QUÉ NO CAMBIA. El resultado: mismas filas (thread_key, unread,
-- has_important) para cada persona. Se comprobó contra producción, persona
-- por persona, dentro de `begin … rollback` (ver el arnés al final del
-- archivo, comentado). Sigue siendo SECURITY INVOKER: la RLS de `messages`
-- sigue filtrando lo que cada quien puede ver (bloqueos incluidos).
-- Las reglas de quién ve qué hilo son las mismas de antes, incluida la de
-- desafíos (`rol = 'admin'`), aunque la bandeja use `chatClubs`: cambiar eso
-- sería cambiar comportamiento y no es el objetivo de esta migración.
--
-- ENSAYO CONTRA PRODUCCIÓN (2026-12-20, dentro de `begin … rollback`, cada
-- cuenta con su propio `auth.uid()` y rol `authenticated`):
--   · 35 cuentas, datos reales, con y sin marcas de lectura: 0 diferencias
--     entre la versión vieja y la nueva, en las dos funciones.
--   · Con ~28 mil mensajes simulados (la historia de hoy ×400):
--       no leídos: promedio 102 → 38 ms; peor cuenta 1.082 → 360 ms.
--       bandeja:   promedio 372 → 218 ms; peor cuenta 2.745 → 1.378 ms.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create or replace function public.get_chat_unread_counts()
returns table(thread_key text, unread integer, has_important boolean)
language plpgsql
stable
set search_path to 'public'
as $function$
declare v_me uuid := auth.uid();
begin
    if v_me is null then return; end if;
    return query
    -- Partidos donde estoy inscrito.
    select 'match:' || a.id_partido::text, x.n, x.imp
      from public.attendees a
      left join public.chat_reads r
             on r.user_id = v_me and r.thread_key = 'match:' || a.id_partido::text
      cross join lateral (
          select count(*)::int as n, bool_or(coalesce(m.is_important, false)) as imp
            from public.messages m
           where m.match_id = a.id_partido
             and m.sender_id <> v_me
             and (r.last_read_at is null or m.created_at > r.last_read_at)
      ) x
     where a.id_jugador = v_me
       and a.estado in ('inscrito', 'confirmado_gps')
       and x.n > 0

    union all

    -- Clubes de los que soy miembro.
    select 'club:' || cm.club_id::text, x.n, x.imp
      from public.club_members cm
      left join public.chat_reads r
             on r.user_id = v_me and r.thread_key = 'club:' || cm.club_id::text
      cross join lateral (
          select count(*)::int as n, bool_or(coalesce(m.is_important, false)) as imp
            from public.messages m
           where m.club_id = cm.club_id
             and m.sender_id <> v_me
             and (r.last_read_at is null or m.created_at > r.last_read_at)
      ) x
     where cm.user_id = v_me
       and x.n > 0

    union all

    -- DM que me llegaron, agrupados por remitente. La condición de amistad /
    -- DM de desafío depende sólo del par: se evalúa una vez por remitente.
    select 'dm:' || d.sender_id::text, d.n, d.imp
      from (
          select m.sender_id,
                 count(*)::int as n,
                 bool_or(coalesce(m.is_important, false)) as imp
            from public.messages m
            left join public.chat_reads r
                   on r.user_id = v_me and r.thread_key = 'dm:' || m.sender_id::text
           where m.receiver_id = v_me
             and m.match_id is null and m.club_id is null and m.challenge_id is null
             and m.sender_id <> v_me
             and (r.last_read_at is null or m.created_at > r.last_read_at)
           group by m.sender_id
      ) d
     where public.chat_are_friends(d.sender_id, v_me)
        or public.chat_valid_club_challenge_dm(d.sender_id, v_me)

    union all

    -- Desafíos de clubes que administro (una vez por desafío aunque
    -- administre los dos clubes).
    select 'challenge:' || ch.id::text, x.n, x.imp
      from (
          select distinct c.id
            from public.club_members cm
            join public.club_challenges c
              on c.club_retador_id = cm.club_id or c.club_retado_id = cm.club_id
           where cm.user_id = v_me and cm.rol = 'admin'
      ) ch
      left join public.chat_reads r
             on r.user_id = v_me and r.thread_key = 'challenge:' || ch.id::text
      cross join lateral (
          select count(*)::int as n, bool_or(coalesce(m.is_important, false)) as imp
            from public.messages m
           where m.challenge_id = ch.id
             and m.sender_id <> v_me
             and (r.last_read_at is null or m.created_at > r.last_read_at)
      ) x
     where x.n > 0;
end;
$function$;

-- Mismos permisos que la versión anterior: `create or replace` los conserva,
-- pero se dejan explícitos por si la función se recrea en una base nueva.
revoke all on function public.get_chat_unread_counts() from public, anon;
grant execute on function public.get_chat_unread_counts() to authenticated;

-- El total ya es barato: se apoya en la función de arriba. Sin cambios de
-- lógica; se recrea sólo para dejarlo junto a ella.
create or replace function public.get_chat_unread_total()
returns integer
language sql
stable
set search_path to 'public'
as $function$
    select coalesce(sum(u.unread), 0)::int
      from public.get_chat_unread_counts() u
      left join public.chat_mutes mu
             on mu.user_id = auth.uid() and mu.thread_key = u.thread_key
     where mu.thread_key is null or u.has_important;
$function$;

revoke all on function public.get_chat_unread_total() from public, anon;
grant execute on function public.get_chat_unread_total() to authenticated;

-- =============================================================
-- LA BANDEJA (`get_my_threads`, versión de la 131) BUSCA SÓLO EL ÚLTIMO
--
-- Para mostrar el último mensaje de cada conversación, la versión anterior
-- leía TODOS los mensajes de todos mis partidos, clubes y desafíos y se
-- quedaba con el más nuevo (`distinct on`), y buscaba mis DM con un `or`
-- sobre la tabla entera. Ahora, por cada conversación, se toma sólo el último
-- con el índice `(…, created_at desc)` (`limit 1`), y los DM se buscan por
-- los dos índices que ya existen (los que mandé y los que me llegaron).
-- Todo lo demás —qué conversaciones salen, qué trae cada una, el orden, los
-- ocultos y silenciados— queda igual, línea por línea.
-- =============================================================
create or replace function public.get_my_threads()
returns table(thread_key text, thread_type text, last_at timestamp with time zone, payload jsonb)
language plpgsql
stable
set search_path to 'public'
as $function$
declare
    v_me uuid := auth.uid();
begin
    if v_me is null then return; end if;

    return query
    with
    my_matches as (
        select a.id_partido as match_id, a.inscrito_at
          from public.attendees a
         where a.id_jugador = v_me
    ),
    my_clubs as (
        select cm.club_id, cm.joined_at, cm.rol
          from public.club_members cm
         where cm.user_id = v_me
    ),
    club_member_counts as (
        select club_id, count(*)::int as member_count
          from public.club_members
         where club_id in (select club_id from my_clubs)
         group by club_id
    ),
    my_challenges as (
        select c.id, c.estado, c.club_retador_id, c.club_retado_id,
               c.negociacion_vence_at, c.prorroga_vence_at, c.prorroga_abierta_at,
               mine.club_id as mi_club_id
          from public.club_challenges c
          join lateral (
              select m.club_id
                from public.club_members m
               where m.user_id = v_me
                 and public.tiene_permiso_de_club(m.club_id, v_me, 'chatClubs')
                 and m.club_id in (c.club_retador_id, c.club_retado_id)
               limit 1
          ) mine on true
         where exists (
             select 1 from public.messages mm where mm.challenge_id = c.id
         )
    ),
    last_match_msg as (
        select mm.match_id, l.id, l.content, l.created_at, l.sender_id,
               l.is_important, l.mention_all
          from (select distinct match_id from my_matches) mm
          cross join lateral (
              select m.id, m.content, m.created_at, m.sender_id,
                     coalesce(m.is_important, false) as is_important,
                     coalesce(m.mention_all, false) as mention_all
                from public.messages m
               where m.match_id = mm.match_id
               order by m.created_at desc
               limit 1
          ) l
    ),
    last_club_msg as (
        select mc.club_id, l.id, l.content, l.created_at, l.sender_id,
               l.is_important, l.mention_all
          from (select distinct club_id from my_clubs) mc
          cross join lateral (
              select m.id, m.content, m.created_at, m.sender_id,
                     coalesce(m.is_important, false) as is_important,
                     coalesce(m.mention_all, false) as mention_all
                from public.messages m
               where m.club_id = mc.club_id
               order by m.created_at desc
               limit 1
          ) l
    ),
    last_challenge_msg as (
        select mch.id as challenge_id, l.id, l.content, l.created_at, l.sender_id,
               l.is_important, l.mention_all
          from (select distinct id from my_challenges) mch
          cross join lateral (
              select m.id, m.content, m.created_at, m.sender_id,
                     coalesce(m.is_important, false) as is_important,
                     coalesce(m.mention_all, false) as mention_all
                from public.messages m
               where m.challenge_id = mch.id
               order by m.created_at desc
               limit 1
          ) l
    ),
    dm_peers as (
        select m.receiver_id as other_id
          from public.messages m
         where m.sender_id = v_me
           and m.match_id is null and m.club_id is null and m.challenge_id is null
        union
        select m.sender_id
          from public.messages m
         where m.receiver_id = v_me
           and m.match_id is null and m.club_id is null and m.challenge_id is null
    ),
    last_dm_msg as (
        select p.other_id, l.id, l.content, l.created_at, l.sender_id,
               l.is_important, l.mention_all
          from dm_peers p
          cross join lateral (
              select x.id, x.content, x.created_at, x.sender_id,
                     coalesce(x.is_important, false) as is_important,
                     coalesce(x.mention_all, false) as mention_all
                from (
                    (select m.* from public.messages m
                      where m.sender_id = v_me and m.receiver_id = p.other_id
                        and m.match_id is null and m.club_id is null and m.challenge_id is null
                      order by m.created_at desc limit 1)
                    union all
                    (select m.* from public.messages m
                      where m.sender_id = p.other_id and m.receiver_id = v_me
                        and m.match_id is null and m.club_id is null and m.challenge_id is null
                      order by m.created_at desc limit 1)
                ) x
               order by x.created_at desc
               limit 1
          ) l
    ),
    raw as (
        select
            'match:' || mm.match_id::text as thread_key,
            'match'::text as thread_type,
            coalesce(lmm.created_at, ma.hora, mm.inscrito_at) as last_at,
            jsonb_build_object(
                'match_id', mm.match_id,
                'titulo', ma.titulo,
                'cancha_nombre', ma.cancha_nombre,
                'comuna', ma.comuna,
                'hora', ma.hora,
                'estado', ma.estado,
                'id_organizador', ma.id_organizador,
                'foto_url', ma.foto_url,
                'inscrito_at', mm.inscrito_at,
                'last_message', case when lmm.id is null then null else jsonb_build_object(
                    'id', lmm.id,
                    'content', lmm.content,
                    'created_at', lmm.created_at,
                    'sender_id', lmm.sender_id,
                    'is_important', lmm.is_important,
                    'mention_all', lmm.mention_all,
                    'sender_username', sp.username
                ) end
            ) as payload
          from my_matches mm
          join public.matches ma on ma.id = mm.match_id
          left join last_match_msg lmm on lmm.match_id = mm.match_id
          left join public.profiles sp on sp.id = lmm.sender_id

        union all

        select
            'club:' || mc.club_id::text,
            'club'::text,
            coalesce(lcm.created_at, mc.joined_at),
            jsonb_build_object(
                'club_id', mc.club_id,
                'nombre', c.nombre,
                'foto_url', c.foto_url,
                'comuna', c.comuna,
                'member_count', coalesce(cmc.member_count, 1),
                'my_role', mc.rol,
                'last_message', case when lcm.id is null then null else jsonb_build_object(
                    'id', lcm.id,
                    'content', lcm.content,
                    'created_at', lcm.created_at,
                    'sender_id', lcm.sender_id,
                    'is_important', lcm.is_important,
                    'mention_all', lcm.mention_all,
                    'sender_username', sp2.username
                ) end
            )
          from my_clubs mc
          join public.clubs c on c.id = mc.club_id
          left join club_member_counts cmc on cmc.club_id = mc.club_id
          left join last_club_msg lcm on lcm.club_id = mc.club_id
          left join public.profiles sp2 on sp2.id = lcm.sender_id

        union all

        select
            'dm:' || ld.other_id::text,
            'dm'::text,
            ld.created_at,
            jsonb_build_object(
                'other_id', ld.other_id,
                'other_username', p.username,
                'other_foto_url', p.foto_url,
                'friend_status', (
                    select f.status
                      from public.friendships f
                     where (f.requester_id = v_me and f.addressee_id = ld.other_id)
                        or (f.requester_id = ld.other_id and f.addressee_id = v_me)
                     order by f.created_at desc
                     limit 1
                ),
                'last_message', jsonb_build_object(
                    'id', ld.id,
                    'content', ld.content,
                    'created_at', ld.created_at,
                    'sender_id', ld.sender_id,
                    'is_important', ld.is_important,
                    'mention_all', ld.mention_all
                )
            )
          from last_dm_msg ld
          join public.profiles p on p.id = ld.other_id

        union all

        select
            'challenge:' || mch.id::text,
            'challenge'::text,
            lchm.created_at,
            jsonb_build_object(
                'challenge_id', mch.id,
                'estado', mch.estado,
                'mi_club_id', mch.mi_club_id,
                'club_retador', jsonb_build_object(
                    'id', cr.id, 'nombre', cr.nombre, 'foto_url', cr.foto_url
                ),
                'club_retado', jsonb_build_object(
                    'id', cd.id, 'nombre', cd.nombre, 'foto_url', cd.foto_url
                ),
                'vence_at', coalesce(mch.prorroga_vence_at, mch.negociacion_vence_at),
                'prorroga_abierta', (mch.prorroga_abierta_at is not null),
                'abierto_alguna_vez', exists (
                    select 1 from public.chat_reads r
                     where r.user_id = v_me
                       and r.thread_key = 'challenge:' || mch.id::text
                ),
                'last_message', case when lchm.id is null then null else jsonb_build_object(
                    'id', lchm.id,
                    'content', lchm.content,
                    'created_at', lchm.created_at,
                    'sender_id', lchm.sender_id,
                    'is_important', lchm.is_important,
                    'mention_all', lchm.mention_all,
                    'sender_username', sp3.username
                ) end
            )
          from my_challenges mch
          join public.clubs cr on cr.id = mch.club_retador_id
          join public.clubs cd on cd.id = mch.club_retado_id
          left join last_challenge_msg lchm on lchm.challenge_id = mch.id
          left join public.profiles sp3 on sp3.id = lchm.sender_id
    )
    select
        r.thread_key,
        r.thread_type,
        r.last_at,
        r.payload
            || jsonb_build_object('unread', coalesce(u.unread, 0))
            || jsonb_build_object('has_important', coalesce(u.has_important, false))
            || jsonb_build_object('muted', (mu.thread_key is not null))
      from raw r
      left join public.get_chat_unread_counts() u on u.thread_key = r.thread_key
      left join public.chat_mutes mu on mu.user_id = v_me and mu.thread_key = r.thread_key
      left join public.chat_hides h  on h.user_id = v_me  and h.thread_key = r.thread_key
     where h.hidden_at is null or r.last_at > h.hidden_at
     order by r.last_at desc nulls last;
end;
$function$;

revoke all on function public.get_my_threads() from public, anon;
grant execute on function public.get_my_threads() to authenticated;

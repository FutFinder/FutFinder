-- =============================================================
-- 286. EL CHAT CUENTA LO QUE PASÓ, Y LAS AMISTADES SON UNA
--
--   · Dejar de ser amigos no borra la conversación: los dos la leen y nadie
--     escribe. Un bloqueo la sigue cerrando.
--   · Una sola amistad por pareja, la pida quien la pida.
--   · Los no leídos: los cuenta quien puede leer el chat del desafío, y al
--     entrar (o volver) a un partido o a un club se parte al día.
--   · Un chat vacío de un partido futuro se puede sacar de la bandeja.
--   · Reintentar un mensaje no lo envía dos veces.
--   · Los avisos leídos se guardan 90 días, y cualquiera, 180.
--
-- Pruebas: supabase/tests/286_el_chat_y_las_amistades_test.sql
-- =============================================================

alter policy messages_read on public.messages using (
  (receiver_id is not null and match_id is null and club_id is null
     and ((select auth.uid()) = sender_id or (select auth.uid()) = receiver_id)
     and not public.is_blocked_pair(sender_id, receiver_id))
  or (match_id is not null and exists (
        select 1 from public.attendees a
         where a.id_partido = messages.match_id and a.id_jugador = (select auth.uid())
           and a.estado in ('inscrito', 'confirmado_gps')))
  or (club_id is not null and exists (
        select 1 from public.club_members m
         where m.club_id = messages.club_id and m.user_id = (select auth.uid())))
  or (challenge_id is not null and public.chat_puede_ver_desafio(challenge_id, (select auth.uid())))
);

-- Lo que se puede leer se puede marcar leído: si no, el contador no baja nunca.
alter policy messages_update_read on public.messages
  using ((select auth.uid()) = receiver_id and not public.is_blocked_pair(sender_id, receiver_id));

-- ── Una amistad por pareja ───────────────────────────────────
-- Gana la aceptada; después el bloqueo, la pendiente y la más nueva.
delete from public.friendships f using (
  select id, row_number() over (
           partition by least(requester_id, addressee_id), greatest(requester_id, addressee_id)
           order by case status when 'accepted' then 0 when 'blocked' then 1 when 'pending' then 2 else 3 end,
                    created_at desc, id) as n
    from public.friendships) d
 where d.id = f.id and d.n > 1;
create unique index if not exists friendships_una_por_pareja
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create or replace function public.tg_amistad_cruzada()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare v_otra public.friendships;
begin
  -- Sólo por uno mismo; lo demás lo decide la política.
  if auth.uid() is null or new.requester_id is distinct from auth.uid() or new.status <> 'pending'
     or public.is_blocked_pair(new.requester_id, new.addressee_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(286, hashtext(least(new.requester_id, new.addressee_id)::text || greatest(new.requester_id, new.addressee_id)::text));
  select * into v_otra from public.friendships
   where requester_id = new.addressee_id and addressee_id = new.requester_id for update;
  if not found then return new; end if;
  -- La otra persona ya la había pedido: pedirla también es aceptar.
  if v_otra.status = 'pending' then
    update public.friendships set status = 'accepted', responded_at = now() where id = v_otra.id;
    return null;
  elsif v_otra.status = 'accepted' then
    return null;
  elsif v_otra.status = 'rejected' then
    delete from public.friendships where id = v_otra.id;
  end if;
  return new;
end;
$function$;
revoke all on function public.tg_amistad_cruzada() from public, anon, authenticated;
drop trigger if exists b_amistad_cruzada on public.friendships;
create trigger b_amistad_cruzada before insert on public.friendships
  for each row execute function public.tg_amistad_cruzada();

-- ── No leídos ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_chat_unread_counts()
 RETURNS TABLE(thread_key text, unread integer, has_important boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
     -- 286: lo que se puede leer, se cuenta.
     where not public.is_blocked_pair(d.sender_id, v_me)

    union all

    -- Desafíos que puedo leer: administro o tengo el permiso (una vez por desafío aunque
    -- administre los dos clubes).
    select 'challenge:' || ch.id::text, x.n, x.imp
      from (
          select distinct c.id
            from public.club_members cm
            join public.club_challenges c
              on c.club_retador_id = cm.club_id or c.club_retado_id = cm.club_id
           where cm.user_id = v_me
             and public.tiene_permiso_de_club(cm.club_id, v_me, 'chatClubs')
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

CREATE OR REPLACE FUNCTION public.mark_thread_as_read(p_other_user_id uuid DEFAULT NULL::uuid, p_match_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_count integer;
begin
    if v_me is null then return 0; end if;

    if p_match_id is not null then
        -- Para grupos no hay read_at por usuario; placeholder.
        return 0;
    end if;

    if p_other_user_id is null then return 0; end if;

    -- 286: la misma regla que leer.
    if public.is_blocked_pair(v_me, p_other_user_id) then
        return 0;
    end if;

    update public.messages
    set read_at = now()
    where receiver_id = v_me
      and sender_id = p_other_user_id
      and match_id is null
      and read_at is null;

    get diagnostics v_count = row_count;
    return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_destinatarios(m messages)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    -- DM: los dos lados mientras no haya bloqueo (la regla de lectura, 286).
    select u
      from unnest(array[m.sender_id, m.receiver_id]) as u
     where m.receiver_id is not null
       and m.match_id is null
       and m.club_id is null
       and not public.is_blocked_pair(m.sender_id, m.receiver_id)
    union
    -- Partido: inscritos y confirmados por GPS.
    select a.id_jugador
      from public.attendees a
     where m.match_id is not null
       and a.id_partido = m.match_id
       and a.estado in ('inscrito', 'confirmado_gps')
    union
    -- Club: sus miembros.
    select cm.user_id
      from public.club_members cm
     where m.club_id is not null
       and cm.club_id = m.club_id
    union
    -- Desafío: quien de los dos clubes tenga permiso de verlo.
    select cm.user_id
      from public.club_challenges c
      join public.club_members cm
        on cm.club_id in (c.club_retador_id, c.club_retado_id)
     where m.challenge_id is not null
       and c.id = m.challenge_id
       and public.chat_puede_ver_desafio(m.challenge_id, cm.user_id);
$function$;

CREATE OR REPLACE FUNCTION public.tg_chat_leido_al_entrar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.id_jugador is not null
     and new.estado in ('inscrito', 'confirmado_gps')
     and (tg_op = 'INSERT' or old.estado is distinct from new.estado)
     and (tg_op = 'INSERT' or old.estado not in ('inscrito', 'confirmado_gps')) then
    insert into public.chat_reads (user_id, thread_key, last_read_at)
    values (new.id_jugador, 'match:' || new.id_partido::text, now())
    -- 286: al volver también se parte al día.
    on conflict (user_id, thread_key) do update
      set last_read_at = greatest(chat_reads.last_read_at, excluded.last_read_at);
  end if;
  return new;
end $function$;

create or replace function public.tg_chat_de_club_leido_al_entrar()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  insert into public.chat_reads (user_id, thread_key, last_read_at)
  values (new.user_id, 'club:' || new.club_id::text, now())
  on conflict (user_id, thread_key) do update
    set last_read_at = greatest(chat_reads.last_read_at, excluded.last_read_at);
  return null;
end;
$function$;
revoke all on function public.tg_chat_de_club_leido_al_entrar() from public, anon, authenticated;
drop trigger if exists trg_chat_de_club_leido_al_entrar on public.club_members;
create trigger trg_chat_de_club_leido_al_entrar after insert on public.club_members
  for each row execute function public.tg_chat_de_club_leido_al_entrar();

CREATE OR REPLACE FUNCTION public.get_my_threads()
 RETURNS TABLE(thread_key text, thread_type text, last_at timestamp with time zone, payload jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
begin
    if v_me is null then return; end if;

    return query
    with
    my_matches as (
        select a.id_partido as match_id, a.inscrito_at
          from public.attendees a
         where a.id_jugador = v_me and a.estado in ('inscrito', 'confirmado_gps')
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
     -- 286: un partido sin mensajes se ordena por su hora, pero para saber si
     -- sigue oculto manda cuándo me inscribí.
     where h.hidden_at is null
        or case when r.thread_type = 'match'
                then coalesce((r.payload #>> '{last_message,created_at}')::timestamptz, (r.payload ->> 'inscrito_at')::timestamptz)
                else r.last_at end > h.hidden_at
     order by r.last_at desc nulls last;
end;
$function$;

-- ── Un intento de envío, un mensaje ─────────────────────────
alter table public.messages add column if not exists client_id uuid;
create unique index if not exists messages_un_envio on public.messages (sender_id, client_id) where client_id is not null;
comment on column public.messages.client_id is 'Lo genera la app por mensaje: reintentar no lo duplica (286).';

-- ── Lo viejo se va ───────────────────────────────────────────
create or replace function public.limpiar_avisos_antiguos(p_lote integer default 5000)
returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare v_n int; v_total int;
begin
  delete from public.push_tickets where id in (
    select id from public.push_tickets
     where receipt_status <> 'pending' and created_at < now() - interval '30 days' limit p_lote);
  get diagnostics v_total = row_count;
  delete from public.notifications where id in (
    select id from public.notifications
     where created_at < now() - interval '180 days' or (read and created_at < now() - interval '90 days') limit p_lote);
  get diagnostics v_n = row_count;
  return v_total + v_n;
end;
$function$;
revoke all on function public.limpiar_avisos_antiguos(integer) from public, anon, authenticated;
select cron.schedule('futfinder-limpiar-avisos', '20 7 * * *', 'select public.limpiar_avisos_antiguos();');

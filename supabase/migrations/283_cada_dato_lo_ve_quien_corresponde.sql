-- =============================================================
-- 283. CADA DATO LO VE QUIEN CORRESPONDE
--
--   · Un perfil oculto lo abre una relación de los dos lados, y sus fotos
--     siguen la misma regla. Las cuentas bloqueadas se listan con nombre y foto.
--   · La edad sale sólo de la fecha de nacimiento.
--   · Un reporte lleva lo que escribe quien reporta; lo que decide moderación
--     se guarda aparte. Se pueden reportar mensajes y trofeos.
--   · Una suspensión alcanza las fotos y textos de los recintos.
--   · Al borrar la cuenta también se van los datos de contacto de las
--     solicitudes de recinto.
--
-- Cada función parte de su cuerpo vigente (base al 2026-12-31, 280 a 282).
-- Pruebas: supabase/tests/283_cada_dato_lo_ve_quien_corresponde_test.sql
-- =============================================================

-- ── Perfiles ─────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.perfil_relacionado(p_otro uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when auth.uid() is null or p_otro is null then false
    else exists (
      -- Amistad aceptada o bloqueada, para los dos. Una solicitud pendiente
      -- (283) sólo para quien la recibe: tiene que ver de quién viene.
      select 1 from public.friendships f
       where (f.requester_id = auth.uid() and f.addressee_id = p_otro and f.status <> 'pending')
          or (f.requester_id = p_otro      and f.addressee_id = auth.uid())
    ) or exists (
      -- Algún club en común.
      select 1 from public.club_members a
        join public.club_members b on b.club_id = a.club_id
       where a.user_id = auth.uid() and b.user_id = p_otro
    ) or exists (
      -- Algún partido en común, por nómina o por organizar.
      select 1 from public.attendees x
        join public.attendees y on y.id_partido = x.id_partido
       where x.id_jugador = auth.uid() and y.id_jugador = p_otro
    ) or exists (
      select 1 from public.matches m
        join public.attendees a on a.id_partido = m.id
       where (m.id_organizador = auth.uid() and a.id_jugador = p_otro)
          or (m.id_organizador = p_otro      and a.id_jugador = auth.uid())
    ) or exists (
      -- Un desafío entre mi club y el suyo: el hilo de negociación junta
      -- a gente de dos clubes distintos que no comparten nada más.
      select 1
        from public.club_challenges d
        join public.club_members mio  on mio.user_id  = auth.uid()
        join public.club_members otro on otro.user_id = p_otro
       where (mio.club_id = d.club_retador_id and otro.club_id = d.club_retado_id)
          or (mio.club_id = d.club_retado_id  and otro.club_id = d.club_retador_id)
    ) or exists (
      -- La lista de espera de un partido que organizo o juego. Quien
      -- espera NO es `attendee`, así que las dos reglas de arriba no lo
      -- alcanzan, y `lista_de_espera()` hace INNER JOIN contra profiles:
      -- sin esto, el que se ocultó desaparecería de la cola y todos los
      -- de abajo subirían una posición.
      select 1
        from public.match_waitlist w
        join public.matches m on m.id = w.id_partido
       where w.id_jugador = p_otro
         and (m.id_organizador = auth.uid()
              or exists (select 1 from public.attendees a
                          where a.id_partido = m.id and a.id_jugador = auth.uid()))
    ) or exists (
      -- Co-administramos un recinto. `administradoresDelRecinto()` usa
      -- `profiles!inner`, y su propio comentario dice que se apoya en que
      -- `profiles` sea de lectura pública: sin esta regla, un
      -- administrador que se oculte desaparece de la lista y el dueño
      -- creería que lo sacó.
      select 1
        from public.complejo_admins mio
        join public.complejo_admins otro on otro.complejo_id = mio.complejo_id
       where mio.user_id = auth.uid() and otro.user_id = p_otro
    ) or exists (
      -- Y el dueño del recinto con sus administradores, en los dos
      -- sentidos: el dueño no siempre tiene fila en complejo_admins.
      select 1
        from public.complejos c
        join public.complejo_admins a on a.complejo_id = c.id
       where (c.created_by = auth.uid() and a.user_id = p_otro)
          or (c.created_by = p_otro      and a.user_id = auth.uid())
    )
  end;
$function$;

-- La lista de «Usuarios bloqueados»: nombre y foto, nada más.
create or replace function public.mis_bloqueados()
returns table (id uuid, blocked_id uuid, created_at timestamptz, username text, foto_url text)
language sql stable security definer set search_path to 'public'
as $function$
    select b.id, b.blocked_id, b.created_at, p.username, p.foto_url
      from public.blocked_users b
      join public.profiles p on p.id = b.blocked_id
     where b.blocker_id = auth.uid()
     order by b.created_at desc;
$function$;
revoke all on function public.mis_bloqueados() from public, anon;
grant execute on function public.mis_bloqueados() to authenticated;

drop trigger if exists trg_limite_de_uso_alta on public.blocked_users;
create trigger trg_limite_de_uso_alta before insert on public.blocked_users
  for each row execute function public.tg_limite_de_uso('blocked_users', '30', '3600');

-- Las fotos siguen a su perfil: `profiles` aplica su propia política.
drop policy if exists profile_photos_select on public.profile_photos;
create policy profile_photos_select on public.profile_photos for select to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.profiles p where p.id = profile_photos.user_id));

CREATE OR REPLACE FUNCTION public.perfil_edad_y_menores()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- 283: la edad se calcula de la fecha (`registrar_fecha_nacimiento`). Mandar
  -- la misma no molesta: hay apps instaladas que reenvían el perfil entero.
  if tg_op = 'UPDATE' and current_user = 'authenticated'
     and new.edad is distinct from old.edad then
    raise exception '%', case when old.edad is null
        then 'Tu edad se calcula con tu fecha de nacimiento. Actualiza la app para ingresarla.'
        else 'Tu edad ya quedó registrada. Si está mal, escríbenos a futfindercl@gmail.com.' end
      using errcode = '42501';
  end if;

  -- 186: la primera vez que se registra la edad, desde los 14.
  if current_user = 'authenticated' and new.edad is not null and new.edad < 14
     and tg_op = 'INSERT' then
    raise exception 'FutFinder se puede usar desde los 14 años.'
      using errcode = '23514';
  end if;

  if new.edad is not null and new.edad < 18 then
    if tg_op = 'UPDATE' and current_user = 'authenticated'
       and new.privacy_visible_in_search and not coalesce(old.privacy_visible_in_search, false)
       and new.edad is not distinct from old.edad then
      raise exception 'Las cuentas de menores de 18 años no aparecen en las búsquedas.'
        using errcode = '42501';
    end if;
    new.privacy_visible_in_search := false;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buscar_jugadores(p_texto text DEFAULT NULL::text, p_region text DEFAULT NULL::text, p_comuna text DEFAULT NULL::text, p_posicion text DEFAULT NULL::text, p_flanco text DEFAULT NULL::text, p_edad_min integer DEFAULT NULL::integer, p_edad_max integer DEFAULT NULL::integer, p_limite integer DEFAULT 30)
 RETURNS TABLE(id uuid, username text, foto_url text, comuna text, region text, edad integer, flanco text, posicion_preferida text[], trust_score integer, rating_count integer, rating_nivel_avg numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_yo     uuid := auth.uid();
  v_texto  text := nullif(btrim(coalesce(p_texto, '')), '');
  v_limite integer := least(greatest(coalesce(p_limite, 30), 1), 50);
begin
  perform public._exigir_limite('buscar_jugadores', 60, 300);
  -- La pantalla vive detrás del login; la consulta también, desde ahora.
  if v_yo is null then
    raise exception 'SIN_SESION' using errcode = '42501';
  end if;

  return query
  select p.id, p.username, p.foto_url, p.comuna, p.region, p.edad, p.flanco,
         p.posicion_preferida, p.trust_score, p.rating_count, p.rating_nivel_avg
    from public.profiles p
   where p.privacy_visible_in_search is true   -- ésta es la corrección
     and p.onboarding_completed is true        -- 283: terminó de crear su cuenta
     and p.id <> v_yo
     and (v_texto  is null or p.username ilike '%' || v_texto || '%')
     and (p_region is null or p.region = p_region)
     and (p_comuna is null or p.comuna = p_comuna)
     and (p_posicion is null or p.posicion_preferida @> array[p_posicion])
     and (
       p_flanco is null
       or (p_flanco = 'ambos' and p.flanco = 'ambos')
       or (p_flanco in ('derecho', 'izquierdo') and p.flanco in (p_flanco, 'ambos'))
     )
     and (p_edad_min is null or p.edad >= p_edad_min)
     and (p_edad_max is null or p.edad <= p_edad_max)
   -- Sin texto, el listado inicial es una sugerencia por reputación; con
   -- texto manda el parecido del nombre y el orden lo fija `username`
   -- para que la misma búsqueda devuelva siempre lo mismo.
   order by
     case when v_texto is null then p.trust_score end desc nulls last,
     case when v_texto is null then null else p.username end asc,
     p.id
   limit v_limite;
end;
$function$;

-- Un alta cuyo correo nadie confirmó en 7 días se borra y libera su @usuario.
create or replace function public.limpiar_altas_sin_confirmar()
returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_id uuid;
    v_n  integer := 0;
begin
    for v_id in
        select u.id from auth.users u
         where u.email_confirmed_at is null and u.phone_confirmed_at is null
           and u.last_sign_in_at is null
           and u.created_at < now() - interval '7 days'
         order by u.created_at limit 200
    loop
        begin
            delete from auth.users where id = v_id;
            v_n := v_n + 1;
        exception when others then
            raise warning 'limpiar_altas_sin_confirmar: %', sqlstate;
        end;
    end loop;
    return v_n;
end;
$function$;
revoke all on function public.limpiar_altas_sin_confirmar() from public, anon, authenticated;
select cron.schedule('futfinder-altas-sin-confirmar', '40 4 * * *', 'select public.limpiar_altas_sin_confirmar();');

-- ── Llegada por GPS: un dato de cada quien ───────────────────

create table if not exists public.asistencia_gps (
  attendee_id      uuid primary key references public.attendees(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  confirmado_at    timestamptz,
  distancia_metros numeric
);
create index if not exists asistencia_gps_user_id_idx on public.asistencia_gps (user_id);
alter table public.asistencia_gps enable row level security;
revoke all on public.asistencia_gps from public, anon, authenticated;
grant select on public.asistencia_gps to authenticated;
drop policy if exists asistencia_gps_propia on public.asistencia_gps;
create policy asistencia_gps_propia on public.asistencia_gps for select to authenticated
  using (user_id = (select auth.uid()));
comment on table public.asistencia_gps is
  'Hora y distancia con que cada persona confirmó su llegada (283). En attendees esas dos columnas quedan siempre vacías: la nómina la lee mucha gente.';

insert into public.asistencia_gps (attendee_id, user_id, confirmado_at, distancia_metros)
select id, id_jugador, confirmado_at, distancia_metros from public.attendees
 where confirmado_at is not null or distancia_metros is not null
on conflict (attendee_id) do nothing;
update public.attendees set confirmado_at = null, distancia_metros = null
 where confirmado_at is not null or distancia_metros is not null;

create or replace function public.tg_llegada_privada()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
    if new.confirmado_at is null and new.distancia_metros is null then
        return null;
    end if;
    insert into public.asistencia_gps as g (attendee_id, user_id, confirmado_at, distancia_metros)
    values (new.id, new.id_jugador, new.confirmado_at, new.distancia_metros)
    on conflict (attendee_id) do update
       set confirmado_at = coalesce(g.confirmado_at, excluded.confirmado_at),
           distancia_metros = coalesce(excluded.distancia_metros, g.distancia_metros);
    update public.attendees set confirmado_at = null, distancia_metros = null where id = new.id;
    return null;
end;
$function$;
revoke all on function public.tg_llegada_privada() from public, anon, authenticated;
drop trigger if exists zz_llegada_privada on public.attendees;
create trigger zz_llegada_privada after insert or update of confirmado_at, distancia_metros on public.attendees
  for each row when (new.confirmado_at is not null or new.distancia_metros is not null)
  execute function public.tg_llegada_privada();

-- ── Invitaciones y bloqueo ───────────────────────────────────

drop policy if exists club_join_requests_insert on public.club_join_requests;
create policy club_join_requests_insert on public.club_join_requests for insert
  with check (
    (tipo = 'solicitud' and (select auth.uid()) = user_id)
    or (tipo = 'invitacion' and (select auth.uid()) <> user_id
        and public.tiene_permiso_de_club(club_id, (select auth.uid()), 'invite')
        and not public.is_blocked_pair((select auth.uid()), user_id)));

CREATE OR REPLACE FUNCTION public.bloquear_usuario(p_blocked_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
begin
    if v_me is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    if p_blocked_id is null or p_blocked_id = v_me then
        raise exception 'Usuario inválido' using errcode = '22023';
    end if;

    insert into public.blocked_users (blocker_id, blocked_id)
    values (v_me, p_blocked_id)
    on conflict (blocker_id, blocked_id) do nothing;

    -- Efecto: si ya había una amistad (en cualquier estado, en cualquier
    -- dirección), pasa a 'blocked'. Esto es lo único que necesita la RLS de
    -- chat (`friendships_accepted`, migración 36) para cortar el DM: solo
    -- deja pasar 'accepted', así que cualquier otro valor ya lo bloquea.
    update public.friendships
       set status = 'blocked', responded_at = now()
     where status <> 'blocked'
       and (
             (requester_id = v_me and addressee_id = p_blocked_id)
          or (requester_id = p_blocked_id and addressee_id = v_me)
       );

    -- 283: y las invitaciones a clubes que uno le mandó al otro y siguen sin
    -- responder. Quién invitó lo guarda el aviso.
    delete from public.club_join_requests r
     using public.notifications n
     where r.tipo = 'invitacion' and r.status = 'pending'
       and n.type = 'club_invite' and n.user_id = r.user_id
       and n.data ->> 'requestId' = r.id::text
       and ((n.user_id = v_me and n.data ->> 'fromUserId' = p_blocked_id::text)
         or (n.user_id = p_blocked_id and n.data ->> 'fromUserId' = v_me::text));
end;
$function$;

-- ── Reportes ─────────────────────────────────────────────────

-- Lo que decide moderación vive aparte: quien reportó lee su propia fila.
create table if not exists public.moderacion_decisiones (
  reporte_id   uuid primary key references public.user_reports(id) on delete cascade,
  decision     text not null check (decision in ('descartar', 'advertir', 'quitar_contenido', 'suspender')),
  moderado_por uuid references auth.users(id) on delete set null,
  nota         text check (nota is null or length(nota) <= 600),
  created_at   timestamptz not null default now()
);
create index if not exists moderacion_decisiones_moderado_por_idx on public.moderacion_decisiones (moderado_por);
alter table public.moderacion_decisiones enable row level security;
revoke all on public.moderacion_decisiones from public, anon, authenticated;
comment on table public.moderacion_decisiones is
  'Qué se decidió sobre cada reporte, quién y con qué nota interna (283). Ningún cliente la lee.';

insert into public.moderacion_decisiones (reporte_id, decision, moderado_por, nota, created_at)
select id, decision, moderado_por, nota_moderacion, coalesce(reviewed_at, now())
  from public.user_reports where decision is not null
on conflict (reporte_id) do nothing;
alter table public.user_reports
  drop column if exists decision,
  drop column if exists moderado_por,
  drop column if exists nota_moderacion,
  add column if not exists evidencia text;
alter table public.user_reports drop constraint if exists user_reports_evidencia_largo;
alter table public.user_reports add constraint user_reports_evidencia_largo
  check (evidencia is null or length(evidencia) <= 1000);
comment on column public.user_reports.evidencia is
  'Copia del mensaje reportado (283): sigue estando aunque el mensaje se borre.';

-- Un reporte no se va con la cuenta de quien lo hizo.
alter table public.user_reports alter column reporter_id drop not null;
alter table public.user_reports drop constraint if exists user_reports_reporter_id_fkey;
alter table public.user_reports add constraint user_reports_reporter_id_fkey
  foreign key (reporter_id) references public.profiles(id) on delete set null;

revoke all on public.user_reports from anon;
revoke insert, update, delete on public.user_reports from authenticated;
grant insert (reporter_id, reported_id, motivo, descripcion, elemento) on public.user_reports to authenticated;
drop policy if exists user_reports_insert on public.user_reports;
create policy user_reports_insert on public.user_reports for insert to authenticated
  with check (
    (select auth.uid()) = reporter_id
    and (elemento is null
         or exists (select 1 from public.profile_photos f
                     where f.user_id = user_reports.reported_id and 'foto:' || f.id::text = user_reports.elemento)));

revoke all on public.support_tickets from anon;
revoke insert, update, delete on public.support_tickets from authenticated;
grant insert (user_id, category, title, description, screenshot_url, app_version, platform)
  on public.support_tickets to authenticated;

create or replace function public._primer_admin_del_club(p_club_id uuid)
returns uuid language sql stable security definer set search_path to 'public'
as $function$
    select m.user_id from public.club_members m
     where m.club_id = p_club_id and m.rol = 'admin'
     order by m.joined_at, m.id limit 1;
$function$;

-- De quién es lo reportado. NULL: no existe, o nadie responde por eso.
create or replace function public._responsable_de_contenido(p_tipo text, p_id uuid)
returns uuid language sql stable security definer set search_path to 'public'
as $function$
    select case p_tipo
        when 'club' then public._primer_admin_del_club(p_id)
        when 'foto_club' then (select coalesce(f.uploaded_by, public._primer_admin_del_club(f.club_id))
                                 from public.club_photos f where f.id = p_id)
        when 'trofeo' then (select coalesce(t.created_by, public._primer_admin_del_club(t.club_id))
                              from public.club_trofeos t where t.id = p_id)
        when 'partido' then (select coalesce(m.id_organizador, public._primer_admin_del_club(m.club_local_id))
                               from public.matches m where m.id = p_id)
        when 'mensaje' then (select m.sender_id from public.messages m where m.id = p_id)
        when 'foto' then (select f.user_id from public.profile_photos f where f.id = p_id)
    end;
$function$;
revoke all on function public._responsable_de_contenido(text, uuid) from public, anon, authenticated;
revoke all on function public._primer_admin_del_club(uuid) from public, anon, authenticated;

-- ¿El mensaje está en una conversación mía? Los mismos lugares que
-- `messages_read`; uno directo se puede reportar aunque ya haya un bloqueo.
create or replace function public._mensaje_de_mi_chat(p_id uuid)
returns boolean language sql stable security definer set search_path to 'public'
as $function$
    select exists (
        select 1 from public.messages m
         where m.id = p_id
           and (auth.uid() = m.receiver_id
             or (m.match_id is not null and exists (
                   select 1 from public.attendees a
                    where a.id_partido = m.match_id and a.id_jugador = auth.uid()
                      and a.estado in ('inscrito', 'confirmado_gps')))
             or (m.club_id is not null and exists (
                   select 1 from public.club_members c
                    where c.club_id = m.club_id and c.user_id = auth.uid()))
             or (m.challenge_id is not null and public.chat_puede_ver_desafio(m.challenge_id, auth.uid()))));
$function$;
revoke all on function public._mensaje_de_mi_chat(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reportar_contenido(p_tipo text, p_id uuid, p_motivo text, p_descripcion text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_responsable uuid;
begin
  if v_uid is null then
    raise exception 'Inicia sesión para reportar.' using errcode = '42501';
  end if;

  if p_tipo is null or p_tipo not in ('club', 'foto_club', 'partido', 'trofeo', 'mensaje') then
    return json_build_object('ok', false, 'reason', 'No se puede reportar eso.');
  end if;
  if p_tipo <> 'mensaje' or public._mensaje_de_mi_chat(p_id) then
    v_responsable := public._responsable_de_contenido(p_tipo, p_id);
  end if;

  if v_responsable is null then
    return json_build_object('ok', false, 'reason', 'No encontramos ese contenido. Puede que ya no exista.');
  end if;
  if v_responsable = v_uid then
    return json_build_object('ok', false, 'reason', 'No puedes reportar tu propio contenido.');
  end if;

  begin
    insert into public.user_reports (reporter_id, reported_id, motivo, descripcion, elemento, evidencia)
    values (v_uid, v_responsable, p_motivo,
            nullif(trim(coalesce(p_descripcion, '')), ''),
            p_tipo || ':' || p_id::text,
            case when p_tipo = 'mensaje' then (select m.content from public.messages m where m.id = p_id) end);
  exception
    when unique_violation then
      return json_build_object('ok', false, 'reason',
        'Ya reportaste esto y sigue en revisión.');
    when check_violation then
      return json_build_object('ok', false, 'reason',
        'Revisa el motivo y que la descripción no pase de 600 caracteres.');
  end;

  return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.moderacion_resolver_reporte(p_reporte_id uuid, p_decision text, p_dias integer DEFAULT NULL::integer, p_nota text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rep public.user_reports;
  v_tipo text;
  v_id uuid;
  v_hasta timestamptz;
  v_titulo text;
  v_cuerpo text;
  v_cerrados integer;
  v_dueno uuid;
  v_ids uuid[];
begin
  if not public.es_moderador() then
    raise exception 'NO_MODERA' using errcode = '42501';
  end if;
  if p_decision not in ('descartar', 'advertir', 'quitar_contenido', 'suspender') then
    return json_build_object('ok', false, 'reason', 'Decisión no válida.');
  end if;
  if p_decision = 'suspender' and (p_dias is null or p_dias < 1 or p_dias > 365) then
    return json_build_object('ok', false, 'reason', 'La suspensión va de 1 a 365 días.');
  end if;

  select * into v_rep from public.user_reports where id = p_reporte_id for update;
  if v_rep.id is null then
    return json_build_object('ok', false, 'reason', 'Ese reporte no existe.');
  end if;
  if v_rep.reviewed_at is not null then
    return json_build_object('ok', false, 'reason', 'Ese reporte ya se resolvió.');
  end if;

  if v_rep.reported_id = auth.uid() and exists (
       select 1 from public.moderadores m where m.user_id <> auth.uid()) then
    return json_build_object('ok', false, 'reason', 'Este reporte es sobre tu cuenta: lo tiene que ver otra persona del equipo.');
  end if;

  if v_rep.elemento is not null and position(':' in v_rep.elemento) > 0 then
    v_tipo := split_part(v_rep.elemento, ':', 1);
    begin
      v_id := split_part(v_rep.elemento, ':', 2)::uuid;
    exception when others then
      v_id := null;
    end;
  end if;

  -- 283: el aviso va a quien responde hoy por el contenido que se quita.
  v_dueno := v_rep.reported_id;
  if p_decision = 'quitar_contenido' then
    if v_tipo in ('club', 'foto_club', 'partido', 'trofeo', 'mensaje') then
      v_dueno := public._responsable_de_contenido(v_tipo, v_id);
      if v_dueno is null then
        return json_build_object('ok', false, 'reason', 'Ese contenido ya no existe. Puedes descartar el reporte o tomar otra medida.');
      end if;
      if v_dueno <> v_rep.reported_id and v_tipo in ('foto_club', 'partido', 'trofeo', 'mensaje') then
        return json_build_object('ok', false, 'reason', 'Ese contenido no es de la persona reportada. Descarta este reporte.');
      end if;
    end if;
    if v_tipo = 'foto_club' then
      delete from public.club_photos where id = v_id;
    elsif v_tipo = 'foto' then
      delete from public.profile_photos where id = v_id and user_id = v_rep.reported_id;
    elsif v_tipo = 'club' then
      update public.clubs set foto_url = null, banner_url = null, descripcion = null where id = v_id;
    elsif v_tipo = 'trofeo' then
      delete from public.club_trofeos where id = v_id;
    elsif v_tipo = 'mensaje' then
      delete from public.messages where id = v_id;
    elsif v_tipo = 'partido' then
      update public.matches set descripcion = null, foto_url = null where id = v_id;
    else
      -- Se reportó a la persona: lo que muestra su perfil.
      update public.profiles set foto_url = null, banner_url = null, bio = null
       where id = v_rep.reported_id;
    end if;
    v_titulo := 'Quitamos contenido tuyo';
    v_cuerpo := 'Revisamos un reporte y quitamos contenido que publicaste porque no cumple las reglas de convivencia de FutFinder.';
  elsif p_decision = 'suspender' then
    v_hasta := now() + make_interval(days => p_dias);
    insert into public.moderacion_suspensiones (user_id, hasta, reporte_id, creada_por)
    values (v_rep.reported_id, v_hasta, v_rep.id, auth.uid())
    on conflict (user_id) do update
      set hasta = greatest(public.moderacion_suspensiones.hasta, excluded.hasta),
          reporte_id = excluded.reporte_id, creada_por = excluded.creada_por, created_at = now()
    returning hasta into v_hasta;
    v_titulo := 'Tu cuenta quedó suspendida';
    v_cuerpo := format('Revisamos un reporte y suspendimos tu cuenta hasta el %s. Hasta entonces no puedes publicar partidos, escribir mensajes ni subir fotos.',
                       to_char(v_hasta at time zone 'America/Santiago', 'DD/MM/YYYY'));
  elsif p_decision = 'advertir' then
    v_titulo := 'Un aviso de moderación';
    v_cuerpo := 'Recibimos un reporte sobre tu cuenta. Esta vez no tomamos medidas, pero recuerda las reglas de convivencia de FutFinder.';
  end if;

  -- Este reporte y los otros pendientes sobre lo mismo.
  with cerrados as (
    update public.user_reports
       set estado = case when p_decision = 'descartar' then 'descartado' else 'revisado' end,
           reviewed_at = now()
     where reviewed_at is null
       and reported_id = v_rep.reported_id
       and elemento is not distinct from v_rep.elemento
    returning id)
  select array_agg(id) into v_ids from cerrados;
  v_cerrados := coalesce(cardinality(v_ids), 0);
  insert into public.moderacion_decisiones (reporte_id, decision, moderado_por, nota)
  select x, p_decision, auth.uid(), nullif(left(trim(coalesce(p_nota, '')), 600), '')
    from unnest(v_ids) x
  on conflict (reporte_id) do nothing;

  if p_decision <> 'descartar' then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_dueno, 'moderacion', v_titulo, v_cuerpo,
            jsonb_build_object('decision', p_decision, 'hasta', v_hasta));
  end if;

  return json_build_object('ok', true, 'decision', p_decision, 'reportes_cerrados', v_cerrados,
                           'suspendida_hasta', v_hasta);
end;
$function$;

CREATE OR REPLACE FUNCTION public.moderacion_cola()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.es_moderador() then
    raise exception 'NO_MODERA' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'revisiones_de_sancion', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'club_id', r.club_id, 'club', c.nombre,
               'challenge_id', r.challenge_id, 'tipo', r.tipo,
               'motivo', r.motivo, 'contexto', r.contexto,
               'created_at', r.created_at) order by r.created_at)
        from public.club_sanction_reviews r
        left join public.clubs c on c.id = r.club_id
       where r.estado = 'pendiente'), '[]'::jsonb),

    'resultados_en_disputa', coalesce((
      select jsonb_agg(jsonb_build_object(
               'challenge_id', d.id,
               'club_retador', cr.nombre, 'club_retado', cd.nombre,
               'match_id', d.match_id) order by d.created_at)
        from public.club_challenges d
        left join public.clubs cr on cr.id = d.club_retador_id
        left join public.clubs cd on cd.id = d.club_retado_id
       where d.estado = 'resultado_en_disputa'), '[]'::jsonb),

    -- Se resuelven con moderacion_resolver_reporte (migración 194).
    -- `elemento_nombre` y `elemento_hora`, migración 196.
    'reportes_sin_mirar', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', u.id, 'motivo', u.motivo, 'elemento', u.elemento,
               'elemento_nombre', case e.tipo
                   when 'club' then (select c.nombre from public.clubs c where c.id = e.id)
                   when 'foto_club' then (select c.nombre from public.club_photos f
                                            join public.clubs c on c.id = f.club_id
                                           where f.id = e.id)
                   when 'partido' then (select m.titulo from public.matches m where m.id = e.id)
                   when 'trofeo' then (select t.titulo from public.club_trofeos t where t.id = e.id)
                 end,
               'elemento_hora', case when e.tipo = 'partido'
                   then (select m.hora from public.matches m where m.id = e.id) end,
               'created_at', u.created_at,
               'descripcion', u.descripcion,
               'evidencia', u.evidencia,
               'reportado_id', u.reported_id,
               'reportado', (select p.username from public.profiles p where p.id = u.reported_id),
               'reportes_previos', (select count(*) from public.user_reports o
                                       where o.reported_id = u.reported_id and o.id <> u.id),
               'suspendida_hasta', (select s.hasta from public.moderacion_suspensiones s
                                       where s.user_id = u.reported_id and s.hasta > now())) order by u.created_at)
        from public.user_reports u
        cross join lateral (
          select split_part(u.elemento, ':', 1) as tipo,
                 case when split_part(u.elemento, ':', 2)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      then split_part(u.elemento, ':', 2)::uuid end as id
        ) e
       where u.reviewed_at is null), '[]'::jsonb),

    -- Los recintos que pidieron revisión y todavía no están aprobados.
    -- Van con las canchas ACTIVAS CON HORARIO, que es lo que la 82 exige
    -- para poder pedir la revisión y lo primero que el equipo mira.
    'recintos_esperando', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'nombre', k.nombre,
               'comuna', k.comuna, 'region', k.region,
               'direccion', k.direccion,
               'canchas', (
                 select count(*) from public.canchas_reservables cr
                  where cr.complejo_id = k.id and cr.activa
                    and exists (select 1 from public.cancha_horario_reglas hr
                                 where hr.cancha_id = cr.id)),
               'pedida_at', k.revision_pedida_at) order by k.revision_pedida_at)
        from public.complejos k
       where k.revision_pedida_at is not null
         and not k.aprobado_futfinder), '[]'::jsonb),

    -- Quien quiere sumar su recinto (migración 275). Trae el contacto porque
    -- atenderla es una llamada; una descartada o autorizada ya no aparece.
    'solicitudes_recinto', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'nombre', s.nombre_recinto,
               'direccion', s.direccion, 'comuna', s.comuna,
               'dueno', s.nombre_dueno, 'telefono', s.telefono, 'correo', s.correo,
               'mensaje', s.mensaje, 'n_canchas', s.n_canchas,
               'servicios', to_jsonb(s.servicios),
               'fotos', cardinality(s.fotos),
               'estado', s.estado,
               'tiene_cuenta', s.solicitante_id is not null,
               'created_at', s.created_at) order by s.created_at)
        from public.solicitudes_recinto s
       where s.estado in ('nueva', 'contactada')), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.resolver_revision_sancion(p_review_id uuid, p_decision text, p_nota text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_rev      public.club_sanction_reviews;
    v_row      public.club_challenges;
    v_dec      text;
    v_nota     text;
    v_nombre   text;
    v_estado   text;
    v_admin    record;
    v_retirada boolean := false;
begin
    v_dec := lower(btrim(coalesce(p_decision, '')));
    if v_dec not in ('retirar', 'mantener') then
        return json_build_object('ok', false,
            'reason', 'La decisión tiene que ser «retirar» o «mantener»');
    end if;

    v_nota := nullif(btrim(coalesce(p_nota, '')), '');
    if length(coalesce(v_nota, '')) > 1000 then
        return json_build_object('ok', false, 'reason', 'La nota no puede pasar de 1000 caracteres');
    end if;

    select * into v_rev from public.club_sanction_reviews where id = p_review_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'Esa revisión no existe');
    end if;
    if v_rev.estado = 'resuelta' then
        return json_build_object('ok', true, 'already', true,
            'reviewId', v_rev.id, 'decision', v_rev.decision);
    end if;

    -- 283: quien es parte no decide, si hay otra persona del equipo que pueda.
    if exists (select 1 from public.club_members m
                join public.club_challenges c on m.club_id in (c.club_retador_id, c.club_retado_id)
               where c.id = v_rev.challenge_id and m.user_id = auth.uid())
       and exists (select 1 from public.moderadores o
                    where o.user_id <> auth.uid()
                      and not exists (
                        select 1 from public.club_members m
                          join public.club_challenges c on m.club_id in (c.club_retador_id, c.club_retado_id)
                         where c.id = v_rev.challenge_id and m.user_id = o.user_id)) then
        return json_build_object('ok', false,
            'reason', 'Esta revisión es de un desafío de tu club: la tiene que resolver otra persona del equipo');
    end if;

    if v_dec = 'retirar' and v_rev.sancion_id is null then
        return json_build_object('ok', false,
            'reason', 'Esta revisión es de una cancelación y no tiene ninguna sanción que retirar');
    end if;

    select * into v_row from public.club_challenges where id = v_rev.challenge_id for update;

    if v_dec = 'retirar' then
        update public.club_sanctions
           set estado = 'retirada'
         where id = v_rev.sancion_id
           and estado in ('vigente', 'provisional');
        v_retirada := true;
    else
        -- Mantener confirma la provisional. Una que ya era 'vigente' o
        -- que se cumplió no se toca.
        update public.club_sanctions
           set estado = 'vigente'
         where id = v_rev.sancion_id
           and estado = 'provisional';
    end if;

    -- ── el desafío se descongela ────────────────────────────────
    -- En las DOS decisiones, porque lo que congela es la revisión en
    -- curso y no la sanción: mantenerla deja al club sin poder abrir
    -- desafíos NUEVOS durante 14 días, que es el castigo, pero no tiene
    -- por qué dejar este encuentro atrapado para siempre.
    --
    -- Y sólo cuando no queda ninguna otra pendiente: si los dos clubes
    -- se acusaron y pidieron revisión, el encuentro sigue congelado
    -- hasta que se resuelvan las dos. `v_rev` ya está marcada como
    -- resuelta más abajo, así que acá se excluye a mano.
    if not exists (
        select 1 from public.club_sanction_reviews r
         where r.challenge_id = v_rev.challenge_id
           and r.estado = 'pendiente'
           and r.id <> v_rev.id
    ) then
        -- Vuelve EXACTAMENTE a donde estaba. Si no hay estado guardado no
        -- se inventa ninguno: se deja como está y la respuesta lo dice
        -- con `estadoRestaurado` en null.
        --
        -- El `exception` no es decorativo: `club_challenges_unique_activo`
        -- es único sobre el par de clubes para los estados activos, así
        -- que devolver este desafío a `publicado` chocaría si esos dos
        -- clubes hubieran abierto otro encuentro entretanto. Hoy no puede
        -- pasar —un club sancionado no crea ni acepta desafíos—, pero si
        -- pasara, lo que NO puede es tumbar la resolución de la revisión,
        -- que es lo que de verdad se pidió.
        begin
            update public.club_challenges
               set estado                = estado_previo_sancion,
                   estado_previo_sancion = null
             where id = v_rev.challenge_id
               and estado = 'bloqueado_sancion'
               and estado_previo_sancion is not null
            returning estado into v_estado;
        exception when unique_violation then
            v_estado := null;
        end;
    end if;

    update public.club_sanction_reviews
       set estado       = 'resuelta',
           decision     = case when v_dec = 'retirar' then 'retirada' else 'mantenida' end,
           nota         = v_nota,
           resuelta_por = auth.uid(),
           resuelta_at  = now()
     where id = v_rev.id
       and estado = 'pendiente'
    returning * into v_rev;
    if not found then
        return json_build_object('ok', true, 'already', true, 'reviewId', p_review_id);
    end if;

    select nombre into v_nombre from public.clubs where id = v_rev.club_id;

    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_rev.challenge_id, 'revision_resuelta', auth.uid(), v_rev.club_id,
        jsonb_build_object(
            'review_id',         v_rev.id,
            'club_id',           v_rev.club_id,
            'club_nombre',       coalesce(v_nombre, 'Un club'),
            'tipo',              v_rev.tipo,
            'sancion_id',        v_rev.sancion_id,
            'decision',          v_rev.decision,
            'nota',              v_nota,
            'estado_restaurado', v_estado));

    -- Sólo al club que la pidió: es la respuesta a su reclamo.
    for v_admin in
        select cm.user_id from public.club_members cm
         where cm.club_id = v_rev.club_id and cm.rol = 'admin'
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_admin.user_id,
            'club_revision_resuelta',
            case when v_retirada then 'Se retiró la sanción de tu club'
                 else 'La revisión mantuvo la medida' end,
            case when v_retirada
                 then 'Revisamos lo que nos contaste y la sanción quedó sin efecto. Tu club vuelve a poder crear y aceptar desafíos.'
                 when v_rev.sancion_id is null then 'Revisamos lo que nos contaste. La cancelación queda como está.'
                 else 'Revisamos lo que nos contaste y la medida se mantiene.' end
            || coalesce(' ' || v_nota, ''),
            jsonb_build_object(
                'reviewId',    v_rev.id,
                'sancionId',   v_rev.sancion_id,
                'clubId',      v_rev.club_id,
                'challengeId', v_rev.challenge_id,
                'decision',    v_rev.decision,
                'threadKey',   'challenge:' || v_rev.challenge_id::text));
    end loop;

    return json_build_object(
        'ok',               true,
        'reviewId',         v_rev.id,
        'decision',         v_rev.decision,
        'sancionId',        v_rev.sancion_id,
        'clubId',           v_rev.club_id,
        'estadoRestaurado', v_estado);
end;
$function$;

-- ── Suspensión: también las fotos y los recintos ─────────────

drop policy if exists avatars_suspendida_no_sube on storage.objects;
create policy avatars_suspendida_no_sube on storage.objects as restrictive for insert to authenticated
  with check (bucket_id not in ('avatars', 'complejo-fotos') or not public.estoy_suspendido_por_moderacion());
drop policy if exists avatars_suspendida_no_pisa on storage.objects;
create policy avatars_suspendida_no_pisa on storage.objects as restrictive for update to authenticated
  using (bucket_id not in ('avatars', 'complejo-fotos') or not public.estoy_suspendido_por_moderacion());

drop trigger if exists a_bloqueo_por_moderacion on public.complejo_fotos;
create trigger a_bloqueo_por_moderacion before insert on public.complejo_fotos
  for each row execute function public.tg_bloqueo_por_moderacion();
drop trigger if exists a_bloqueo_por_moderacion on public.complejos;
create trigger a_bloqueo_por_moderacion before update of nombre, descripcion, foto_url on public.complejos
  for each row when (new.nombre is distinct from old.nombre or new.descripcion is distinct from old.descripcion
                     or new.foto_url is distinct from old.foto_url)
  execute function public.tg_bloqueo_por_moderacion();
drop trigger if exists a_bloqueo_por_moderacion on public.canchas_reservables;
create trigger a_bloqueo_por_moderacion before update of nombre, foto_url on public.canchas_reservables
  for each row when (new.nombre is distinct from old.nombre or new.foto_url is distinct from old.foto_url)
  execute function public.tg_bloqueo_por_moderacion();

-- ── Borrar la cuenta: los datos de contacto ──────────────────

-- Las de cuentas que ya no existen (sin cuenta no se puede enviar una). La
-- autorización del recinto no se toca: sólo suelta la referencia.
delete from public.solicitudes_recinto where solicitante_id is null;

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_saldo     bigint;
  v_r         record;
  v_heredero  uuid;
  v_correo    constant text := 'futfindercl@gmail.com';
begin
  if v_uid is null then
    raise exception 'Inicia sesión para borrar tu cuenta.';
  end if;

  -- Dos borrados a la vez de la misma cuenta (doble toque) no se pisan.
  perform pg_advisory_xact_lock(hashtext('delete_my_account:' || v_uid::text));
  if not exists (select 1 from auth.users where id = v_uid) then
    return;
  end if;

  -- ── Lo que no deja borrar ──
  select coalesce(sum(monto), 0) into v_saldo
    from public.balance_movimientos where user_id = v_uid;
  if v_saldo > 0 then
    raise exception 'Tienes $% de saldo a favor. Escríbenos a % para devolvértelo antes de borrar tu cuenta.',
      replace(to_char(v_saldo, 'FM999,999,999'), ',', '.'), v_correo;
  end if;

  if exists (
    select 1
      from public.reservas r
     where r.estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(r.fecha, r.hora_inicio) > now()
       and (exists (select 1 from public.balance_movimientos b
                     where b.reserva_id = r.id and b.user_id = v_uid and b.tipo = 'cobro_reserva')
            or exists (select 1 from public.pagos p
                        where p.reserva_id = r.id and p.user_id = v_uid and p.estado = 'pagado'))
  ) then
    raise exception 'Tienes reservas por jugar que ya pagaste. Cancélalas desde «Mis reservas» para que te devolvamos tu parte, o espera a jugarlas, y después borra tu cuenta.';
  end if;

  for v_r in
    select c.nombre
      from public.complejo_admins a
      join public.complejos c on c.id = a.complejo_id
     where a.user_id = v_uid
       and not exists (select 1 from public.complejo_admins o
                        where o.complejo_id = a.complejo_id and o.user_id <> v_uid and (a.rol <> 'dueño' or o.rol = 'dueño'))
     limit 1
  loop
    raise exception 'Eres la única persona a cargo del recinto «%». Escríbenos a % para traspasarlo antes de borrar tu cuenta.',
      v_r.nombre, v_correo;
  end loop;

  -- 281: un cobro abierto en la pasarela puede pagarse en cualquier momento.
  -- El enlace dura 15 minutos; pasado ese rato ya no frena el borrado (y si
  -- aun así llegara, `confirmar_pago` lo deja por devolver).
  if exists (
    select 1 from public.pagos
     where user_id = v_uid and estado = 'pendiente' and referencia_externa is not null
       and actualizado_at > now() - interval '20 minutes'
  ) then
    raise exception 'Tienes un pago con tarjeta en curso. Espera unos minutos a que termine y vuelve a intentarlo.';
  end if;
  update public.pagos set estado = 'expirado', actualizado_at = now()
   where user_id = v_uid and estado = 'pendiente' and referencia_externa is null;

  -- ── Lo que está por venir se cierra con aviso ──

  -- Sus partidos abiertos (no los de clubes: ésos son de los dos clubes y
  -- siguen, sin organizador). `cancel_match` avisa a inscritos y a la lista
  -- de espera, y libera la cancha si había reserva.
  for v_r in
    select id from public.matches
     where id_organizador = v_uid
       and challenge_proposal_id is null
       and estado in ('abierto', 'lleno')
       and hora > now()
  loop
    update public.matches set motivo_cancelacion = 'El organizador eliminó su cuenta.' where id = v_r.id;
    perform public.cancel_match(v_r.id, 'otro');
  end loop;

  -- Sale de los partidos ajenos que vienen, devolviendo el cupo (la cascada
  -- borraría la fila sin devolverlo). Un rechazo no frena el borrado.
  for v_r in
    select m.id, m.challenge_proposal_id is not null as de_club
      from public.attendees a
      join public.matches m on m.id = a.id_partido
     where a.id_jugador = v_uid
       and m.id_organizador is distinct from v_uid
       and m.estado in ('abierto', 'lleno')
       and m.hora > now()
  loop
    begin
      if v_r.de_club then
        perform public.leave_club_match(v_r.id);
      else
        perform public.leave_match(v_r.id);
      end if;
    exception when others then
      null;
    end;
  end loop;

  -- Sus reservas futuras: se cancelan, con devolución a quienes pagaron.
  for v_r in
    select id from public.reservas
     where organizador_id = v_uid
       and estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(fecha, hora_inicio) > now()
  loop
    perform public.cancelar_reserva_interna(v_r.id,
      'La persona que organizaba la reserva eliminó su cuenta, así que la reserva se canceló. Si pagaste tu parte, te la devolvemos.');
  end loop;

  -- Sale de las reservas ajenas que se están armando (igual que
  -- `quitar_participante_reserva`: la autorización se invalida, no se borra).
  update public.autorizaciones_cobro ac
     set vigente = false
    from public.reservas r
   where ac.reserva_id = r.id and ac.user_id = v_uid and ac.vigente
     and r.estado = 'armando';
  delete from public.reserva_participantes rp
   using public.reservas r
   where rp.reserva_id = r.id and rp.user_id = v_uid
     and r.estado = 'armando' and r.organizador_id is distinct from v_uid;

  -- ── Ningún club se queda sin admin ──
  for v_r in
    select m.club_id, c.nombre
      from public.club_members m
      join public.clubs c on c.id = m.club_id
     where m.user_id = v_uid and m.rol = 'admin'
       and not exists (select 1 from public.club_members o
                        where o.club_id = m.club_id and o.user_id <> v_uid and o.rol = 'admin')
       and exists (select 1 from public.club_members o
                    where o.club_id = m.club_id and o.user_id <> v_uid)
  loop
    select o.user_id into v_heredero
      from public.club_members o
     where o.club_id = v_r.club_id and o.user_id <> v_uid
     -- 282: primero quien no está en pausa; si no queda otro, se la quita.
     order by o.congelado, (o.rol = 'capitan') desc, o.joined_at, o.id
     limit 1;
    update public.club_members set rol = 'admin', congelado = false, congelado_at = null
     where club_id = v_r.club_id and user_id = v_heredero;
    insert into public.notifications (user_id, type, title, body, data)
    values (v_heredero, 'club_member_left', format('Ahora administras «%s»', v_r.nombre),
            format('Quien administraba «%s» eliminó su cuenta y te dejamos a cargo del club.', v_r.nombre),
            jsonb_build_object('clubId', v_r.club_id));
  end loop;

  -- 282: los clubes donde queda sola se cierran acá, con sus avisos.
  perform set_config('futfinder.borrando_cuenta', 'si', true);
  for v_r in
    select m.club_id from public.club_members m
     where m.user_id = v_uid
       and not exists (select 1 from public.club_members o
                        where o.club_id = m.club_id and o.user_id <> v_uid)
  loop
    delete from public.clubs where id = v_r.club_id;
  end loop;

  -- 283: nombre, teléfono y correo de quien pidió sumar su recinto.
  delete from public.solicitudes_recinto where solicitante_id = v_uid;

  -- ── Y la cuenta ──
  insert into public.cuentas_por_limpiar (user_id) values (v_uid)
  on conflict (user_id) do nothing;

  -- El resto lo resuelven las llaves: cascada para lo personal, nulo para lo
  -- contable y lo compartido (sección 1).
  delete from auth.users where id = v_uid;
  perform set_config('futfinder.borrando_cuenta', '', true);
end;
$function$;

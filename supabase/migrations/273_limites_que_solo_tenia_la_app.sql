-- =============================================================
-- FutFinder — 273: límites que la app ya tenía y la base no.
--
-- La app pone largo a los campos, sube las fotos ella misma y no deja
-- escribir cualquier usuario; nada de eso regía llamando a la API directo.
--
-- 1. LARGOS en la tabla (CHECK), así cubren también las RPC. Son holgados
--    respecto de los de la app: están para frenar abusos, no para validar.
-- 2. FOTOS sólo de nuestro Storage. Una dirección ajena deja saber quién y
--    desde dónde mira un perfil, y cambiar la imagen después de revisada.
--    Si algún día Storage cambia de dominio, se agrega en `_foto_propia`.
-- 3. NOMBRES que suplantan al equipo. Sólo al ponerlo o cambiarlo.
-- 4. CALIFICAR UN RECINTO: con la reserva terminada, habiendo aceptado, y
--    no quien lo administra.
-- 5. AVISOS REPETIDOS: tope por persona avisada (además del total de la
--    166). A una reserva o a un recinto no se suma a quien te bloqueó; la
--    invitación a un club ya se guardaba sin avisarle (188).
-- Las tres funciones se tomaron de producción; lo nuevo dice «273».
-- =============================================================

-- ── 1. Largos ───────────────────────────────────────────────────
alter table public.matches drop constraint if exists matches_largos;
alter table public.matches add constraint matches_largos check (
      (titulo is null or length(titulo) <= 120)
  and (descripcion is null or length(descripcion) <= 1000)
  and (direccion is null or length(direccion) <= 300)
  and (cancha_nombre is null or length(cancha_nombre) <= 160)
  and (region is null or length(region) <= 80)
  and (comuna is null or length(comuna) <= 80)
  and (motivo_cancelacion is null or length(motivo_cancelacion) <= 500)
  and (foto_url is null or length(foto_url) <= 600));

alter table public.profiles drop constraint if exists profiles_largos;
alter table public.profiles add constraint profiles_largos check (
      (username is null or length(username) <= 30)
  and (bio is null or length(bio) <= 500)
  and (region is null or length(region) <= 80)
  and (comuna is null or length(comuna) <= 80)
  and (pref_region is null or length(pref_region) <= 80)
  and (pref_comuna is null or length(pref_comuna) <= 80)
  and (foto_url is null or length(foto_url) <= 600)
  and (banner_url is null or length(banner_url) <= 600));

alter table public.profile_photos drop constraint if exists profile_photos_largos;
alter table public.profile_photos add constraint profile_photos_largos check (
      (photo_url is null or length(photo_url) <= 600));

alter table public.clubs drop constraint if exists clubs_largos;
alter table public.clubs add constraint clubs_largos check (
      (slug is null or length(slug) <= 120)
  and (region is null or length(region) <= 80)
  and (comuna is null or length(comuna) <= 80)
  and (foto_url is null or length(foto_url) <= 600)
  and (banner_url is null or length(banner_url) <= 600));

alter table public.club_photos drop constraint if exists club_photos_largos;
alter table public.club_photos add constraint club_photos_largos check (
      (photo_url is null or length(photo_url) <= 600));

alter table public.club_challenges drop constraint if exists club_challenges_largos;
alter table public.club_challenges add constraint club_challenges_largos check (
      (motivo_cierre is null or length(motivo_cierre) <= 500)
  and (estado_previo_sancion is null or length(estado_previo_sancion) <= 60)
  and (zona is null or length(zona) <= 160));

alter table public.club_open_challenges drop constraint if exists club_open_challenges_largos;
alter table public.club_open_challenges add constraint club_open_challenges_largos check (
      (zona is null or length(zona) <= 160));

alter table public.club_challenge_proposals drop constraint if exists club_challenge_proposals_largos;
alter table public.club_challenge_proposals add constraint club_challenge_proposals_largos check (
      (motivo_rechazo is null or length(motivo_rechazo) <= 500));

alter table public.club_lineups drop constraint if exists club_lineups_largos;
alter table public.club_lineups add constraint club_lineups_largos check (
      (asignaciones is null or length(asignaciones::text) <= 20000)
  and (puestos_personalizados is null or length(puestos_personalizados::text) <= 20000));

alter table public.chat_hides drop constraint if exists chat_hides_largos;
alter table public.chat_hides add constraint chat_hides_largos check (
      (thread_key is null or length(thread_key) <= 120));

alter table public.complejo_calificaciones drop constraint if exists complejo_calificaciones_largos;
alter table public.complejo_calificaciones add constraint complejo_calificaciones_largos check (
      (comentario is null or length(comentario) <= 500)
  and (etiquetas is null or length(etiquetas::text) <= 500));

alter table public.ratings drop constraint if exists ratings_largos;
alter table public.ratings add constraint ratings_largos check (
      (comentario is null or length(comentario) <= 500));

alter table public.push_tokens drop constraint if exists push_tokens_largos;
alter table public.push_tokens add constraint push_tokens_largos check (
      (token is null or length(token) <= 600)
  and (device_name is null or length(device_name) <= 200));

alter table public.support_tickets drop constraint if exists support_tickets_largos;
alter table public.support_tickets add constraint support_tickets_largos check (
      (title is null or length(title) <= 200)
  and (description is null or length(description) <= 2000)
  and (screenshot_url is null or length(screenshot_url) <= 1000)
  and (app_version is null or length(app_version) <= 60)
  and (platform is null or length(platform) <= 60));

alter table public.user_reports drop constraint if exists user_reports_largos;
alter table public.user_reports add constraint user_reports_largos check (
      (elemento is null or length(elemento) <= 200));

alter table public.complejos drop constraint if exists complejos_largos;
alter table public.complejos add constraint complejos_largos check (
      (nombre is null or length(nombre) <= 160)
  and (descripcion is null or length(descripcion) <= 1000)
  and (direccion is null or length(direccion) <= 300)
  and (foto_url is null or length(foto_url) <= 600));

alter table public.complejo_fotos drop constraint if exists complejo_fotos_largos;
alter table public.complejo_fotos add constraint complejo_fotos_largos check (
      (url is null or length(url) <= 600));

alter table public.canchas_reservables drop constraint if exists canchas_reservables_largos;
alter table public.canchas_reservables add constraint canchas_reservables_largos check (
      (nombre is null or length(nombre) <= 120)
  and (foto_url is null or length(foto_url) <= 600));

alter table public.notifications drop constraint if exists notifications_largos;
alter table public.notifications add constraint notifications_largos check (
      (title is null or length(title) <= 300)
  and (body is null or length(body) <= 4000));

-- ── 2. Fotos ────────────────────────────────────────────────────
-- La dirección local es la del stack de desarrollo.
create or replace function public._foto_propia(p_url text)
returns boolean language sql immutable set search_path to 'public'
as $function$
  select coalesce(p_url, '') = '' or p_url ~
    '^(https://jvfoendzblkoxvwvommz\.supabase\.co|http://(127\.0\.0\.1|localhost):54321)/storage/v1/object/public/[^[:space:]]+$';
$function$;

create or replace function public.tg_foto_propia()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  c text;
begin
  -- Sin sesión es el equipo o una tarea del servidor.
  if auth.uid() is null then return new; end if;
  foreach c in array tg_argv loop
    if v_new ->> c is distinct from v_old ->> c and not public._foto_propia(v_new ->> c) then
      raise exception 'La foto tiene que subirse desde la app.' using errcode = 'P0001', detail = 'FOTO_AJENA';
    end if;
  end loop;
  return new;
end;
$function$;

drop trigger if exists trg_foto_propia on public.profiles;
create trigger trg_foto_propia before insert or update of foto_url, banner_url on public.profiles
  for each row execute function public.tg_foto_propia('foto_url', 'banner_url');
drop trigger if exists trg_foto_propia on public.profile_photos;
create trigger trg_foto_propia before insert or update of photo_url on public.profile_photos
  for each row execute function public.tg_foto_propia('photo_url');
drop trigger if exists trg_foto_propia on public.clubs;
create trigger trg_foto_propia before insert or update of foto_url, banner_url on public.clubs
  for each row execute function public.tg_foto_propia('foto_url', 'banner_url');
drop trigger if exists trg_foto_propia on public.club_photos;
create trigger trg_foto_propia before insert or update of photo_url on public.club_photos
  for each row execute function public.tg_foto_propia('photo_url');
drop trigger if exists trg_foto_propia on public.club_trofeos;
create trigger trg_foto_propia before insert or update of foto_url on public.club_trofeos
  for each row execute function public.tg_foto_propia('foto_url');
drop trigger if exists trg_foto_propia on public.matches;
create trigger trg_foto_propia before insert or update of foto_url on public.matches
  for each row execute function public.tg_foto_propia('foto_url');
drop trigger if exists trg_foto_propia on public.complejos;
create trigger trg_foto_propia before insert or update of foto_url on public.complejos
  for each row execute function public.tg_foto_propia('foto_url');
drop trigger if exists trg_foto_propia on public.complejo_fotos;
create trigger trg_foto_propia before insert or update of url on public.complejo_fotos
  for each row execute function public.tg_foto_propia('url');
drop trigger if exists trg_foto_propia on public.canchas_reservables;
create trigger trg_foto_propia before insert or update of foto_url on public.canchas_reservables
  for each row execute function public.tg_foto_propia('foto_url');

-- ── 3. Nombres ──────────────────────────────────────────────────
-- Sin separadores ni tildes, y con los números que se leen como letras
-- (futf1nder) y la «l» por «i» dados vuelta.
create or replace function public._nombre_reservado(p_nombre text)
returns boolean language sql immutable set search_path to 'public'
as $function$
  with n as (
    select regexp_replace(translate(lower(coalesce(p_nombre, '')), 'áéíóúü', 'aeiouu'), '[^a-z0-9]', '', 'g') as t
  )
  select translate(t, '01345l', 'oieasi') ~ 'futfinder|soporte|moderador|administrador'
      or regexp_replace(t, '[0-9]', '', 'g') ~ '^(admin|ayuda|oficial|support|staff|sistema)$'
    from n;
$function$;

create or replace function public.tg_nombre_de_usuario()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is null or new.username is null
     or (tg_op = 'UPDATE' and new.username is not distinct from old.username) then
    return new;
  end if;
  if new.username !~ '^[A-Za-z0-9._-]{3,30}$' then
    raise exception 'El @usuario lleva entre 3 y 20 letras, números o guion bajo.' using errcode = 'P0001', detail = 'USUARIO_INVALIDO';
  end if;
  if public._nombre_reservado(new.username) then
    raise exception 'Ese @usuario está reservado para el equipo de FutFinder. Elige otro.' using errcode = 'P0001', detail = 'USUARIO_RESERVADO';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_nombre_de_usuario on public.profiles;
create trigger trg_nombre_de_usuario before insert or update of username on public.profiles
  for each row execute function public.tg_nombre_de_usuario();

-- Un club puede llamarse «Los Administradores»; lo que no puede es
-- presentarse como FutFinder.
create or replace function public.tg_nombre_de_club()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is null or (tg_op = 'UPDATE' and new.nombre is not distinct from old.nombre) then
    return new;
  end if;
  if translate(regexp_replace(translate(lower(new.nombre), 'áéíóúü', 'aeiouu'), '[^a-z0-9]', '', 'g'), '01345l', 'oieasi') ~ 'futfinder' then
    raise exception 'Ese nombre está reservado para el equipo de FutFinder. Elige otro.' using errcode = 'P0001', detail = 'NOMBRE_RESERVADO';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_nombre_de_club on public.clubs;
create trigger trg_nombre_de_club before insert or update of nombre on public.clubs
  for each row execute function public.tg_nombre_de_club();

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    base    text;
    nombre  text;
    intento text;
    n       integer := 0;
begin
    base := nullif(trim(new.raw_user_meta_data->>'username'), '');

    -- 273: por la API llega cualquier cosa como nombre de usuario. Se limpia
    -- igual que en la app, y uno reservado pasa a ser «jugador».
    if base is not null then
        base := translate(base, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun');
        base := trim(both '_' from regexp_replace(base, '[^A-Za-z0-9._-]+', '_', 'g'));
        base := nullif(left(base, 20), '');
        if length(base) < 3 then base := null; end if;
    end if;

    if base is null then
        nombre := coalesce(
            nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
            nullif(trim(new.raw_user_meta_data->>'name'), '')
        );
        if nombre is not null then
            nombre := lower(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'));
            nombre := regexp_replace(nombre, '[^a-z0-9]+', '_', 'g');
            nombre := trim(both '_' from nombre);
            base := nullif(left(nombre, 16), '');
            if base is not null and length(base) < 3 then base := null; end if;
        end if;
    end if;

    if base is null or public._nombre_reservado(base) then base := 'jugador'; end if;

    intento := base;
    while exists (select 1 from public.profiles where lower(username) = lower(intento)) loop
        n := n + 1;
        intento := base || n::text;
        if n > 500 then
            intento := left(base, 8) || '_' || substr(replace(new.id::text, '-', ''), 1, 10);
            exit;
        end if;
    end loop;

    insert into public.profiles (id, username, comuna)
    values (new.id, intento, coalesce(new.raw_user_meta_data->>'comuna', null))
    on conflict (id) do nothing;

    return new;
exception
    when unique_violation then
        insert into public.profiles (id, comuna)
        values (new.id, coalesce(new.raw_user_meta_data->>'comuna', null))
        on conflict (id) do nothing;
        return new;
end;
$function$;

-- ── 4. Calificar un recinto ─────────────────────────────────────
drop policy if exists complejo_calificaciones_insert on public.complejo_calificaciones;
create policy complejo_calificaciones_insert on public.complejo_calificaciones
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.reservas r
        join public.canchas_reservables k on k.id = r.cancha_id
       where r.id = complejo_calificaciones.reserva_id
         and k.complejo_id = complejo_calificaciones.complejo_id
         and r.estado = 'confirmada'
         and public.inicio_de_reserva(r.fecha, r.hora_fin) <= now()
         and (r.organizador_id = (select auth.uid())
              or exists (select 1 from public.reserva_participantes p
                          where p.reserva_id = r.id and p.user_id = (select auth.uid())
                            and p.estado = 'aceptado')))
    and not exists (select 1 from public.complejo_admins a
                     where a.complejo_id = complejo_calificaciones.complejo_id
                       and a.user_id = (select auth.uid()))
  );

-- ── 5. Avisos repetidos ─────────────────────────────────────────
create or replace function public.tg_limite_por_destino()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is not null and not public._limite_de_uso(auth.uid()::text,
       tg_argv[0] || ':' || (to_jsonb(new) ->> tg_argv[1]), tg_argv[2]::integer, tg_argv[3]::integer) then
    raise exception 'Ya lo intentaste varias veces hoy. Prueba de nuevo mañana.'
      using errcode = 'P0001', detail = 'RATE_LIMIT', hint = tg_argv[0];
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_limite_de_uso_alta on public.club_challenges;
create trigger trg_limite_de_uso_alta before insert on public.club_challenges
  for each row execute function public.tg_limite_de_uso('club_challenges', '20', '3600');
drop trigger if exists trg_limite_por_destino on public.club_challenges;
create trigger trg_limite_por_destino before insert on public.club_challenges
  for each row execute function public.tg_limite_por_destino('desafio', 'club_retado_id', '5', '86400');
drop trigger if exists trg_limite_de_uso_alta on public.club_open_challenges;
create trigger trg_limite_de_uso_alta before insert on public.club_open_challenges
  for each row execute function public.tg_limite_de_uso('club_open_challenges', '10', '3600');
drop trigger if exists trg_limite_de_uso_alta on public.club_open_challenge_responses;
create trigger trg_limite_de_uso_alta before insert or update of estado on public.club_open_challenge_responses
  for each row when (new.estado = 'pendiente') execute function public.tg_limite_de_uso('open_responses', '30', '3600');
drop trigger if exists trg_limite_de_uso_alta on public.clubs;
create trigger trg_limite_de_uso_alta before insert on public.clubs
  for each row execute function public.tg_limite_de_uso('clubs', '10', '86400');
drop trigger if exists trg_limite_por_destino on public.friendships;
create trigger trg_limite_por_destino before insert on public.friendships
  for each row execute function public.tg_limite_por_destino('amistad', 'addressee_id', '5', '86400');
drop trigger if exists trg_limite_por_destino_inv on public.club_join_requests;
create trigger trg_limite_por_destino_inv before insert on public.club_join_requests
  for each row when (new.tipo = 'invitacion') execute function public.tg_limite_por_destino('inv_club', 'user_id', '5', '86400');
drop trigger if exists trg_limite_por_destino_sol on public.club_join_requests;
create trigger trg_limite_por_destino_sol before insert on public.club_join_requests
  for each row when (new.tipo = 'solicitud') execute function public.tg_limite_por_destino('sol_club', 'club_id', '5', '86400');
drop trigger if exists trg_limite_de_uso_edicion on public.matches;
create trigger trg_limite_de_uso_edicion before update of hora, cancha_nombre, comuna, direccion, latitud, longitud, precio_cuota on public.matches
  for each row when ((new.hora, new.cancha_nombre, new.comuna, new.direccion, new.latitud, new.longitud, new.precio_cuota)
        is distinct from (old.hora, old.cancha_nombre, old.comuna, old.direccion, old.latitud, old.longitud, old.precio_cuota))
  execute function public.tg_limite_de_uso('matches_edit', '30', '3600');

CREATE OR REPLACE FUNCTION public.invitar_participante_reserva(p_reserva_id uuid, p_user_id uuid, p_rol text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_nombre text;
    v_ocupados integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_rol not in ('capitan', 'jugador') then
        return json_build_object('ok', false, 'reason', 'Rol inválido');
    end if;
    if p_user_id = v_me then
        return json_build_object('ok', false, 'reason', 'No puedes invitarte a ti mismo');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador invita participantes');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite cambios');
    end if;
    if p_rol = 'capitan' and v_reserva.modalidad <> 'capitanes' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es de modalidad capitanes');
    end if;
    if p_rol = 'jugador' and v_reserva.modalidad <> 'jugadores' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es de modalidad jugadores');
    end if;
    -- `estado <> 'rechazado'`: la fila del que ya rechazó no puede seguir
    -- ocupando el cupo, o nunca se puede invitar a un reemplazo.
    if p_rol = 'capitan' and exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and rol = 'capitan' and estado <> 'rechazado'
    ) then
        return json_build_object('ok', false, 'reason', 'Ya hay un segundo capitán invitado');
    end if;

    -- El cupo de 'jugadores' (nuevo en la 94). `confirmar_reserva` exige
    -- EXACTAMENTE `n_jugadores` aceptados: si se invita de más y aceptan
    -- de más, la reserva no se puede confirmar nunca y nada lo explica.
    -- Cortar acá deja el error donde la persona lo entiende.
    if p_rol = 'jugador' then
        select count(*) into v_ocupados
          from public.reserva_participantes
         where reserva_id = p_reserva_id and estado <> 'rechazado'
           and user_id <> p_user_id;
        if v_ocupados >= v_reserva.n_jugadores then
            return json_build_object(
                'ok', false, 'reason', 'cupos_llenos',
                'n_jugadores', v_reserva.n_jugadores
            );
        end if;
    end if;

    -- 273: si alguno bloqueó al otro no hay invitación, y volver a invitar a
    -- quien rechaza tiene tope. Reintentar sobre alguien que ya está adentro
    -- no gasta cupo.
    if public.is_blocked_pair(v_me, p_user_id) then
        return json_build_object('ok', false, 'reason', 'No puedes invitar a esta persona');
    end if;
    if not exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = p_user_id and estado <> 'rechazado'
    ) and not (public._limite_de_uso(v_me::text, 'inv_reserva', 60, 3600)
               and public._limite_de_uso(v_me::text, 'inv_reserva:' || p_user_id, 5, 86400)) then
        return json_build_object('ok', false, 'reason',
            'Ya enviaste muchas invitaciones. Prueba de nuevo más tarde.');
    end if;

    insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
    values (p_reserva_id, p_user_id, p_rol, 'pendiente')
    on conflict (reserva_id, user_id) do update
       set estado = 'pendiente', rol = excluded.rol
     where reserva_participantes.estado = 'rechazado';

    -- 270: ya estaba invitado o adentro: no se le avisa otra vez. Volver a
    -- invitar a quien rechazó sí lo deja pendiente (antes no hacía nada).
    if not found then
        return json_build_object('ok', true, 'already', true);
    end if;

    select username into v_nombre from public.profiles where id = v_me;

    insert into public.notifications (user_id, type, title, body, data)
    values (
        p_user_id,
        case when p_rol = 'capitan' then 'reserva_invitacion_capitan' else 'reserva_invitacion_jugador' end,
        case when p_rol = 'capitan' then 'Te invitaron como capitán' else 'Te invitaron a jugar' end,
        coalesce(v_nombre, 'Un jugador') || ' te invitó a una reserva de cancha.',
        jsonb_build_object('reservaId', p_reserva_id)
    );

    return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_agregar_admin(p_complejo_id uuid, p_user_id uuid, p_rol text DEFAULT 'admin'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_complejo_nombre text;
begin
  perform public._exigir_mfa_staff();
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    if p_rol not in ('dueño', 'admin') then
        raise exception 'Rol inválido';
    end if;
    if not exists (
        select 1 from public.complejo_admins
         where complejo_id = p_complejo_id
           and user_id = auth.uid()
           and rol = 'dueño'
    ) then
        raise exception 'Solo el dueño del complejo puede agregar administradores';
    end if;
    if not exists (select 1 from public.profiles where id = p_user_id) then
        raise exception 'Esa persona no existe';
    end if;
    if exists (
        select 1 from public.complejo_admins
         where complejo_id = p_complejo_id
           and user_id = p_user_id
           and rol = 'dueño'
    ) then
        raise exception 'No puedes cambiarle el rol a un dueño del complejo';
    end if;

    -- 273: cada nombramiento le avisa a la persona.
    if public.is_blocked_pair(auth.uid(), p_user_id) then
        raise exception 'No puedes agregar a esta persona';
    end if;
    if not public._limite_de_uso(auth.uid()::text, 'admin_recinto:' || p_user_id, 5, 86400) then
        raise exception 'Ya lo intentaste varias veces hoy. Prueba de nuevo mañana.' using detail = 'RATE_LIMIT';
    end if;

    insert into public.complejo_admins (complejo_id, user_id, rol)
    values (p_complejo_id, p_user_id, p_rol)
    on conflict (complejo_id, user_id) do update set rol = excluded.rol;

    select nombre into v_complejo_nombre from public.complejos where id = p_complejo_id;

    insert into public.notifications (user_id, type, title, body, data)
    values (
        p_user_id,
        'complejo_admin_agregado',
        'Ahora administras un recinto',
        'Te nombraron ' || p_rol || ' de ' || coalesce(v_complejo_nombre, 'un complejo') || '.',
        jsonb_build_object('complejoId', p_complejo_id, 'rol', p_rol)
    );
end;
$function$;

revoke all on function public._foto_propia(text) from public, anon, authenticated;
revoke all on function public.tg_foto_propia() from public, anon, authenticated;
revoke all on function public._nombre_reservado(text) from public, anon, authenticated;
revoke all on function public.tg_nombre_de_usuario() from public, anon, authenticated;
revoke all on function public.tg_nombre_de_club() from public, anon, authenticated;
revoke all on function public.tg_limite_por_destino() from public, anon, authenticated;

notify pgrst, 'reload schema';

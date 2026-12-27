-- 258: tres errores bajos de la auditoría profunda (52, 79 y 80).
--
-- Las tres funciones parten de su definición vigente (169, 105 y 128); lo
-- único nuevo va marcado «258». `create or replace` conserva los permisos.

-- ── 1. El aviso agrupado de mensajes sube en la bandeja (52) ─────
-- Cambiaba a «te ha mandado 2 mensajes» con la fecha del primero, así que
-- quedaba abajo, en «Ayer».
create or replace function public.notify_message_new()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sender_username  text;
    v_existing_id      uuid;
    v_existing_count   int;
begin
    -- Solo DMs: receiver_id seteado, match_id y club_id nulos
    if new.receiver_id is null
       or new.match_id is not null
       or new.club_id  is not null
    then
        return new;
    end if;

    -- 169: quien silenció este DM no recibe aviso (ni push ni popup). El
    -- mensaje ya quedó guardado: sólo se calla la alerta.
    if exists (
        select 1 from public.chat_mutes
         where user_id = new.receiver_id
           and thread_key = 'dm:' || new.sender_id::text
    ) then
        return new;
    end if;

    -- Nombre del remitente para el texto de la notificación
    select username
    into   v_sender_username
    from   public.profiles
    where  id = new.sender_id;

    -- ¿Hay ya una notif no leída de este remitente para este receptor?
    select id,
           coalesce((data->>'msgCount')::int, 1)
    into   v_existing_id, v_existing_count
    from   public.notifications
    where  user_id  = new.receiver_id
      and  type     = 'message_new'
      and  read     = false
      and  data->>'fromUserId' = new.sender_id::text
    order  by created_at desc
    limit  1;

    if v_existing_id is not null then
        -- Actualizar la notificación agrupada (no dispara push)
        update public.notifications
        set    title = coalesce(v_sender_username, 'Un jugador')
                       || ' te ha mandado '
                       || (v_existing_count + 1)
                       || ' mensajes',
               body  = 'Toca para ver la conversación.',
               data  = data || jsonb_build_object('msgCount', v_existing_count + 1),
               read  = false,
               -- 258 (auditoría 52): sube en la bandeja con la hora del último.
               created_at = now()
        where  id = v_existing_id;
    else
        -- Insertar nueva notificación (dispara el push)
        insert into public.notifications (user_id, type, title, body, data)
        values (
            new.receiver_id,
            'message_new',
            coalesce(v_sender_username, 'Un jugador') || ' te envió un mensaje',
            left(new.content, 100),
            jsonb_build_object(
                'threadKey',  'dm:' || new.sender_id::text,
                'fromUserId', new.sender_id::text,
                'msgCount',   1
            )
        );
    end if;

    return new;
end;
$$;

-- ── 2. Dejar el partido descuenta la asistencia por GPS (79) ─────
-- `confirm_attendance_gps` suma en `asistencias_confirmadas`; al borrarse la
-- inscripción (te sales o te sacan) nadie la restaba. Va en un disparador
-- para cubrir todas las puertas. Si lo que se borra es el partido entero o la
-- cuenta, no se toca nada: la fila del partido o del perfil ya no está.
create or replace function public.tg_descontar_asistencia_gps()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles p
     set asistencias_confirmadas = greatest(0, p.asistencias_confirmadas - 1)
   where p.id = old.id_jugador
     and exists (select 1 from public.matches m where m.id = old.id_partido);
  return null;
end;
$$;
revoke all on function public.tg_descontar_asistencia_gps() from public, anon, authenticated;

drop trigger if exists trg_descontar_asistencia_gps on public.attendees;
create trigger trg_descontar_asistencia_gps
  after delete on public.attendees
  for each row when (old.estado = 'confirmado_gps')
  execute function public.tg_descontar_asistencia_gps();

-- ── 3. A un partido empezado no se entra ni se pide cupo (80) ────
-- La app lo oculta con el reloj del teléfono: con la hora atrasada, o con una
-- pantalla vieja, el servidor aceptaba.
create or replace function public.join_match(p_match_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_user_id uuid := auth.uid();
    v_match record;
    v_edad integer;
    v_turnos_de_otros integer;
    v_inserted_id uuid;
begin
    if v_user_id is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    if exists (select 1 from public.matches m
                where m.id = p_match_id and m.challenge_proposal_id is not null) then
        return json_build_object('ok', false,
            'reason', 'Este es un partido entre clubes: la inscripción es por club');
    end if;

    select * into v_match from public.matches where id = p_match_id for update;
    if v_match is null then
        return json_build_object('ok', false, 'reason', 'Partido no existe');
    end if;
    -- 258 (auditoría 80): el reloj que manda es el del servidor.
    if v_match.hora <= now() then
        return json_build_object('ok', false, 'reason', 'Este partido ya comenzó');
    end if;
    if v_match.cupos_disponibles <= 0 then
        return json_build_object('ok', false, 'reason', 'Partido lleno');
    end if;
    if v_match.estado <> 'abierto' then
        return json_build_object('ok', false, 'reason', 'Partido no está abierto');
    end if;

    if v_match.aprobacion = 'manual' then
        return json_build_object('ok', false,
            'reason', 'Este partido lo revisa el organizador: manda una solicitud en vez de tomar el cupo');
    end if;

    select count(*) into v_turnos_de_otros
      from public.match_waitlist w
     where w.id_partido = p_match_id
       and w.confirmar_antes_de > now()
       and w.id_jugador <> v_user_id;
    if v_match.cupos_disponibles <= v_turnos_de_otros then
        return json_build_object('ok', false,
            'reason', 'El cupo que se liberó está reservado unos minutos para quien venía esperando en la lista');
    end if;

    select edad into v_edad from public.profiles where id = v_user_id;
    if public.edad_fuera_de_rango(v_edad, v_match.edad_min, v_match.edad_max) then
        return json_build_object('ok', false,
            'reason', format('Este partido es para jugadores %s y tu perfil dice %s',
                             public.rango_de_edad_legible(v_match.edad_min, v_match.edad_max),
                             v_edad));
    end if;

    insert into public.attendees(id_partido, id_jugador)
    values (p_match_id, v_user_id)
    on conflict (id_partido, id_jugador) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is null then
        return json_build_object('ok', true, 'already', true,
                                 'reason', 'Ya estabas inscrito en este partido');
    end if;

    update public.matches
    set cupos_disponibles = cupos_disponibles - 1,
        estado = case when cupos_disponibles - 1 = 0 then 'lleno' else estado end
    where id = p_match_id;

    return json_build_object('ok', true);
end;
$$;

create or replace function public.request_join(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_match record; v_existing record; v_username text; v_prof record;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
  select * into v_match from public.matches where id = p_match_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido no encontrado'); end if;
  -- 258 (auditoría 80): el reloj que manda es el del servidor.
  if v_match.hora <= now() then return jsonb_build_object('ok', false, 'reason', 'Este partido ya comenzó'); end if;
  if v_match.estado <> 'abierto' then return jsonb_build_object('ok', false, 'reason', 'El partido no está abierto'); end if;
  if v_match.id_organizador = v_user then return jsonb_build_object('ok', false, 'reason', 'Eres el organizador'); end if;
  if v_match.cupos_disponibles <= 0 then return jsonb_build_object('ok', false, 'reason', 'No quedan cupos'); end if;

  select trust_score, estado, suspended_until, edad into v_prof from public.profiles where id = v_user;
  if v_prof.estado = 'suspendido' and (v_prof.suspended_until is null or v_prof.suspended_until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'Tu cuenta está suspendida temporalmente');
  end if;
  if coalesce(v_prof.trust_score,0) < coalesce(v_match.min_trust_score,0) then
    return jsonb_build_object('ok', false, 'reason',
      'Trust Score insuficiente: necesitas ' || v_match.min_trust_score || ' y tienes ' || coalesce(v_prof.trust_score,0));
  end if;
  if public.edad_fuera_de_rango(v_prof.edad, v_match.edad_min, v_match.edad_max) then
    return jsonb_build_object('ok', false, 'reason',
      format('Este partido es para jugadores %s y tu perfil dice %s',
             public.rango_de_edad_legible(v_match.edad_min, v_match.edad_max), v_prof.edad));
  end if;

  select * into v_existing from public.attendees where id_partido = p_match_id and id_jugador = v_user;
  if found then
    if v_existing.estado = 'pendiente' then return jsonb_build_object('ok', false, 'reason', 'Ya enviaste una solicitud');
    elsif v_existing.estado in ('inscrito','confirmado_gps') then return jsonb_build_object('ok', false, 'reason', 'Ya estás en el partido');
    else update public.attendees set estado = 'pendiente' where id = v_existing.id; end if;
  else
    -- Dos pulsaciones en el mismo instante chocaban con el índice único y
    -- devolvían el error crudo de PostgreSQL. La segunda es la misma
    -- solicitud, no un fallo.
    insert into public.attendees (id_partido, id_jugador, estado)
    values (p_match_id, v_user, 'pendiente')
    on conflict (id_partido, id_jugador) do nothing;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'Ya enviaste una solicitud');
    end if;
  end if;

  select username into v_username from public.profiles where id = v_user;
  perform public.create_notification(
    v_match.id_organizador, 'join_request',
    coalesce(v_username, 'Alguien') || ' quiere unirse a tu partido',
    coalesce(v_match.titulo, 'Partido') || case when v_match.cancha_nombre is not null then ' · ' || v_match.cancha_nombre else '' end,
    jsonb_build_object('matchId', p_match_id, 'playerId', v_user)
  );
  return jsonb_build_object('ok', true);
end;
$$;

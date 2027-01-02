-- 292 · Siete fallos del primer día (2027-01-01)
--
-- 1. Con las dos nóminas completas el partido pasa a `lleno`, y reservar la
--    cancha del desafío exigía `abierto`: el botón desaparecía justo cuando el
--    encuentro terminaba de armarse. Vale `abierto` o `lleno`.
-- 2. «Ver la cancha reservada» se ofrecía a los dos clubes, pero el detalle de
--    una reserva sólo lo abren quien organiza y quien participa. Ahora viaja
--    `puedo_ver_reserva`.
-- 3. Elegir la cancha durante la negociación se ofrecía al capitán, que al
--    final no podía enviar la propuesta (`crear_propuesta_oficial` pide admin).
-- 4. El único administrador de un club no tenía quién lo confirmara en un
--    partido con «Selección de administradores». Al postular, entra directo si
--    queda cupo. Con otro administrador en el club, lo confirma él, como antes.
-- 5. Quien administra un club ve el perfil de quien le pidió entrar, aunque
--    esté oculto (todos los menores lo están). Sólo en ese sentido, como las
--    amistades pendientes de la 283.
-- 6. La conversación con alguien de perfil oculto sigue en la bandeja después
--    de quitarlo de amigos; antes sólo quedaba el número de no leídos.
-- 7. El acuerdo de pagos vale para el titular que lo aceptó: si la cuenta pasa
--    a otro RUT, hay que aceptarlo de nuevo.
--
-- Idempotente. No toca filas.

begin;

CREATE OR REPLACE FUNCTION public.reservar_cancha_del_partido(p_match_id uuid, p_cancha_id uuid, p_fecha date, p_hora_inicio time without time zone, p_contacto_nombre text, p_contacto_telefono text, p_cobros uuid[] DEFAULT NULL::uuid[])
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_match public.matches;
    v_mi_rol text;
    v_capitan uuid;
    v_res json;
    v_reserva_id uuid;
    v_estado_previo text;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_match from public.matches where id = p_match_id for update;
    if v_match is null then
        return json_build_object('ok', false, 'reason', 'Ese partido no existe');
    end if;
    if v_match.club_local_id is null or v_match.club_visitante_id is null then
        return json_build_object('ok', false, 'reason', 'Esto no es un partido entre clubes');
    end if;
    if v_match.estado not in ('abierto', 'lleno') then
        return json_build_object('ok', false, 'reason', 'Ese partido ya no está activo');
    end if;

    -- Reservar es del anfitrión: el club local.
    select cm.rol into v_mi_rol
      from public.club_members cm
     where cm.club_id = v_match.club_local_id and cm.user_id = v_me;
    if v_mi_rol is null or v_mi_rol not in ('admin', 'capitan') then
        return json_build_object('ok', false, 'reason',
            'Solo un admin o capitán del club local puede reservar la cancha');
    end if;

    -- Una reserva viva por partido. Si la anterior murió, se puede de nuevo.
    if v_match.reserva_id is not null then
        select estado into v_estado_previo from public.reservas where id = v_match.reserva_id;
        if v_estado_previo in ('armando', 'procesando', 'confirmada') then
            return json_build_object('ok', false, 'reason', 'Este partido ya tiene una cancha reservada',
                'reserva_id', v_match.reserva_id);
        end if;
    end if;

    v_capitan := public.capitan_del_club(v_match.club_visitante_id);
    if v_capitan is null then
        return json_build_object('ok', false, 'reason',
            'El otro club no tiene capitán ni administrador, así que nadie puede poner su mitad');
    end if;
    if v_capitan = v_me then
        return json_build_object('ok', false, 'reason',
            'Eres quien dirige los dos clubes: no puedes ser los dos capitanes de la misma reserva');
    end if;

    -- Se REUSA `crear_reserva`: el bloqueo del slot, el precio por franja,
    -- el contacto obligatorio y las horas pasadas siguen viviendo ahí.
    v_res := public.crear_reserva(
        p_cancha_id := p_cancha_id,
        p_fecha := p_fecha,
        p_hora_inicio := p_hora_inicio,
        p_modalidad := 'capitanes',
        p_medio_pago := 'balance',
        p_es_desafio_club := true,
        p_club_organizador_id := v_match.club_local_id,
        p_club_rival_id := v_match.club_visitante_id,
        p_contacto_nombre := p_contacto_nombre,
        p_contacto_telefono := p_contacto_telefono,
        p_cobros := p_cobros
    );
    if not (v_res->>'ok')::boolean then
        return v_res;
    end if;
    v_reserva_id := (v_res->>'reserva_id')::uuid;

    -- Y se reusa la invitación, con su cupo de un solo capitán.
    v_res := public.invitar_participante_reserva(v_reserva_id, v_capitan, 'capitan');
    if not (v_res->>'ok')::boolean then
        -- Sin segundo capitán la reserva no se puede confirmar nunca, así
        -- que no se deja a medias: revienta y Postgres deshace todo.
        raise exception 'No se pudo invitar al capitán rival: %', v_res->>'reason';
    end if;

    update public.matches set reserva_id = v_reserva_id where id = p_match_id;

    return json_build_object(
        'ok', true,
        'reserva_id', v_reserva_id,
        'capitan_rival', v_capitan,
        'capitan_rival_username', (select username from public.profiles where id = v_capitan)
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.crear_reserva(p_cancha_id uuid, p_fecha date, p_hora_inicio time without time zone, p_modalidad text, p_medio_pago text DEFAULT 'balance'::text, p_n_jugadores integer DEFAULT NULL::integer, p_es_desafio_club boolean DEFAULT false, p_club_organizador_id uuid DEFAULT NULL::uuid, p_club_rival_id uuid DEFAULT NULL::uuid, p_contacto_nombre text DEFAULT NULL::text, p_contacto_telefono text DEFAULT NULL::text, p_cobros uuid[] DEFAULT NULL::uuid[])
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_cancha public.canchas_reservables;
    v_hora_fin time;
    v_precio_total integer;
    v_cuota integer;
    v_estado text;
    v_reserva_id uuid;
    v_ocupada boolean;
    v_contacto_tel text;
    v_precio_cancha integer;
    v_cargo integer;
    v_total_cobros integer := 0;
    v_n_cobros integer := 0;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    if p_modalidad not in ('completa', 'capitanes', 'jugadores') then
        return json_build_object('ok', false, 'reason', 'Modalidad inválida');
    end if;
    if p_medio_pago not in ('balance', 'tarjeta') then
        return json_build_object('ok', false, 'reason', 'Medio de pago inválido');
    end if;
    if p_modalidad in ('capitanes', 'jugadores') and p_medio_pago <> 'balance' then
        return json_build_object('ok', false, 'reason', 'Esta modalidad requiere Balance FutFinder');
    end if;
    if p_modalidad = 'jugadores' and (p_n_jugadores is null or p_n_jugadores < 2) then
        return json_build_object('ok', false, 'reason', 'Indica cuántos jugadores participan (mínimo 2)');
    end if;
    if p_es_desafio_club and (p_club_organizador_id is null or p_club_rival_id is null) then
        return json_build_object('ok', false, 'reason', 'Falta indicar los clubes del desafío');
    end if;
    -- 270: a nombre de dos clubes sólo reserva quien dirige el local, y para un
    -- partido que esos dos clubes tienen publicado (la misma regla que
    -- `reservar_cancha_del_partido`, que es la puerta que usa la app).
    if p_es_desafio_club and not exists (
        select 1
          from public.matches m
          join public.club_members cm on cm.club_id = m.club_local_id
         where m.club_local_id = p_club_organizador_id
           and m.club_visitante_id = p_club_rival_id
           and m.estado in ('abierto', 'lleno')
           and cm.user_id = v_me
           and cm.rol in ('admin', 'capitan')
    ) then
        return json_build_object('ok', false, 'reason',
            'Solo un admin o capitán del club local puede reservar la cancha');
    end if;

    -- Contacto obligatorio (migración 67).
    if p_contacto_nombre is null or length(trim(p_contacto_nombre)) < 2 then
        return json_build_object('ok', false, 'reason', 'Escribe un nombre de contacto');
    end if;
    v_contacto_tel := public.normaliza_telefono_cl(p_contacto_telefono);
    if v_contacto_tel is null then
        return json_build_object('ok', false, 'reason', 'Revisa el teléfono: son 9 dígitos y parte con 9');
    end if;

    if p_modalidad <> 'jugadores' then
        p_n_jugadores := null;
    end if;
    if not p_es_desafio_club then
        p_club_organizador_id := null;
        p_club_rival_id := null;
    end if;

    select * into v_cancha from public.canchas_reservables where id = p_cancha_id;
    if v_cancha is null or not v_cancha.activa then
        return json_build_object('ok', false, 'reason', 'Cancha no disponible');
    end if;
    -- 230: tampoco en un recinto despublicado. Mismo motivo que da
    -- `get_disponibilidad_cancha` (y que el jugador ve tal cual): la RLS ya
    -- esconde el recinto, pero esta función es `security definer` y se la
    -- salta. Confirmar y cobrar ya lo miraban (228, 229).
    if not exists (
        select 1 from public.complejos c
         where c.id = v_cancha.complejo_id and c.publicado and public.recinto_recibe_reservas(c.id)
    ) then
        return json_build_object('ok', false, 'reason', 'Cancha no disponible');
    end if;

    -- Una hora que ya empezó no se reserva (migración 84). Va ANTES de
    -- calcular precios y cargos: si ya pasó, no hay nada que cobrar.
    if public.inicio_de_reserva(p_fecha, p_hora_inicio) <= now() then
        return json_build_object('ok', false, 'reason', 'Esa hora ya pasó. Elige otra.');
    end if;

    -- 270: hasta 180 días hacia adelante. Sin tope se podía pedir cualquier
    -- fecha (incluso `infinity`) y congelar el precio de hoy para siempre.
    if p_fecha > (now() at time zone 'America/Santiago')::date + 180 then
        return json_build_object('ok', false, 'reason', 'Todavía no se puede reservar para esa fecha. Elige una más cercana.');
    end if;

    -- 270: la hora tiene que ser el inicio de un bloque que la cancha ofrece.
    -- Sin esto, pidiendo 17:59 se pagaba la tarifa de la tarde y se jugaba en
    -- horario punta, y se reservaba con el recinto cerrado.
    if not public.es_bloque_de_la_cancha(p_cancha_id, p_fecha, p_hora_inicio) then
        return json_build_object('ok', false, 'reason', 'El recinto no ofrece esa hora. Elige una de la lista.');
    end if;

    v_hora_fin := p_hora_inicio + (v_cancha.duracion_slot_min || ' minutes')::interval;
    v_precio_cancha := public.precio_de_bloque(p_cancha_id, p_fecha, p_hora_inicio);

    -- Cobros adicionales (migración 68). Se validan contra el complejo de
    -- ESTA cancha y solo los activos: un id de otro recinto, o uno
    -- apagado, no entra. Se cuenta cuántos coinciden para detectar un id
    -- inválido en vez de ignorarlo en silencio y cobrar de menos.
    if p_cobros is not null and array_length(p_cobros, 1) > 0 then
        select count(*), coalesce(sum(cc.precio), 0)
          into v_n_cobros, v_total_cobros
          from public.complejo_cobros cc
         where cc.id = any(p_cobros)
           and cc.activo
           and cc.complejo_id = v_cancha.complejo_id;

        if v_n_cobros <> array_length(array(select distinct unnest(p_cobros)), 1) then
            return json_build_object('ok', false, 'reason', 'Alguno de los adicionales ya no está disponible');
        end if;
    end if;

    -- El precio total es cancha + adicionales. El cargo por servicio se
    -- calcula sobre la CANCHA sola (no sobre los adicionales) y se suma
    -- aparte: lo que paga el jugador es precio_total + cargo.
    v_precio_total := v_precio_cancha + v_total_cobros;
    v_cargo := public.calcular_cargo_servicio(v_precio_cancha);

    select exists (
        select 1 from public.reservas
         where cancha_id = p_cancha_id
           and fecha = p_fecha
           and public.tramos_se_cruzan(hora_inicio, hora_fin, p_hora_inicio, v_hora_fin)
           and estado = 'confirmada'
    ) into v_ocupada;
    if v_ocupada then
        return json_build_object('ok', false, 'reason', 'ocupado');
    end if;

    if public.slot_bloqueado(p_cancha_id, p_fecha, p_hora_inicio, v_hora_fin) then
        return json_build_object('ok', false, 'reason', 'bloqueado');
    end if;

    if p_modalidad = 'jugadores' then
        -- La cuota reparte lo que paga el jugador, cargo incluido.
        -- `total_jugador` es columna generada: se calcula acá, no se lee.
        v_cuota := ceil((v_precio_total + v_cargo)::numeric / p_n_jugadores);
    end if;

    v_estado := case when p_modalidad = 'completa' then 'procesando' else 'armando' end;

    insert into public.reservas (
        cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
        precio_total, precio_cancha, cargo_servicio, modalidad, medio_pago, n_jugadores, cuota, estado,
        es_desafio_club, club_organizador_id, club_rival_id
    ) values (
        p_cancha_id, v_me, p_fecha, p_hora_inicio, v_hora_fin,
        v_precio_total, v_precio_cancha, v_cargo, p_modalidad, p_medio_pago, p_n_jugadores, v_cuota, v_estado,
        p_es_desafio_club, p_club_organizador_id, p_club_rival_id
    )
    returning id into v_reserva_id;

    -- Se copian NOMBRE y PRECIO, no solo el id: cambiar el precio del
    -- cobro mañana no puede reescribir lo que se cobró hoy.
    if p_cobros is not null and array_length(p_cobros, 1) > 0 then
        insert into public.reserva_cobros (reserva_id, cobro_id, nombre, precio)
        select distinct v_reserva_id, cc.id, cc.nombre, cc.precio
          from public.complejo_cobros cc
         where cc.id = any(p_cobros) and cc.activo and cc.complejo_id = v_cancha.complejo_id;
    end if;

    -- Cargo por servicio, CONGELADO acá y para siempre. La base es la
    -- cancha sola. Desde la 205 ya no se escribe la comisión al recinto
    -- (`reserva_comisiones`): las filas anteriores quedan como estaban.
    insert into public.reserva_cargos_servicio
        (reserva_id, base, tasa, piso, techo, iva_tasa, monto)
    values (
        v_reserva_id,
        v_precio_cancha,
        (public.cargo_servicio_params()->>'tasa')::numeric,
        (public.cargo_servicio_params()->>'piso')::integer,
        (public.cargo_servicio_params()->>'techo')::integer,
        (public.cargo_servicio_params()->>'iva_tasa')::numeric,
        v_cargo
    );

    insert into public.reserva_contacto (reserva_id, nombre, telefono)
    values (v_reserva_id, trim(p_contacto_nombre), v_contacto_tel);

    if p_modalidad in ('capitanes', 'jugadores') then
        insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
        values (v_reserva_id, v_me, 'organizador', 'aceptado');
    end if;

    return json_build_object(
        'ok', true,
        'reserva_id', v_reserva_id,
        'cargo_servicio', v_cargo,
        'total_jugador', v_precio_total + v_cargo
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancha_del_partido(p_match_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_match public.matches;
    v_mi_rol text;
    v_capitan uuid;
    v_estado text;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_match from public.matches where id = p_match_id;
    if v_match is null or v_match.club_local_id is null then
        return json_build_object('ok', true, 'aplica', false);
    end if;

    select cm.rol into v_mi_rol
      from public.club_members cm
     where cm.club_id = v_match.club_local_id and cm.user_id = v_me;

    if v_match.reserva_id is not null then
        select estado into v_estado from public.reservas where id = v_match.reserva_id;
    end if;

    v_capitan := public.capitan_del_club(v_match.club_visitante_id);

    return json_build_object(
        'ok', true,
        'aplica', true,
        'puedo_reservar', coalesce(v_mi_rol in ('admin', 'capitan'), false)
            and v_match.estado in ('abierto', 'lleno')
            and coalesce(v_estado, 'ninguna') not in ('armando', 'procesando', 'confirmada'),
        'reserva_id', case when v_estado in ('armando','procesando','confirmada')
                           then v_match.reserva_id else null end,
        'puedo_ver_reserva', (v_match.reserva_id is not null and exists (
            select 1 from public.reservas r
             where r.id = v_match.reserva_id
               and (r.organizador_id = v_me or public.es_participante_de_reserva(r.id, v_me)))),
        'reserva_estado', v_estado,
        'capitan_rival', v_capitan,
        'capitan_rival_username', (select username from public.profiles where id = v_capitan),
        'club_rival', (select nombre from public.clubs where id = v_match.club_visitante_id),
        'hora_partido', v_match.hora
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancha_del_desafio(p_challenge_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_ch public.club_challenges;
    v_match public.matches;
    v_rol_local text;
    v_rol_visita text;
    v_prop record;
    v_res record;
    v_capitan uuid;
    v_mitad integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_ch from public.club_challenges where id = p_challenge_id;
    if v_ch is null then
        return json_build_object('ok', false, 'reason', 'Ese desafío no existe');
    end if;

    select rol into v_rol_local from public.club_members
     where club_id = v_ch.club_retador_id and user_id = v_me;
    select rol into v_rol_visita from public.club_members
     where club_id = v_ch.club_retado_id and user_id = v_me;
    if v_rol_local is null and v_rol_visita is null then
        return json_build_object('ok', false, 'reason', 'No eres de ninguno de los dos clubes');
    end if;

    if v_ch.match_id is not null then
        select * into v_match from public.matches where id = v_ch.match_id;
    end if;

    -- La cancha elegida: la de la propuesta aprobada o, si no hay, la de la
    -- pendiente.
    select p.id as propuesta_id, p.estado, p.fecha, p.created_at,
           k.id as cancha_id, k.nombre as cancha_nombre, k.tipo as cancha_tipo,
           c.id as complejo_id, c.nombre as complejo_nombre, c.direccion, c.comuna
      into v_prop
      from public.club_challenge_proposals p
      join public.canchas_reservables k on k.id = p.cancha_reservable_id
      join public.complejos c on c.id = k.complejo_id
     where p.challenge_id = p_challenge_id
       and p.estado in ('aprobada', 'pendiente')
     order by (p.estado = 'aprobada') desc, p.created_at desc
     limit 1;

    -- Corre siempre, aunque no haya reserva: un `record` que nunca recibió un
    -- `select into` revienta al leerlo, y sin filas queda en nulos.
    select r.id, r.estado, r.fecha, to_char(r.hora_inicio, 'HH24:MI') as hora,
               r.precio_total, r.cargo_servicio, r.total_jugador, r.cancelacion_estado,
               k.nombre as cancha_nombre, c.nombre as complejo_nombre, c.id as complejo_id,
               exists (select 1 from public.reserva_participantes rp
                        where rp.reserva_id = r.id and rp.rol = 'organizador' and rp.autorizado_at is not null) as pago_local,
               exists (select 1 from public.reserva_participantes rp
                        where rp.reserva_id = r.id and rp.rol = 'capitan' and rp.autorizado_at is not null) as pago_rival,
               (select rp.user_id from public.reserva_participantes rp
                 where rp.reserva_id = r.id and rp.rol = 'capitan' limit 1) as capitan_rival,
               public.plazo_de_la_reserva_del_desafio(r.id) as plazo_at
          into v_res
          from public.reservas r
          join public.canchas_reservables k on k.id = r.cancha_id
          join public.complejos c on c.id = k.complejo_id
         where r.id = v_match.reserva_id;

    v_capitan := coalesce(v_res.capitan_rival, public.capitan_del_club(v_ch.club_retado_id));
    -- La mitad de lo que paga el jugador (cancha más cargo): es el monto que
    -- `autorizar_cobro_reserva` espera de cada capitán.
    v_mitad := case when v_res.id is not null then ceil(v_res.total_jugador::numeric / 2)::integer end;

    return json_build_object(
        'ok', true,
        'estado_desafio', v_ch.estado,
        'soy_local', coalesce(v_rol_local in ('admin', 'capitan'), false),
        'soy_visitante', v_rol_visita is not null,
        'club_local', (select json_build_object('id', id, 'nombre', nombre) from public.clubs where id = v_ch.club_retador_id),
        'club_visitante', (select json_build_object('id', id, 'nombre', nombre) from public.clubs where id = v_ch.club_retado_id),
        'modalidad', v_ch.modalidad,
        'match_id', v_match.id,
        'match_estado', v_match.estado,
        'hora_partido', v_match.hora,
        -- Elegir cancha es de la negociación, y la propuesta la envía un
        -- administrador; reservar es del partido publicado, y también puede
        -- el capitán.
        'puedo_elegir', coalesce(v_rol_local = 'admin', false)
            and v_ch.estado = 'negociacion',
        'puedo_reservar', coalesce(v_rol_local in ('admin', 'capitan'), false)
            and v_match.id is not null and v_match.estado in ('abierto', 'lleno')
            and coalesce(v_res.estado, 'ninguna') not in ('armando', 'procesando', 'confirmada'),
        'puedo_ver_reserva', (v_match.reserva_id is not null and exists (
            select 1 from public.reservas r
             where r.id = v_match.reserva_id
               and (r.organizador_id = v_me or public.es_participante_de_reserva(r.id, v_me)))),
        'rival_sin_capitan', public.capitan_del_club(v_ch.club_retado_id) is null,
        'capitan_rival_username', (select username from public.profiles where id = v_capitan),
        'soy_capitan_rival', coalesce(v_capitan = v_me, false),
        'cancha_elegida', case when v_prop.cancha_id is null then null else json_build_object(
            'propuesta_id', v_prop.propuesta_id,
            'propuesta_estado', v_prop.estado,
            'fecha', v_prop.fecha,
            'verificada_at', v_prop.created_at,
            'cancha_id', v_prop.cancha_id,
            'cancha_nombre', v_prop.cancha_nombre,
            'cancha_tipo', v_prop.cancha_tipo,
            'complejo_id', v_prop.complejo_id,
            'complejo_nombre', v_prop.complejo_nombre,
            'direccion', v_prop.direccion,
            'comuna', v_prop.comuna) end,
        'reserva', case when v_res.id is null then null else json_build_object(
            'id', v_res.id,
            'estado', v_res.estado,
            'fecha', v_res.fecha,
            'hora', v_res.hora,
            'precio_total', v_res.precio_total,
            'cargo_servicio', v_res.cargo_servicio,
            'total_jugador', v_res.total_jugador,
            'mitad', v_mitad,
            'cancha_nombre', v_res.cancha_nombre,
            'complejo_nombre', v_res.complejo_nombre,
            'complejo_id', v_res.complejo_id,
            'pago_local', v_res.pago_local,
            'pago_rival', v_res.pago_rival,
            'plazo_at', v_res.plazo_at,
            'cancelacion_estado', v_res.cancelacion_estado) end
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.join_club_match(p_match_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me      uuid := auth.uid();
    v_match   public.matches;
    v_club    uuid;
    v_ya      public.attendees;
    v_ocupados integer;
    v_estado  text;
    v_origen  text;
    v_solo_yo boolean;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    -- El bloqueo va primero: todo lo que sigue —contar y escribir—
    -- ocurre con la fila del partido tomada.
    select * into v_match from public.matches where id = p_match_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'Partido no existe');
    end if;
    if v_match.challenge_proposal_id is null then
        return json_build_object('ok', false,
            'reason', 'Este no es un partido entre clubes');
    end if;
    if v_match.estado <> 'abierto' and v_match.estado <> 'lleno' then
        return json_build_object('ok', false, 'reason', 'Este partido ya no acepta jugadores');
    end if;
    if v_match.hora <= now() then
        return json_build_object('ok', false, 'reason', 'Este partido ya comenzó');
    end if;

    v_club := public.mi_club_en_partido(p_match_id, v_me);
    if v_club is null then
        return json_build_object('ok', false,
            'reason', 'Solo pueden inscribirse los integrantes de los dos clubes');
    end if;

    -- Reintento: si ya hay fila, se devuelve tal cual. Volver a pulsar
    -- no crea una segunda ni cambia de estado.
    select * into v_ya from public.attendees
     where id_partido = p_match_id and id_jugador = v_me;
    if found then
        return json_build_object('ok', true, 'already', true, 'estado', v_ya.estado);
    end if;

    -- Nadie se confirma a sí mismo, pero el único administrador no tiene quién
    -- lo confirme: entra directo, con el mismo tope de cupos.
    v_solo_yo := exists (select 1 from public.club_members cm
                          where cm.club_id = v_club and cm.user_id = v_me and cm.rol = 'admin')
             and not exists (select 1 from public.club_members cm
                              where cm.club_id = v_club and cm.user_id <> v_me and cm.rol = 'admin');

    if v_match.metodo_inscripcion = 'seleccion_admin' and not v_solo_yo then
        -- Postular no reserva cupo: el límite se aplica al confirmar.
        v_estado := 'pendiente';
        v_origen := 'postulacion';
    else
        v_ocupados := public.cupos_ocupados_club(p_match_id, v_club);
        if v_ocupados >= v_match.cupos_por_club then
            return json_build_object('ok', false,
                'reason', format('Tu club ya llenó sus %s cupos', v_match.cupos_por_club));
        end if;
        v_estado := 'inscrito';
        v_origen := case when v_match.metodo_inscripcion = 'seleccion_admin'
                         then 'postulacion_aprobada' else 'orden_llegada' end;
    end if;

    insert into public.attendees (id_partido, id_jugador, estado, club_id, origen)
    values (p_match_id, v_me, v_estado, v_club, v_origen);

    if v_estado = 'inscrito' then
        update public.matches
           set cupos_disponibles = greatest(cupos_disponibles - 1, 0),
               estado = case when cupos_disponibles - 1 <= 0 then 'lleno' else estado end
         where id = p_match_id;
    else
        -- Aviso a los administradores del club DEL POSTULANTE: son los
        -- que deciden, y el club rival no tiene nada que hacer aquí.
        insert into public.notifications (user_id, type, title, body, data)
        select cm.user_id, 'join_request',
               'Nueva postulación para el partido de clubes',
               coalesce(v_match.titulo, 'Partido de clubes'),
               jsonb_build_object('matchId', p_match_id, 'playerId', v_me)
          from public.club_members cm
         where cm.club_id = v_club and cm.rol = 'admin' and cm.user_id <> v_me;
    end if;

    return json_build_object('ok', true, 'estado', v_estado, 'clubId', v_club);
end;
$function$;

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
      -- Pidió entrar a un club que administro: tengo que ver a quién acepto.
      select 1 from public.club_join_requests s
        join public.club_members mio on mio.club_id = s.club_id
       where s.user_id = p_otro and s.status = 'pending' and s.tipo = 'solicitud'
         and mio.user_id = auth.uid() and mio.rol = 'admin'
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
          left join public.profiles p on p.id = ld.other_id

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

drop index if exists public.recinto_mandatos_uidx;
create unique index recinto_mandatos_uidx
  on public.recinto_mandatos (complejo_id, version, aceptado_por, titular_rut);

CREATE OR REPLACE FUNCTION public.recinto_con_mandato(p_complejo_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
      from public.recinto_mandatos m
      join public.mandato_versiones v on v.version = m.version
      join public.complejo_admins a on a.complejo_id = m.complejo_id
                                   and a.user_id = m.aceptado_por and a.rol = 'dueño'
      join public.recinto_datos_pago d on d.complejo_id = m.complejo_id and d.rut = m.titular_rut
     where m.complejo_id = p_complejo_id
       and v.exigible_desde >= (
         select max(x.exigible_desde) from public.mandato_versiones x
          where x.exigible_desde <= (now() at time zone 'America/Santiago')::date));
$function$;

CREATE OR REPLACE FUNCTION public.admin_datos_pago(p_complejo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_v public.mandato_versiones; v_out jsonb; v_acepto timestamptz;
begin
  perform public._exigir_dueno(p_complejo_id);
  perform public._exigir_dos_pasos();
  select * into v_v from public.mandato_versiones order by exigible_desde desc limit 1;
  select max(m.aceptado_at) into v_acepto
    from public.recinto_mandatos m
    join public.complejo_admins a on a.complejo_id = m.complejo_id and a.user_id = m.aceptado_por and a.rol = 'dueño'
    join public.recinto_datos_pago d on d.complejo_id = m.complejo_id and d.rut = m.titular_rut
   where m.complejo_id = p_complejo_id and m.version = v_v.version;
  select jsonb_build_object('rut', d.rut, 'razon_social', d.razon_social, 'correo', d.correo,
           'banco', d.banco, 'tipo_cuenta', d.tipo_cuenta, 'numero_cuenta', d.numero_cuenta,
           'telefono_pagos', d.telefono_pagos, 'cuenta_confirmada', d.cuenta_confirmada)
    into v_out from public.recinto_datos_pago d
   where d.complejo_id = p_complejo_id and d.numero_cuenta is not null;
  return public.admin_estado_pago(p_complejo_id) || jsonb_build_object(
    'datos', v_out,
    'mandato', jsonb_build_object('version', v_v.version, 'texto', v_v.texto,
                                  'exigible_desde', v_v.exigible_desde, 'aceptado_at', v_acepto),
    'ejemplo', jsonb_build_object('precio', 30000,
                                  'descuento', public.calcular_descuento_pasarela(30000),
                                  'neto', 30000 - public.calcular_descuento_pasarela(30000)));
end $function$;

commit;

notify pgrst, 'reload schema';

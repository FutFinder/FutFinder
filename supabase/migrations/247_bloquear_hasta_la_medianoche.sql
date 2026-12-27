-- =============================================================
-- FutFinder — 247: 00:00 como término es la medianoche (24:00).
--
-- `crear_reserva` guarda `hora_fin` '00:00' en el último bloque de una cancha
-- que cierra a las 24:00, y tres funciones del recinto lo leían como una hora
-- ANTERIOR al inicio:
--   · no se podía bloquear un rango que terminara a medianoche;
--   · se podía bloquear encima de una reserva confirmada de 23:00 a 00:00;
--   · el calendario del recinto la mostraba «libre».
-- El bloqueo se guarda con '24:00' (la restricción exige fin > inicio).
-- Arnés: supabase/tests/247_*.
-- =============================================================

CREATE OR REPLACE FUNCTION public.admin_crear_bloqueo(p_cancha_id uuid, p_fecha date, p_hora_inicio time without time zone, p_hora_fin time without time zone, p_motivo text DEFAULT NULL::text, p_tipo text DEFAULT 'cerrado'::text, p_contacto_nombre text DEFAULT NULL::text, p_contacto_telefono text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_id uuid;
    v_tel text;
    v_nombre text;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    if not public.es_admin_cancha(p_cancha_id) then
        raise exception 'No administras esta cancha';
    end if;
    -- 247: como término, 00:00 es la medianoche con la que acaba el día.
    if p_hora_fin = time '00:00' then
        p_hora_fin := time '24:00';
    end if;
    if p_hora_fin <= p_hora_inicio then
        raise exception 'La hora de término tiene que ser posterior a la de inicio';
    end if;
    if coalesce(p_tipo, 'cerrado') not in ('cerrado', 'externo') then
        raise exception 'Motivo inválido';
    end if;

    if exists (
        select 1 from public.reservas r
         where r.cancha_id = p_cancha_id
           and r.fecha = p_fecha
           and r.estado = 'confirmada'
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, p_hora_inicio, p_hora_fin)
    ) then
        raise exception 'Ese horario tiene una reserva confirmada: cancélala antes de bloquearlo';
    end if;

    -- El contacto solo se guarda en un arriendo por fuera; si viene con
    -- una mantención se descarta en silencio, que es más amable que
    -- rechazar el bloqueo entero por un campo que la pantalla no debería
    -- haber mandado.
    if coalesce(p_tipo, 'cerrado') = 'externo' then
        v_nombre := nullif(trim(coalesce(p_contacto_nombre, '')), '');
        if p_contacto_telefono is not null and length(trim(p_contacto_telefono)) > 0 then
            v_tel := public.normaliza_telefono_cl(p_contacto_telefono);
            if v_tel is null then
                raise exception 'Revisa el teléfono: son 9 dígitos y parte con 9';
            end if;
        end if;
    end if;

    insert into public.cancha_bloqueos
        (cancha_id, fecha, hora_inicio, hora_fin, motivo, creado_por,
         tipo, contacto_nombre, contacto_telefono)
    values
        (p_cancha_id, p_fecha, p_hora_inicio, p_hora_fin, nullif(trim(p_motivo), ''), auth.uid(),
         coalesce(p_tipo, 'cerrado'), v_nombre, v_tel)
    returning id into v_id;

    return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_actualizar_bloqueo(p_bloqueo_id uuid, p_fecha date DEFAULT NULL::date, p_hora_inicio time without time zone DEFAULT NULL::time without time zone, p_hora_fin time without time zone DEFAULT NULL::time without time zone, p_motivo text DEFAULT NULL::text, p_tipo text DEFAULT NULL::text, p_contacto_nombre text DEFAULT NULL::text, p_contacto_telefono text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_b public.cancha_bloqueos;
    v_fecha date;
    v_desde time;
    v_hasta time;
    v_tipo text;
    v_nombre text;
    v_tel text;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;

    select * into v_b from public.cancha_bloqueos where id = p_bloqueo_id;
    if v_b is null or not public.es_admin_cancha(v_b.cancha_id) then
        raise exception 'No administras este bloqueo';
    end if;

    v_fecha := coalesce(p_fecha, v_b.fecha);
    v_desde := coalesce(p_hora_inicio, v_b.hora_inicio);
    v_hasta := coalesce(p_hora_fin, v_b.hora_fin);
    v_tipo  := coalesce(p_tipo, v_b.tipo);

    -- 247: como término, 00:00 es la medianoche con la que acaba el día.
    if v_hasta = time '00:00' then
        v_hasta := time '24:00';
    end if;
    if v_hasta <= v_desde then
        raise exception 'La hora de término tiene que ser posterior a la de inicio';
    end if;
    if v_tipo not in ('cerrado', 'externo') then
        raise exception 'Motivo inválido';
    end if;

    if exists (
        select 1 from public.reservas r
         where r.cancha_id = v_b.cancha_id
           and r.fecha = v_fecha
           and r.estado = 'confirmada'
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, v_desde, v_hasta)
    ) then
        raise exception 'Ese horario tiene una reserva confirmada: cancélala antes de bloquearlo';
    end if;

    if v_tipo = 'externo' then
        v_nombre := case when p_contacto_nombre is null then v_b.contacto_nombre
                         else nullif(trim(p_contacto_nombre), '') end;
        if p_contacto_telefono is null then
            v_tel := v_b.contacto_telefono;
        elsif length(trim(p_contacto_telefono)) = 0 then
            v_tel := null;
        else
            v_tel := public.normaliza_telefono_cl(p_contacto_telefono);
            if v_tel is null then
                raise exception 'Revisa el teléfono: son 9 dígitos y parte con 9';
            end if;
        end if;
    else
        v_nombre := null;
        v_tel := null;
    end if;

    update public.cancha_bloqueos set
        fecha       = v_fecha,
        hora_inicio = v_desde,
        hora_fin    = v_hasta,
        motivo      = case when p_motivo is null then motivo
                           else nullif(trim(p_motivo), '') end,
        tipo        = v_tipo,
        contacto_nombre   = v_nombre,
        contacto_telefono = v_tel
     where id = p_bloqueo_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_calendario_cancha(p_cancha_id uuid, p_fecha date)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_cancha public.canchas_reservables;
    v_dow integer;
    v_slot_min integer;
    v_slots json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    if not public.es_admin_cancha(p_cancha_id) then
        raise exception 'No administras esta cancha';
    end if;

    select * into v_cancha from public.canchas_reservables where id = p_cancha_id;
    if v_cancha is null then
        return json_build_object('ok', false, 'reason', 'Cancha no existe');
    end if;

    v_dow := extract(dow from p_fecha)::integer;
    v_slot_min := v_cancha.duracion_slot_min;

    select coalesce(json_agg(s order by s.hora_inicio), '[]'::json)
      into v_slots
      from (
          select to_char(g.hora_inicio, 'HH24:MI') as hora_inicio,
                 to_char(g.hora_fin, 'HH24:MI')    as hora_fin,
                 -- Mismo precio que ve el jugador, resuelto por la misma
                 -- función: si el recinto viera otro número, el problema
                 -- sería del recinto y del soporte, no del jugador.
                 public.precio_de_bloque(p_cancha_id, p_fecha, g.hora_inicio) as precio,
                 case
                     when bl.id is not null then 'bloqueada'
                     when res.id is not null then 'reservada'
                     else 'libre'
                 end as estado,
                 case when bl.id is null then null else json_build_object(
                     'id', bl.id, 'motivo', bl.motivo, 'tipo', bl.tipo,
                     'contacto_nombre', bl.contacto_nombre,
                     'contacto_telefono', bl.contacto_telefono,
                     'hora_inicio', to_char(bl.hora_inicio, 'HH24:MI'),
                     'hora_fin', to_char(bl.hora_fin, 'HH24:MI')
                 ) end as bloqueo,
                 case when res.id is null then null else json_build_object(
                     'id', res.id, 'estado', res.estado,
                     'modalidad', res.modalidad, 'medio_pago', res.medio_pago,
                     'precio_total', res.precio_total,
                     'organizador_username', res.username,
                     'organizador_foto_url', res.foto_url,
                     'contacto_nombre', res.contacto_nombre,
                     'contacto_telefono', res.contacto_telefono
                 ) end as reserva,
                 -- Grupos que están juntando la plata sobre este bloque.
                 -- NO lo ocupan: el bloque sigue 'libre'.
                 (select count(*)
                    from public.reservas r2
                   where r2.cancha_id = p_cancha_id
                     and r2.fecha = p_fecha
                     and r2.estado in ('armando', 'procesando')
                     and public.tramos_se_cruzan(r2.hora_inicio, r2.hora_fin,
                                                 g.hora_inicio, g.hora_fin)) as grupos_en_curso
            from (
                select h as hora_inicio,
                       (h + (v_slot_min || ' minutes')::interval)::time as hora_fin
                  from (
                      select generate_series(
                                 (p_fecha + hr.hora_apertura)::timestamp,
                                 (p_fecha + hr.hora_cierre)::timestamp - (v_slot_min || ' minutes')::interval,
                                 (v_slot_min || ' minutes')::interval
                             )::time as h
                        from public.cancha_horario_reglas hr
                       where hr.cancha_id = p_cancha_id
                         and hr.dia_semana = v_dow
                  ) gen
            ) g
            left join lateral (
                select b.id, b.motivo, b.tipo, b.contacto_nombre, b.contacto_telefono,
                       b.hora_inicio, b.hora_fin
                  from public.cancha_bloqueos b
                 where b.cancha_id = p_cancha_id
                   and b.fecha = p_fecha
                   and g.hora_inicio < b.hora_fin
                   and (case when g.hora_fin <= g.hora_inicio then time '24:00' else g.hora_fin end) > b.hora_inicio
                 limit 1
            ) bl on true
            left join lateral (
                select r.id, r.estado, r.modalidad, r.medio_pago, r.precio_total,
                       p.username, p.foto_url,
                       case when public.contacto_visible(r.id) then ct.nombre end   as contacto_nombre,
                       case when public.contacto_visible(r.id) then ct.telefono end as contacto_telefono
                  from public.reservas r
                  join public.profiles p on p.id = r.organizador_id
                  left join public.reserva_contacto ct on ct.reserva_id = r.id
                 where r.cancha_id = p_cancha_id
                   and r.fecha = p_fecha
                   and r.estado = 'confirmada'
                   and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, g.hora_inicio, g.hora_fin)
                 limit 1
            ) res on true
      ) s;

    return json_build_object(
        'ok', true,
        'cancha_id', p_cancha_id,
        'cancha_nombre', v_cancha.nombre,
        'duracion_slot_min', v_slot_min,
        'activa', v_cancha.activa,
        'fecha', to_char(p_fecha, 'YYYY-MM-DD'),
        'slots', v_slots
    );
end;
$function$;

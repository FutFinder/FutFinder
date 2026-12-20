-- =============================================================
-- 226. UNA CANCHA NO SE RESERVA DOS VECES (auditoría 2026-12-20)
--
-- Dos caminos terminaban en dos grupos para la misma cancha a la misma hora:
--   · El recinto bloquea la hora (o anota un arriendo externo) mientras una
--     reserva está «armando»: ninguna función de confirmación volvía a mirar
--     los bloqueos.
--   · El recinto cambia la duración del bloque o la hora de apertura: la
--     grilla se desplaza y «ocupado» comparaba sólo la MISMA hora de inicio,
--     así que una reserva de 19:00 a 20:00 no estorbaba a una de 19:30.
--
-- Se cierra en la tabla (un disparador sirve para los cuatro caminos que
-- confirman) y la disponibilidad pasa a comparar tramos.
-- El cliente no cambia: ya muestra el mensaje del error.
--
-- ANTES DE APLICAR, comprobar que no haya cruces ya confirmados:
--   select a.id, b.id from public.reservas a join public.reservas b
--     on a.cancha_id = b.cancha_id and a.fecha = b.fecha and a.id < b.id
--    and a.estado = 'confirmada' and b.estado = 'confirmada'
--    and a.hora_inicio < b.hora_fin and b.hora_inicio < a.hora_fin;
--
-- Idempotente.
-- =============================================================

create or replace function public.tramos_se_cruzan(
    a_ini time, a_fin time, b_ini time, b_fin time
)
returns boolean
language sql
immutable
set search_path = public
as $$
    -- Un término igual o anterior al inicio es «hasta la medianoche».
    select a_ini < (case when b_fin <= b_ini then time '24:00' else b_fin end)
       and b_ini < (case when a_fin <= a_ini then time '24:00' else a_fin end);
$$;

revoke all on function public.tramos_se_cruzan(time, time, time, time) from public, anon;
grant execute on function public.tramos_se_cruzan(time, time, time, time) to authenticated;

create or replace function public.tg_reserva_no_se_cruza()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- Sólo importa el momento de CONFIRMAR: al crear ya mira `crear_reserva`.
    if new.estado <> 'confirmada' then
        return new;
    end if;
    if tg_op = 'UPDATE' and old.estado = 'confirmada' then
        return new;
    end if;

    -- Y una hora que ya empezó no se confirma: en los minutos que tarda el
    -- cron, el último del grupo podía pagar un partido en curso, que ya no se
    -- puede cancelar. Sólo al pasar de «armando», no al cargar historial.
    if tg_op = 'UPDATE' and public.inicio_de_reserva(new.fecha, new.hora_inicio) <= now() then
        raise exception 'Esa hora ya empezó' using errcode = 'check_violation';
    end if;

    -- Candado por cancha y día: los de las funciones van por hora de inicio
    -- y no ven a la reserva que empieza media hora después.
    perform pg_advisory_xact_lock(hashtextextended('cancha_dia:' || new.cancha_id::text || '|' || new.fecha::text, 0));

    if exists (
        select 1 from public.reservas r
         where r.cancha_id = new.cancha_id
           and r.fecha = new.fecha
           and r.estado = 'confirmada'
           and r.id <> new.id
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, new.hora_inicio, new.hora_fin)
    ) then
        raise exception 'Otro grupo tomó esa hora' using errcode = 'check_violation';
    end if;

    if public.slot_bloqueado(new.cancha_id, new.fecha, new.hora_inicio, new.hora_fin) then
        raise exception 'El recinto ya no tiene disponible esa hora' using errcode = 'check_violation';
    end if;

    return new;
end;
$$;

revoke all on function public.tg_reserva_no_se_cruza() from public, anon, authenticated;

drop trigger if exists trg_reserva_no_se_cruza on public.reservas;
create trigger trg_reserva_no_se_cruza
    before insert or update of estado on public.reservas
    for each row execute function public.tg_reserva_no_se_cruza();

CREATE OR REPLACE FUNCTION public.get_disponibilidad_cancha(p_cancha_id uuid, p_fecha date)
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
    select * into v_cancha from public.canchas_reservables where id = p_cancha_id;
    if v_cancha is null then
        return json_build_object('ok', false, 'reason', 'Cancha no existe');
    end if;
    if not v_cancha.activa then
        return json_build_object('ok', false, 'reason', 'Cancha no disponible');
    end if;
    -- Recinto no publicado: no se puede reservar (migración 65). Va acá
    -- y no solo en la policy porque esta función es `security definer` y
    -- por lo tanto se salta la RLS.
    if not exists (
        select 1 from public.complejos c
         where c.id = v_cancha.complejo_id and c.publicado
    ) then
        return json_build_object('ok', false, 'reason', 'Cancha no disponible');
    end if;

    v_dow := extract(dow from p_fecha)::integer;
    v_slot_min := v_cancha.duracion_slot_min;

    select coalesce(json_agg(json_build_object(
               'hora_inicio', to_char(s.hora_inicio, 'HH24:MI'),
               'hora_fin', to_char(s.hora_inicio + (v_slot_min || ' minutes')::interval, 'HH24:MI'),
               -- Precio del bloque (migración 64).
               'precio', public.precio_de_bloque(p_cancha_id, p_fecha, s.hora_inicio),
               -- NUEVO EN LA 97: si la hora ya pasó. No rompe la regla de
               -- privacidad —el reloj no es información de nadie— y es lo
               -- único que le permite a la pantalla no llamar «Reservada»
               -- a media jornada que nadie tomó.
               'pasada', public.inicio_de_reserva(p_fecha, s.hora_inicio) <= now(),
               -- Un bloque que YA EMPEZÓ no se ofrece (migración 84). Se
               -- compara con `inicio_de_reserva`, que resuelve el huso de
               -- Chile; con `current_date` volvería el error de la 70.
               'disponible', public.inicio_de_reserva(p_fecha, s.hora_inicio) > now()
               and not exists (
                   select 1 from public.reservas r
                    where r.cancha_id = p_cancha_id
                      and r.fecha = p_fecha
                      and r.estado = 'confirmada'
                      and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin,
                            s.hora_inicio, (s.hora_inicio + (v_slot_min || ' minutes')::interval)::time)
               )
               and not public.slot_bloqueado(
                   p_cancha_id, p_fecha, s.hora_inicio,
                   s.hora_inicio + (v_slot_min || ' minutes')::interval
               )
           ) order by s.hora_inicio), '[]'::json)
      into v_slots
      from (
          select generate_series(
                     (p_fecha + r.hora_apertura)::timestamp,
                     (p_fecha + r.hora_cierre)::timestamp - (v_slot_min || ' minutes')::interval,
                     (v_slot_min || ' minutes')::interval
                 )::time as hora_inicio
            from public.cancha_horario_reglas r
           where r.cancha_id = p_cancha_id
             and r.dia_semana = v_dow
      ) s;

    return json_build_object('ok', true, 'slots', v_slots);
end;
$function$;

CREATE OR REPLACE FUNCTION public.complejos_libres_en(p_fecha date DEFAULT NULL::date, p_hora time without time zone DEFAULT NULL::time without time zone, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, nombre text, descripcion text, direccion text, comuna text, region text, latitud numeric, longitud numeric, foto_url text, verificado_futfinder boolean, rating_avg numeric, rating_count integer, tipos text[], canchas_activas integer, desde integer, proxima_hora_libre text, distancia_km numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_hoy date := (now() at time zone 'America/Santiago')::date;
    v_dia date;
    v_dow integer;
    v_q text := nullif(trim(coalesce(p_query, '')), '');
begin
    v_dia := case
        when p_fecha is null or p_fecha < v_hoy or p_fecha > v_hoy + 30 then v_hoy
        else p_fecha
    end;
    v_dow := extract(dow from v_dia)::integer;

    return query
    with publicados as (
        select c.*
          from public.complejos c
         where c.publicado
           and (v_q is null
                or public.sin_tildes(c.nombre) ilike '%' || public.sin_tildes(v_q) || '%'
                or public.sin_tildes(coalesce(c.comuna, '')) ilike '%' || public.sin_tildes(v_q) || '%')
    ),
    canchas as (
        select k.*
          from public.canchas_reservables k
          join publicados p on p.id = k.complejo_id
         where k.activa
    ),
    bloques as (
        select k.complejo_id,
               k.id as cancha_id,
               g.hora_inicio,
               (g.hora_inicio + (k.duracion_slot_min || ' minutes')::interval)::time as hora_fin
          from canchas k
          join public.cancha_horario_reglas hr
            on hr.cancha_id = k.id and hr.dia_semana = v_dow
          cross join lateral (
              select generate_series(
                         (v_dia + hr.hora_apertura)::timestamp,
                         (v_dia + hr.hora_cierre)::timestamp
                           - (k.duracion_slot_min || ' minutes')::interval,
                         (k.duracion_slot_min || ' minutes')::interval
                     )::time as hora_inicio
          ) g
    ),
    libres as (
        select b.complejo_id, min(b.hora_inicio) as hora
          from bloques b
         where (p_hora is null or b.hora_inicio = p_hora)
           and public.inicio_de_reserva(v_dia, b.hora_inicio) > now()
           and not exists (
               select 1 from public.reservas r
                where r.cancha_id = b.cancha_id
                  and r.fecha = v_dia
                  and r.estado = 'confirmada'
                  and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, b.hora_inicio, b.hora_fin)
           )
           and not public.slot_bloqueado(b.cancha_id, v_dia, b.hora_inicio, b.hora_fin)
         group by b.complejo_id
    ),
    precios as (
        select k.complejo_id,
               min(least(
                   k.precio_hora,
                   coalesce((select min(t.precio) from public.cancha_tarifas t where t.cancha_id = k.id),
                            k.precio_hora)
               ))::integer as desde,
               array_agg(distinct k.tipo) as tipos,
               count(*)::integer as activas
          from canchas k
         group by k.complejo_id
    )
    select p.id,
           p.nombre,
           p.descripcion,
           p.direccion,
           p.comuna,
           p.region,
           p.latitud,
           p.longitud,
           p.foto_url,
           p.verificado_futfinder,
           p.rating_avg,
           p.rating_count,
           coalesce(pr.tipos, array[]::text[]),
           coalesce(pr.activas, 0),
           pr.desde,
           to_char(l.hora, 'HH24:MI'),
           public.distancia_km(p_lat, p_lng, p.latitud, p.longitud)
      from publicados p
      join libres l on l.complejo_id = p.id
      left join precios pr on pr.complejo_id = p.id
     order by
       public.distancia_km(p_lat, p_lng, p.latitud, p.longitud) nulls last,
       l.hora,
       p.nombre
     limit greatest(1, least(coalesce(p_limit, 50), 100));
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

    -- Una hora que ya empezó no se reserva (migración 84). Va ANTES de
    -- calcular precios y cargos: si ya pasó, no hay nada que cobrar.
    if public.inicio_de_reserva(p_fecha, p_hora_inicio) <= now() then
        return json_build_object('ok', false, 'reason', 'Esa hora ya pasó. Elige otra.');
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

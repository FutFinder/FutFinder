-- =============================================================
-- 230. NO SE RESERVA EN UN RECINTO DESPUBLICADO
--
-- La 228 y la 229 impiden confirmar y cobrar una reserva sobre una cancha
-- apagada (`canchas_reservables.activa`) o un recinto despublicado
-- (`complejos.publicado`). Crearla miraba `activa` pero no `publicado`: un
-- jugador con el id de una cancha (un enlace viejo, una pantalla abierta)
-- podía crear una reserva en un recinto que ya no se ofrece. No se llegaba a
-- confirmar ni a cobrar, pero quedaba una reserva «armando» con invitaciones
-- y avisos que no iban a ninguna parte.
--
-- Caminos que CREAN una reserva (comprobado en producción el 2026-12-21
-- buscando `insert into public.reservas` en `pg_proc`, y que nadie más que
-- `postgres` y `service_role` tiene INSERT sobre la tabla):
--   1. `crear_reserva` (última versión: 226) — el único `insert`. Se le suma
--      la comprobación, con el mismo motivo que ya da con la cancha apagada
--      ('Cancha no disponible', el mismo de `get_disponibilidad_cancha`). El
--      cliente lo muestra tal cual: no hay que cambiar nada en `src/`.
--   2. `reservar_cancha_del_partido` (desafío, 99/202) — no inserta: llama a
--      `crear_reserva` y devuelve su respuesta si no es ok. Queda cubierto
--      sin tocarlo.
--   El panel del recinto no crea filas en `reservas` (sus bloqueos y
--   arriendos externos van en otras tablas), así que no hay nada que excluir.
--
-- Lo que ve el jugador para elegir ya filtra recintos despublicados:
-- `get_disponibilidad_cancha`, `complejos_libres_en` y `buscar_complejos`
-- miran `publicado` y `activa`, y la RLS de `complejos` y
-- `canchas_reservables` también. Pendiente menor, sin cambio acá:
-- `cancha_horario_reglas` se lee con `using (true)`, así que el horario de
-- una cancha apagada o de un recinto despublicado sigue siendo legible (no
-- permite reservar; sólo muestra horas de apertura). `precio_de_bloque` no
-- mira ninguno de los dos, pero sólo calcula un precio.
--
-- El cuerpo parte de lo desplegado (comparado normalizado contra producción
-- el 2026-12-21: idéntico a la 226) y sólo suma la comprobación. Mismos
-- `security definer`, `search_path`, `revoke` y `grant`.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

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
    -- 230: tampoco en un recinto despublicado. Mismo motivo que da
    -- `get_disponibilidad_cancha` (y que el jugador ve tal cual): la RLS ya
    -- esconde el recinto, pero esta función es `security definer` y se la
    -- salta. Confirmar y cobrar ya lo miraban (228, 229).
    if not exists (
        select 1 from public.complejos c
         where c.id = v_cancha.complejo_id and c.publicado
    ) then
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

revoke all on function public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])
    from public, anon;
grant execute on function public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])
    to authenticated;

-- 270. Cuatro reglas de dinero de las reservas que sólo miraba la app.
--
-- 1. Cancelar el partido de clubes respeta el plazo de 12 horas de la cancha.
-- 2. Se reserva sólo un bloque que la cancha ofrece, hasta 180 días.
-- 3. Quien rechazó la invitación no paga, y se le puede volver a invitar.
-- 4. A nombre de dos clubes reserva sólo quien dirige el local de su partido.
--
-- Parte de los cuerpos desplegados en producción (iguales a los de la base
-- local, comparados por huella el 2026-12-28).
--
-- Regresión: supabase/tests/270_reglas_de_dinero_de_las_reservas_test.sql

-- El MISMO `generate_series` de `get_disponibilidad_cancha`: si uno cambia,
-- cambia el otro. Compara la fecha entera para que un bloque que pasa la
-- medianoche no se confunda con uno de madrugada.
create or replace function public.es_bloque_de_la_cancha(p_cancha_id uuid, p_fecha date, p_hora_inicio time)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
          from public.canchas_reservables k
          join public.cancha_horario_reglas r
            on r.cancha_id = k.id
           and r.dia_semana = extract(dow from p_fecha)::integer
          cross join lateral generate_series(
                     (p_fecha + r.hora_apertura)::timestamp,
                     (p_fecha + r.hora_cierre)::timestamp - (k.duracion_slot_min || ' minutes')::interval,
                     (k.duracion_slot_min || ' minutes')::interval) as g
         where k.id = p_cancha_id
           and g = (p_fecha + p_hora_inicio)::timestamp
    );
$$;
revoke all on function public.es_bloque_de_la_cancha(uuid, date, time) from public, anon, authenticated;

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
           and m.estado = 'abierto'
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
         where c.id = v_cancha.complejo_id and c.publicado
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

CREATE OR REPLACE FUNCTION public.autorizar_cobro_reserva(p_reserva_id uuid, p_monto integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_monto_esperado integer;
    v_participante public.reserva_participantes;
    v_listos integer;
    v_necesarios integer;
    v_confirmacion json := null;
    v_pagado integer;
    v_saldo integer;
    v_uid uuid;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_monto is null or p_monto < 0 then
        return json_build_object('ok', false, 'reason', 'Monto inválido');
    end if;

    -- Con candado (214): dos toques seguidos, o dos personas a la vez, no
    -- pueden cobrar sobre la misma lectura.
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite autorizaciones');
    end if;

    -- Lo que paga el jugador es `total_jugador` (cancha más cargo).
    if v_reserva.modalidad = 'completa' then
        if v_me is distinct from v_reserva.organizador_id then
            return json_build_object('ok', false, 'reason', 'Solo el organizador paga en esta modalidad');
        end if;
        v_monto_esperado := v_reserva.total_jugador;
    elsif v_reserva.modalidad = 'capitanes' then
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me and rol in ('organizador', 'capitan');
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No eres capitán de esta reserva');
        end if;
        if v_participante.estado = 'rechazado' then
            return json_build_object('ok', false, 'reason', 'invitacion_rechazada');
        end if;
        v_monto_esperado := ceil(v_reserva.total_jugador::numeric / 2);
        v_necesarios := 2;
    else -- jugadores
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me;
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No formas parte de esta reserva');
        end if;
        -- 270: quien rechazó no paga. Su cupo pudo pasar a otra persona, y con
        -- una parte de más el grupo no se confirmaba nunca.
        if v_participante.estado = 'rechazado' then
            return json_build_object('ok', false, 'reason', 'invitacion_rechazada');
        end if;
        v_monto_esperado := v_reserva.cuota;
        v_necesarios := v_reserva.n_jugadores;
    end if;

    if p_monto <> v_monto_esperado then
        return json_build_object(
            'ok', false, 'reason', 'El monto no coincide con la cuota vigente',
            'monto_esperado', v_monto_esperado
        );
    end if;

    if v_reserva.modalidad = 'completa' then
        -- Igual que siempre: se autoriza y se cobra al confirmar.
        insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
        values (p_reserva_id, v_me, p_monto, true);
    else
        -- ── Cobrar al unirse (214) ──
        select -coalesce(sum(monto), 0)::integer into v_pagado
          from public.balance_movimientos
         where reserva_id = p_reserva_id and user_id = v_me;

        -- Ya pagó la cuota vigente: un segundo toque no cobra otra vez.
        if v_pagado >= v_monto_esperado and exists (
            select 1 from public.autorizaciones_cobro
             where reserva_id = p_reserva_id and user_id = v_me
               and vigente = true and monto = v_monto_esperado
        ) then
            return json_build_object('ok', true, 'ya_pagado', true, 'monto', p_monto,
                                     'confirmacion', null,
                                     'confirmada', v_reserva.estado = 'confirmada');
        end if;
        -- Un resto de un pago anterior (no debería quedar) se devuelve antes
        -- de cobrar de nuevo: nunca dos partes de la misma persona.
        if v_pagado > 0 then
            perform public.devolver_parte_reserva(p_reserva_id, v_me, null, null);
        end if;

        -- Si la hora ya es de otro grupo, no se cobra nada.
        if exists (
            select 1 from public.reservas r
             where r.cancha_id = v_reserva.cancha_id
               and r.fecha = v_reserva.fecha
               and r.hora_inicio = v_reserva.hora_inicio
               and r.estado = 'confirmada'
               and r.id <> v_reserva.id
        ) then
            return json_build_object('ok', false, 'reason', 'ocupado');
        end if;

        -- ── 229: ¿la cancha se sigue ofreciendo? Antes de cobrar ──
        -- Si el recinto apagó la cancha (`activa`) o se despublicó
        -- (`publicado`), el grupo ya no se puede confirmar (228). No se cobra
        -- esta parte, y el grupo se cierra ahora devolviendo lo que los demás
        -- ya pusieron, igual que la 228: dejarlo abierto sólo retiene ese
        -- dinero hasta que venza la hora. Mismo `for share` que la 228.
        perform 1
           from public.canchas_reservables k
           join public.complejos c on c.id = k.complejo_id
          where k.id = v_reserva.cancha_id and k.activa and c.publicado
            for share of k, c;
        if not found then
            for v_uid in
                select distinct user_id from public.balance_movimientos where reserva_id = p_reserva_id
            loop
                perform public.devolver_parte_reserva(
                    p_reserva_id, v_uid,
                    'La cancha ya no está disponible',
                    'El recinto dejó de ofrecer esa cancha antes de que se completara la reserva.');
            end loop;
            update public.reservas set estado = 'rechazada' where id = p_reserva_id;
            return json_build_object('ok', false, 'reason', 'cancha_no_disponible');
        end if;

        -- El saldo se mira con el candado del pagador (178): dos reservas del
        -- mismo jugador no gastan el mismo saldo a la vez.
        perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
        select coalesce(sum(monto), 0)::integer into v_saldo
          from public.balance_movimientos where user_id = v_me;
        if v_saldo < p_monto then
            return json_build_object('ok', false, 'reason', 'saldo_insuficiente',
                                     'monto_esperado', v_monto_esperado);
        end if;

        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_me, 'cobro_reserva', -p_monto, p_reserva_id);

        update public.reserva_participantes
           set estado = 'aceptado', monto_autorizado = p_monto, autorizado_at = now()
         where reserva_id = p_reserva_id and user_id = v_me;

        insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
        values (p_reserva_id, v_me, p_monto, true);
    end if;

    -- ── ¿Entró el último? ──
    -- Se cuenta lo mismo que cuenta `confirmar_reserva_interna`: quién
    -- está 'aceptado' Y tiene su parte vigente por la cuota vigente.
    if v_reserva.modalidad <> 'completa' and v_necesarios is not null then
        select count(*) into v_listos
          from public.reserva_participantes rp
         where rp.reserva_id = p_reserva_id
           and rp.estado = 'aceptado'
           and exists (
               select 1 from public.autorizaciones_cobro ac
                where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
                  and ac.vigente = true and ac.monto = v_monto_esperado
           );

        if v_listos >= v_necesarios then
            -- Savepoint: si confirmar falla, se deshace confirmar, pero la
            -- parte ya pagada queda (y se devuelve si el grupo no se cierra).
            begin
                v_confirmacion := public.confirmar_reserva_interna(p_reserva_id);
            exception when others then
                v_confirmacion := json_build_object('ok', false, 'reason', 'error_al_confirmar');
            end;
        end if;
    end if;

    return json_build_object(
        'ok', true,
        'monto', p_monto,
        'confirmacion', v_confirmacion,
        'confirmada', coalesce((v_confirmacion->>'ok')::boolean, false)
    );
end;
$function$;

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

CREATE OR REPLACE FUNCTION public.tg_partido_cancelado_suelta_la_cancha()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_reserva public.reservas;
begin
    -- 270: una cancha CONFIRMADA no se devuelve con menos de 12 horas, el mismo
    -- plazo de `cancelar_reserva`. Sin esto, cancelar el encuentro después de
    -- jugarlo les devolvía todo a los dos capitanes y el recinto no cobraba.
    -- El partido se cancela igual; lo que sigue en pie es la reserva.
    select * into v_reserva from public.reservas where id = new.reserva_id for update;
    if v_reserva.estado = 'confirmada'
       and now() > public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) - interval '12 hours' then
        insert into public.notifications (user_id, type, title, body, data)
        select distinct u.uid, 'reserva_cancelacion_rechazada', 'La cancha no se devuelve',
               'Se canceló el partido con menos de 12 horas de aviso, así que la cancha sigue reservada y el pago no se devuelve.',
               jsonb_build_object('reservaId', v_reserva.id)
          from (select v_reserva.organizador_id as uid
                union
                select rp.user_id from public.reserva_participantes rp
                 where rp.reserva_id = v_reserva.id and rp.estado = 'aceptado') u
         where u.uid is not null;
        return new;
    end if;

    perform public.cancelar_reserva_interna(
        new.reserva_id,
        'Se canceló el partido de clubes, así que la cancha quedó liberada. '
        || 'Si ya habías puesto tu parte, te la devolvemos: al saldo si pagaste con saldo, '
        || 'o a tu tarjeta si pagaste con ella.'
    );
    return new;
end;
$function$;

revoke all on function public.tg_partido_cancelado_suelta_la_cancha() from public, anon, authenticated;

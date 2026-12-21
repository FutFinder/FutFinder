-- =============================================================
-- 229. NO SE COBRA UNA CANCHA APAGADA
--
-- La 228 hizo que no se CONFIRME una reserva sobre una cancha apagada
-- (`canchas_reservables.activa = false`) o un recinto despublicado
-- (`complejos.publicado = false`). Pero se seguía COBRANDO antes de llegar a
-- confirmar, para devolver después:
--
--   1. `autorizar_cobro_reserva` (última versión: 214). En una dividida cada
--      uno paga su parte al unirse; sobre una cancha apagada se le cobraba
--      igual y el dinero quedaba retenido hasta que entrara el último (que
--      la 228 rechaza y devuelve) o venciera la hora. Ahora, antes de cobrar,
--      se mira la cancha: si ya no se ofrece, no se cobra y se contesta
--      'cancha_no_disponible'.
--      DECISIÓN sobre lo que otros ya pagaron: el grupo se cierra en el acto
--      ('rechazada') y se devuelve a cada uno con `devolver_parte_reserva`,
--      lo mismo que hace la 228 en `confirmar_reserva_interna`. Dejarlo
--      abierto no sirve: nadie más puede pagar (este mismo chequeo lo
--      impide) y la 228 tampoco lo confirmaría, así que el dinero de los
--      demás quedaría retenido hasta que venza la hora, sin que nadie sepa
--      por qué. Si el recinto vuelve a encender la cancha, el grupo se arma
--      de nuevo; es el mismo trato que 'ocupado'.
--      La 'completa' no cambia: ahí autorizar no mueve saldo (se cobra al
--      confirmar, y eso ya lo cubre la 228).
--   2. `iniciar_carga_saldo` (última versión: 227) con `p_para_reserva`: ya
--      no crea la carga (ni la orden de Flow) para pagar una reserva cuya
--      cancha está apagada o cuyo recinto se despublicó. Contesta con
--      `codigo` = 'cancha_no_disponible' y un `reason` legible: es la
--      convención de esta función (`saldo_alcanza`), y la Edge Function
--      `cargar-saldo` pasa `reason` y `codigo` tal cual, así que no hay que
--      redesplegarla. Una carga simple (sin reserva) no cambia.
--
-- Revisados y sin cambio (buscando en `pg_proc` de producción quién inserta
-- 'cobro_reserva' o crea filas en `pagos`, 2026-12-21):
--   · `confirmar_reserva_interna` / `confirmar_pago`: ya miran (228).
--     `pagar_reserva_con_saldo_interno` y `confirmar_reserva` pasan por ahí.
--   · `iniciar_pago_reserva`: crea un pago pendiente de tarjeta directa, pero
--     ya nadie arma su orden en Flow (`pagar-reserva` lo retiró en la 222), y
--     si llegara a pagarse `confirmar_pago` lo manda a 'reversar' (228). No
--     cobra por sí sola.
--   · `crear_reserva` no cobra. Ojo: mira `activa` pero NO `publicado`
--     (se puede crear una reserva en un recinto despublicado); no se
--     cobra gracias a esta migración y la 228, pero queda anotado.
--   · `invitar_participante_reserva` no cobra.
--
-- Los cuerpos parten de lo desplegado (comparado normalizado contra
-- producción el 2026-12-21: idénticos a la 214 y la 227) y sólo suman la
-- comprobación (y la variable `v_uid` del bucle). Mismos `security definer`,
-- `search_path`, `revoke` y `grant`.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. autorizar_cobro_reserva ───────────────────────────────────
create or replace function public.autorizar_cobro_reserva(
    p_reserva_id uuid,
    p_monto integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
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
        v_monto_esperado := ceil(v_reserva.total_jugador::numeric / 2);
        v_necesarios := 2;
    else -- jugadores
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me;
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No formas parte de esta reserva');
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
$$;

revoke all on function public.autorizar_cobro_reserva(uuid, integer) from public, anon;
grant execute on function public.autorizar_cobro_reserva(uuid, integer) to authenticated;

-- ── 2. iniciar_carga_saldo ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.iniciar_carga_saldo(p_monto integer DEFAULT NULL::integer, p_para_reserva uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := auth.uid();
  v_lim json := public.limites_de_carga();
  v_cupo json;
  v_pago public.pagos;
  v_orden text;
  v_reserva public.reservas;
  v_saldo integer;
  v_monto integer;
begin
  if v_me is null then
    return json_build_object('ok', false, 'reason', 'No autenticado');
  end if;

  if p_para_reserva is not null then
    -- La carga es para pagar ESTA reserva: el monto lo calcula la base.
    select * into v_reserva from public.reservas where id = p_para_reserva;
    if v_reserva.id is null then
      return json_build_object('ok', false, 'reason', 'Esa reserva no existe');
    end if;
    if v_reserva.organizador_id <> v_me then
      return json_build_object('ok', false, 'reason', 'Solo quien organiza paga esta reserva');
    end if;
    if v_reserva.estado = 'confirmada' then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya está pagada');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya no se puede pagar');
    end if;
    if v_reserva.modalidad <> 'completa' or v_reserva.medio_pago <> 'balance' or v_reserva.total_jugador is null then
      return json_build_object('ok', false, 'reason', 'Esta reserva no se paga completa con saldo');
    end if;
    if public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) <= now() then
      return json_build_object('ok', false, 'reason', 'Esa hora ya pasó');
    end if;
    if exists (
      select 1 from public.reservas r
       where r.cancha_id = v_reserva.cancha_id and r.fecha = v_reserva.fecha
         and r.hora_inicio = v_reserva.hora_inicio and r.estado = 'confirmada' and r.id <> v_reserva.id
    ) then
      return json_build_object('ok', false, 'reason', 'Otro grupo tomó ese horario');
    end if;
    -- 229: no se arma un cobro en Flow para una cancha que el recinto apagó
    -- o un recinto despublicado: al acreditar no se podría pagar (228) y el
    -- dinero quedaría en el saldo sin que la persona lo quisiera ahí.
    -- `reason` es el texto que `cargar-saldo` muestra tal cual; el motivo
    -- va en `codigo`, como `saldo_alcanza`.
    if not exists (
      select 1 from public.canchas_reservables k
        join public.complejos c on c.id = k.complejo_id
       where k.id = v_reserva.cancha_id and k.activa and c.publicado
    ) then
      return json_build_object('ok', false,
                               'reason', 'El recinto dejó de ofrecer esa cancha. No se te cobró nada.',
                               'codigo', 'cancha_no_disponible');
    end if;

    perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
    select coalesce(sum(monto), 0)::integer into v_saldo
      from public.balance_movimientos where user_id = v_me;
    if v_saldo >= v_reserva.total_jugador then
      return json_build_object('ok', false, 'reason', 'Tu saldo ya alcanza para esta reserva: págala con tu saldo',
                               'codigo', 'saldo_alcanza');
    end if;
    v_monto := greatest(v_reserva.total_jugador - v_saldo, (v_lim->>'minimo')::int);
  else
    if p_monto is null or p_monto < 1 then
      return json_build_object('ok', false, 'reason', 'Monto inválido');
    end if;
    v_monto := p_monto;
    perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
  end if;

  if v_monto < (v_lim->>'minimo')::int then
    return json_build_object('ok', false, 'reason',
      'La carga mínima es ' || public.monto_clp_texto((v_lim->>'minimo')::int));
  end if;
  if v_monto > (v_lim->>'maximo')::int then
    return json_build_object('ok', false, 'reason',
      case when p_para_reserva is not null
        then 'Para esta reserva hay que cargar ' || public.monto_clp_texto(v_monto)
             || ' y el máximo por carga es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
             || '. Carga una parte primero desde tu saldo.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
      end);
  end if;

  v_cupo := public.cupo_de_carga(v_me);
  if v_monto > (v_cupo->>'puede_cargar_hasta')::int then
    return json_build_object('ok', false, 'reason',
      case v_cupo->>'limita'
        when 'saldo' then 'Tu saldo no puede pasar de ' || public.monto_clp_texto((v_cupo->>'saldo_maximo')::int)
                          || '. Puedes cargar hasta ' || public.monto_clp_texto((v_cupo->>'puede_cargar_hasta')::int) || ' ahora.'
        when 'intentos' then 'Hubo varios pagos rechazados hoy. Por seguridad, no se pueden hacer más cargas hasta mañana.'
        when 'dia' then 'Llegaste al límite de carga de hoy (' || public.monto_clp_texto((v_cupo->>'tope_diario')::int)
                        || '). Inténtalo mañana o con un monto menor.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_cupo->>'maximo')::int)
      end,
      'puede_cargar_hasta', (v_cupo->>'puede_cargar_hasta')::int);
  end if;

  -- Reusar el pendiente en vez de crear otro. Si el monto o la reserva
  -- cambiaron, se ajusta; la Edge Function, al ver que el monto que Flow conoce
  -- ya no coincide, lo cierra y pide uno nuevo.
  select * into v_pago from public.pagos
   where user_id = v_me and reserva_id is null and estado = 'pendiente'
   limit 1;
  if v_pago.id is not null then
    -- 227: un cobro que ya se mandó a Flow (tiene token) NO se toca: puede
    -- estar pagado, y cambiarle el monto hacía que un pago real no coincidiera
    -- y terminara «por devolver». La Edge Function le pregunta a Flow primero
    -- y, si no está pagado, lo cierra y pide uno nuevo.
    if v_pago.referencia_externa is null
       and (v_pago.monto <> v_monto or v_pago.para_reserva_id is distinct from p_para_reserva) then
      update public.pagos
         set monto = v_monto, para_reserva_id = p_para_reserva, actualizado_at = now()
       where id = v_pago.id returning * into v_pago;
    end if;
    return json_build_object('ok', true, 'pago_id', v_pago.id,
                             'orden_comercio', v_pago.orden_comercio,
                             'monto', v_pago.monto, 'reusado', true,
                             'para_reserva_id', v_pago.para_reserva_id,
                             'monto_pedido', v_monto,
                             'cambio', v_pago.monto <> v_monto
                                       or v_pago.para_reserva_id is distinct from p_para_reserva);
  end if;

  v_orden := 'FF-C-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.pagos (user_id, reserva_id, para_reserva_id, monto, proveedor, orden_comercio)
  values (v_me, null, p_para_reserva, v_monto, 'flow', v_orden)
  returning * into v_pago;

  return json_build_object('ok', true, 'pago_id', v_pago.id,
                           'orden_comercio', v_pago.orden_comercio,
                           'monto', v_pago.monto, 'reusado', false,
                           'para_reserva_id', v_pago.para_reserva_id);
end;
$function$;

revoke all on function public.iniciar_carga_saldo(integer, uuid) from public, anon;
grant execute on function public.iniciar_carga_saldo(integer, uuid) to authenticated;

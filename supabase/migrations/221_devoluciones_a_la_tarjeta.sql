-- =============================================================
-- 221. DEVOLVER A LA TARJETA LOS PAGOS QUE QUEDARON `reversar`
--
-- Hasta hoy un pago en `reversar` (cobrado y sin cancha que entregar, una
-- reserva cancelada, una carga que no se pudo acreditar) se devuelve A MANO:
-- alguien entra al panel de Flow, crea el reembolso y después lo anota con
-- `marcar_pago_reversado`. Esto automatiza el pedido y el seguimiento.
--
-- LO QUE HAY QUE SABER DE LOS REEMBOLSOS DE FLOW (leído en su documentación el
-- 2026-12-19; el sandbox estaba caído y no se pudo comprobar en vivo):
--   · `refund/create` NO devuelve el dinero: crea una orden y Flow le manda un
--     correo a la persona, que tiene que ACEPTARLA (10 días corridos; si no,
--     el monto vuelve al comercio en la siguiente liquidación).
--   · Cada reembolso cuesta $240 (202 + IVA) y la comisión del cobro original
--     no se devuelve. El monto y el costo se descuentan de la próxima
--     liquidación.
--   · El banco puede tardar hasta 10 días hábiles en reflejarlo.
-- Por eso esto NO es «devolución inmediata»: es pedir el reembolso sin
-- intervención de nadie, y enterarse de cómo terminó.
--
-- LAS DEFENSAS, porque cada reembolso cuesta plata y se puede abusar de él
-- (pagar y cancelar en bucle para que FutFinder pague las comisiones):
--   1. APAGADO POR DEFECTO: la bandera `devoluciones_automaticas` nace
--      apagada. Con ella apagada nada se pide solo y la devolución sigue a mano.
--   2. Sólo se piden pagos en `reversar`, de a uno y por el monto completo del
--      pago. Un pago no tiene dos reembolsos vivos (índice único) ni dos
--      aceptados.
--   3. A la misma persona no se le piden más de 3 reembolsos automáticos cada
--      7 días: los siguientes quedan para revisión manual.
--   4. Un reembolso rechazado o fallido se reintenta hasta 3 veces; después
--      queda para revisión manual.
--   5. Una cola de 10 por pasada, y la pasada corre cada 15 minutos.
--   6. Lo que cambia el estado del pago es sólo `resolver_reembolso`, que
--      corre con `service_role` desde la Edge Function después de preguntarle a
--      Flow con una consulta firmada. Una persona no puede decir «ya me
--      devolvieron».
--
-- Las tablas y funciones son sólo del servidor.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. La bandera, apagada ───────────────────────────────────────
insert into public.feature_flags (nombre, activo, descripcion)
values ('devoluciones_automaticas', false,
        'Pide solo el reembolso a Flow de los pagos en reversar (migración 221). Apagada: la devolución es a mano.')
on conflict (nombre) do nothing;

-- ── 2. Cada reembolso pedido ─────────────────────────────────────
create table if not exists public.reembolsos (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references public.pagos(id),
  -- La referencia que MANDAMOS a Flow (`refundCommerceOrder`).
  orden_reembolso text not null unique,
  -- El token que devuelve Flow.
  referencia_externa text,
  monto integer not null check (monto > 0),
  estado text not null default 'creado' check (estado in (
    'creado',      -- la fila existe, todavía no se le pidió a Flow
    'solicitado',  -- Flow lo creó y espera que la persona lo acepte
    'aceptado',    -- la persona lo aceptó: el dinero va en camino
    'rechazado',   -- no se aceptó (la persona o el plazo): queda a mano
    'fallido'      -- no se pudo ni pedir
  )),
  datos jsonb,
  motivo text,
  created_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now(),
  resuelto_at timestamptz
);

create index if not exists reembolsos_pago_idx on public.reembolsos(pago_id);
create unique index if not exists reembolsos_referencia_uidx
  on public.reembolsos(referencia_externa) where referencia_externa is not null;
-- Un pago no tiene dos reembolsos vivos, ni dos aceptados.
create unique index if not exists reembolsos_vivo_por_pago_uidx
  on public.reembolsos(pago_id) where estado in ('creado', 'solicitado');
create unique index if not exists reembolsos_aceptado_por_pago_uidx
  on public.reembolsos(pago_id) where estado = 'aceptado';

alter table public.reembolsos enable row level security;
revoke all on public.reembolsos from public, anon, authenticated;

comment on table public.reembolsos is
  'Cada reembolso que se le pidió a Flow por un pago en reversar (migración 221). Sólo service_role.';

-- ── 3. Qué pagos se piden ────────────────────────────────────────
-- Devuelve los pagos en `reversar` que se pueden pedir solos. Vacío si la
-- bandera está apagada.
create or replace function public.devoluciones_por_solicitar(p_limite integer default 10)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.flag_activo('devoluciones_automaticas') then
    return '[]'::json;
  end if;
  return coalesce((
    select json_agg(json_build_object(
             'pago_id', x.id, 'orden_comercio', x.orden_comercio, 'monto', x.monto,
             'referencia_externa', x.referencia_externa, 'datos', x.datos))
      from (
        select p.id, p.orden_comercio, p.monto, p.referencia_externa, p.datos
          from public.pagos p
         where p.estado = 'reversar'
           and p.referencia_externa is not null
           and p.pagado_at < now() - interval '10 minutes'
           -- Ya hay uno vivo o aceptado: no se pide otro.
           and not exists (select 1 from public.reembolsos r
                            where r.pago_id = p.id and r.estado in ('creado', 'solicitado', 'aceptado'))
           -- Reintentos: tres rechazados o fallidos y pasa a manual.
           and (select count(*) from public.reembolsos r
                 where r.pago_id = p.id and r.estado in ('rechazado', 'fallido')) < 3
           -- Abuso: a una misma persona no se le piden más de 3 en 7 días.
           and (select count(*) from public.reembolsos r
                  join public.pagos q on q.id = r.pago_id
                 where q.user_id is not distinct from p.user_id
                   and r.estado in ('solicitado', 'aceptado')
                   and r.created_at > now() - interval '7 days') < 3
         order by p.pagado_at
         limit greatest(1, least(coalesce(p_limite, 10), 10))
      ) x
  ), '[]'::json);
end;
$$;

revoke all on function public.devoluciones_por_solicitar(integer) from public, anon, authenticated;

-- ── 4. Empezar un reembolso ──────────────────────────────────────
create or replace function public.iniciar_reembolso(p_pago_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pago public.pagos;
  v_orden text;
  v_id uuid;
begin
  if not public.flag_activo('devoluciones_automaticas') then
    return json_build_object('ok', false, 'reason', 'Las devoluciones automáticas están apagadas');
  end if;

  select * into v_pago from public.pagos where id = p_pago_id for update;
  if v_pago.id is null then
    return json_build_object('ok', false, 'reason', 'Ese pago no existe');
  end if;
  if v_pago.estado <> 'reversar' then
    return json_build_object('ok', false, 'reason', 'Ese pago no está por devolver');
  end if;
  if exists (select 1 from public.reembolsos
              where pago_id = p_pago_id and estado in ('creado', 'solicitado', 'aceptado')) then
    return json_build_object('ok', false, 'reason', 'Ese pago ya tiene un reembolso');
  end if;
  if (select count(*) from public.reembolsos
       where pago_id = p_pago_id and estado in ('rechazado', 'fallido')) >= 3 then
    return json_build_object('ok', false, 'reason', 'Demasiados intentos: se devuelve a mano');
  end if;

  v_orden := 'RF-' || replace(gen_random_uuid()::text, '-', '');
  insert into public.reembolsos (pago_id, orden_reembolso, monto)
  values (v_pago.id, v_orden, v_pago.monto)
  returning id into v_id;

  return json_build_object('ok', true, 'reembolso_id', v_id, 'orden_reembolso', v_orden,
                           'monto', v_pago.monto, 'orden_comercio', v_pago.orden_comercio);
end;
$$;

revoke all on function public.iniciar_reembolso(uuid) from public, anon, authenticated;

-- ── 5. Flow lo creó ──────────────────────────────────────────────
create or replace function public.anotar_token_reembolso(
  p_orden_reembolso text, p_referencia text, p_datos jsonb default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.reembolsos;
  v_user uuid;
begin
  select * into v_r from public.reembolsos where orden_reembolso = p_orden_reembolso for update;
  if v_r.id is null then
    return json_build_object('ok', false, 'reason', 'Reembolso desconocido');
  end if;
  if v_r.estado <> 'creado' then
    return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_r.estado);
  end if;

  update public.reembolsos
     set estado = 'solicitado', referencia_externa = p_referencia,
         datos = coalesce(p_datos, datos), actualizado_at = now()
   where id = v_r.id;

  select user_id into v_user from public.pagos where id = v_r.pago_id;
  if v_user is not null then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_user, 'reserva_cancelada', 'Acepta tu devolución',
            'Te enviamos un correo de Flow para aceptar la devolución de tu pago. '
            || 'Tienes 10 días para aceptarla; después el banco puede tardar hasta 10 días hábiles en reflejarla.',
            jsonb_build_object('pagoId', v_r.pago_id));
  end if;

  return json_build_object('ok', true, 'estado', 'solicitado');
end;
$$;

revoke all on function public.anotar_token_reembolso(text, text, jsonb) from public, anon, authenticated;

-- ── 6. No se pudo ni pedir ───────────────────────────────────────
create or replace function public.fallar_reembolso(p_orden_reembolso text, p_motivo text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.reembolsos;
begin
  select * into v_r from public.reembolsos where orden_reembolso = p_orden_reembolso for update;
  if v_r.id is null then
    return json_build_object('ok', false, 'reason', 'Reembolso desconocido');
  end if;
  if v_r.estado not in ('creado', 'solicitado') then
    return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_r.estado);
  end if;
  update public.reembolsos
     set estado = 'fallido', motivo = left(coalesce(p_motivo, 'No se pudo pedir'), 500),
         actualizado_at = now(), resuelto_at = now()
   where id = v_r.id;
  return json_build_object('ok', true, 'estado', 'fallido');
end;
$$;

revoke all on function public.fallar_reembolso(text, text) from public, anon, authenticated;

-- ── 7. Cómo terminó ──────────────────────────────────────────────
-- `p_resultado` lo decide la Edge Function leyendo el estado que Flow
-- informa (`aceptado`, `rechazado` o `esperar`). Aceptado deja el pago como
-- `reversado`; rechazado lo deja en `reversar` para la revisión manual.
create or replace function public.resolver_reembolso(
  p_referencia text, p_resultado text, p_datos jsonb default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.reembolsos;
  v_user uuid;
begin
  if p_resultado not in ('aceptado', 'rechazado', 'esperar') then
    raise exception 'Resultado inválido: %', p_resultado;
  end if;

  select * into v_r from public.reembolsos where referencia_externa = p_referencia for update;
  if v_r.id is null then
    return json_build_object('ok', false, 'reason', 'Reembolso desconocido');
  end if;
  -- Idempotente: Flow reintenta el aviso.
  if v_r.estado in ('aceptado', 'rechazado', 'fallido') then
    return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_r.estado);
  end if;
  if p_resultado = 'esperar' then
    return json_build_object('ok', true, 'estado', v_r.estado);
  end if;

  select user_id into v_user from public.pagos where id = v_r.pago_id;

  if p_resultado = 'aceptado' then
    update public.reembolsos
       set estado = 'aceptado', datos = coalesce(p_datos, datos),
           actualizado_at = now(), resuelto_at = now()
     where id = v_r.id;
    perform public.marcar_pago_reversado(
      v_r.pago_id,
      'Reembolso aceptado por la persona en Flow (' || v_r.orden_reembolso || ')',
      null);
    if v_user is not null then
      insert into public.notifications (user_id, type, title, body, data)
      values (v_user, 'reserva_cancelada', 'Devolución aceptada',
              'Aceptaste la devolución de tu pago. El banco puede tardar hasta 10 días hábiles en reflejarla en tu tarjeta.',
              jsonb_build_object('pagoId', v_r.pago_id));
    end if;
    return json_build_object('ok', true, 'estado', 'aceptado');
  end if;

  update public.reembolsos
     set estado = 'rechazado', datos = coalesce(p_datos, datos),
         motivo = 'Flow informó que el reembolso no se aceptó',
         actualizado_at = now(), resuelto_at = now()
   where id = v_r.id;
  if v_user is not null then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_user, 'reserva_cancelada', 'No pudimos devolverte el pago',
            'La devolución a tu tarjeta no se concretó. Escríbenos desde «Reportar un problema» y te la hacemos por otra vía.',
            jsonb_build_object('pagoId', v_r.pago_id));
  end if;
  return json_build_object('ok', true, 'estado', 'rechazado');
end;
$$;

revoke all on function public.resolver_reembolso(text, text, jsonb) from public, anon, authenticated;

-- ── 8. Los que siguen esperando ──────────────────────────────────
-- Para la pasada de seguimiento: el aviso de Flow puede perderse.
create or replace function public.reembolsos_por_revisar(p_limite integer default 20)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'referencia_externa', x.referencia_externa, 'orden_reembolso', x.orden_reembolso)), '[]'::json)
    from (
      select r.referencia_externa, r.orden_reembolso
        from public.reembolsos r
       where r.estado = 'solicitado' and r.referencia_externa is not null
         and r.actualizado_at < now() - interval '20 minutes'
       order by r.actualizado_at
       limit greatest(1, least(coalesce(p_limite, 20), 50))
    ) x;
$$;

revoke all on function public.reembolsos_por_revisar(integer) from public, anon, authenticated;

-- ── 9. La llamada y el cron ──────────────────────────────────────
create or replace function public.llamar_devolver_pagos()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secreto text;
  v_url text;
begin
  begin
    -- Con la bandera apagada no se piden devoluciones nuevas, pero los
    -- reembolsos que ya están pedidos siguen su seguimiento hasta terminar.
    if not public.flag_activo('devoluciones_automaticas')
       and not exists (select 1 from public.reembolsos where estado = 'solicitado') then
      return;
    end if;

    select s.decrypted_secret into v_secreto
      from vault.decrypted_secrets s where s.name = 'devolver_pagos_secreto';
    if v_secreto is null or v_secreto = '' then
      raise notice 'llamar_devolver_pagos: falta el secreto `devolver_pagos_secreto` en Vault; no se piden devoluciones.';
      return;
    end if;

    select s.decrypted_secret into v_url
      from vault.decrypted_secrets s where s.name = 'devolver_pagos_url';

    perform net.http_post(
      url := coalesce(nullif(v_url, ''),
                      'https://jvfoendzblkoxvwvommz.supabase.co/functions/v1/devolver-pagos'),
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-devolver-secreto', v_secreto),
      timeout_milliseconds := 60000);
  exception when others then
    raise warning 'llamar_devolver_pagos: no se pudo encolar (%): %', sqlstate, sqlerrm;
  end;
end $$;

revoke all on function public.llamar_devolver_pagos() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'futfinder-devolver-pagos') then
      perform cron.unschedule('futfinder-devolver-pagos');
    end if;
    perform cron.schedule('futfinder-devolver-pagos', '*/15 * * * *', 'select public.llamar_devolver_pagos();');
  end if;
end $$;

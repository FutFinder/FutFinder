-- =============================================================
-- 291. LIQUIDACIONES A LOS RECINTOS
--
-- Entregas 2 y 3 de los pagos a recintos. Diseño aprobado:
-- docs/superpowers/specs/2026-12-29-pagos-y-liquidaciones-a-recintos-design.md
--
--   1. Los lunes se arma una liquidación por recinto con lo jugado hasta el
--      domingo. Una reserva está en una sola; lo garantiza la base.
--   2. Tesorería puede retener una reserva jugada, liberarla o anularla.
--   3. Tesorería avisa que va a transferir (ahí se fijan cuenta y monto),
--      transfiere desde el banco y la marca pagada. Desde que se fija, lo que
--      se anule va como ajuste en la siguiente.
--   4. El recinto ve sus ingresos (dueño, o quien tenga el permiso nuevo).
--   5. Resumen mensual para declarar.
--
-- DESDE CUÁNDO SE PAGA: sólo reservas confirmadas desde que se encendió
-- `mandato_recinto_obligatorio` por primera vez. Las anteriores son de prueba
-- y se pagaron con saldo que nadie cargó. Mientras no se encienda, esta
-- migración no arma nada.
--
-- Idempotente. Pruebas: supabase/tests/291_*_test.sql
-- =============================================================

-- ── 1. Tablas ────────────────────────────────────────────────────
-- «Ver ingresos»: el permiso que el dueño puede darle a un administrador.
alter table public.complejo_admins add column if not exists puede_ingresos boolean not null default false;

create table if not exists public.liquidaciones (
    id uuid primary key default gen_random_uuid(),
    numero bigint generated always as identity unique,
    complejo_id uuid not null references public.complejos(id),
    desde date not null,
    hasta date not null,
    fecha_pago date not null,
    estado text not null default 'por_pagar' check (estado in ('por_pagar', 'transfiriendo', 'pagada')),
    -- Desde «Voy a transferir»: antes se suma de las líneas, que pueden cambiar.
    neto integer check (neto > 0),
    -- A qué cuenta se paga, copiada en ese momento. Si el recinto la cambia
    -- con la transferencia ya hecha, queda la que recibió el dinero.
    titular jsonb,
    version_cuenta integer,
    operacion text,
    -- El día del banco, que puede no ser el día en que se marcó.
    transferida_el date,
    pagada_at timestamptz,
    pagada_por uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now(),
    unique (complejo_id, hasta),
    check (num_nonnulls(neto, titular, version_cuenta) = case when estado = 'por_pagar' then 0 else 3 end),
    check (num_nonnulls(operacion, transferida_el, pagada_at) = case when estado = 'pagada' then 3 else 0 end)
);
create index if not exists idx_liquidaciones_pagada_por on public.liquidaciones (pagada_por);

create table if not exists public.liquidacion_lineas (
    id uuid primary key default gen_random_uuid(),
    -- Nulo sólo en un ajuste que espera la próxima liquidación.
    liquidacion_id uuid references public.liquidaciones(id) on delete cascade,
    complejo_id uuid not null references public.complejos(id),
    reserva_id uuid not null references public.reservas(id),
    tipo text not null check (tipo in ('reserva', 'ajuste')),
    base integer not null,
    descuento integer not null,
    monto integer not null generated always as (base - descuento) stored,
    motivo text,
    created_at timestamptz not null default now(),
    unique (reserva_id, tipo),
    check (tipo = 'ajuste' or liquidacion_id is not null)
);
create index if not exists idx_liquidacion_lineas_liquidacion on public.liquidacion_lineas (liquidacion_id);
create index if not exists idx_liquidacion_lineas_complejo on public.liquidacion_lineas (complejo_id);

create table if not exists public.reserva_retenciones (
    id uuid primary key default gen_random_uuid(),
    reserva_id uuid not null references public.reservas(id) on delete cascade,
    complejo_id uuid not null references public.complejos(id),
    motivo text not null check (length(motivo) between 10 and 300),
    retenida_por uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now(),
    resultado text check (resultado in ('liberada', 'anulada')),
    resuelta_at timestamptz,
    check ((resultado is null) = (resuelta_at is null))
);
create unique index if not exists reserva_retenciones_viva on public.reserva_retenciones (reserva_id) where resultado is null;
create index if not exists idx_reserva_retenciones_reserva on public.reserva_retenciones (reserva_id);
create index if not exists idx_reserva_retenciones_complejo on public.reserva_retenciones (complejo_id);
create index if not exists idx_reserva_retenciones_por on public.reserva_retenciones (retenida_por);

do $$
declare t text;
begin
  foreach t in array array['liquidaciones', 'liquidacion_lineas', 'reserva_retenciones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Pagada, no se toca: ni por una función con un error ni a mano.
create or replace function public.tg_liquidacion_pagada_fija()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.estado = 'pagada' and (tg_op = 'DELETE'
      or to_jsonb(new) - 'pagada_por' is distinct from to_jsonb(old) - 'pagada_por') then
    raise exception 'La liquidación % ya se pagó y no se puede cambiar', old.numero;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_liquidacion_pagada_fija on public.liquidaciones;
create trigger trg_liquidacion_pagada_fija before update or delete on public.liquidaciones
  for each row execute function public.tg_liquidacion_pagada_fija();

create or replace function public.tg_linea_pagada_fija()
returns trigger language plpgsql set search_path = public as $$
declare v_ids uuid[] := '{}';
begin
  if tg_op <> 'INSERT' then v_ids := v_ids || old.liquidacion_id; end if;
  if tg_op <> 'DELETE' then v_ids := v_ids || new.liquidacion_id; end if;
  if exists (select 1 from public.liquidaciones where id = any (v_ids) and estado <> 'por_pagar') then
    raise exception 'Una liquidación pagada o transfiriéndose no cambia de líneas';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_linea_pagada_fija on public.liquidacion_lineas;
create trigger trg_linea_pagada_fija before insert or update or delete on public.liquidacion_lineas
  for each row execute function public.tg_linea_pagada_fija();

-- Encender la bandera fija la fecha desde la que se paga, aunque quien la
-- encienda a mano olvide `activado_at`.
create or replace function public.tg_mandato_fecha_de_inicio()
returns trigger language plpgsql set search_path = public as $$
begin
  new.activado_at := coalesce(old.activado_at, new.activado_at, now());
  return new;
end $$;
drop trigger if exists trg_mandato_fecha_de_inicio on public.feature_flags;
create trigger trg_mandato_fecha_de_inicio before update on public.feature_flags
  for each row when (new.nombre = 'mandato_recinto_obligatorio' and new.activo)
  execute function public.tg_mandato_fecha_de_inicio();

-- ── 2. Preguntas internas ────────────────────────────────────────
create or replace function public._pagos_desde()
returns timestamptz language sql stable security definer set search_path = public as $$
  select activado_at from public.feature_flags where nombre = 'mandato_recinto_obligatorio';
$$;

create or replace function public._hoy_en_chile()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'America/Santiago')::date;
$$;

-- El jueves, o el día hábil siguiente. Los feriados que se mueven caen lunes
-- o viernes, así que basta con los de fecha fija. El 31 de diciembre no abren
-- los bancos.
create or replace function public.dia_de_pago(p_domingo date)
returns date language plpgsql immutable set search_path = public as $$
declare d date := p_domingo + 4;
begin
  while extract(isodow from d) > 5 or to_char(d, 'MM-DD') = any (array['01-01', '05-01', '05-21', '07-16',
      '08-15', '09-18', '09-19', '10-31', '11-01', '12-08', '12-25', '12-31']) loop
    d := d + 1;
  end loop;
  return d;
end $$;

-- Un recinto a la vez: armar, retener, anular y pagar se esperan.
create or replace function public._bloquear_pagos_de(p_complejo_id uuid)
returns void language sql security definer set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('liquidacion:' || p_complejo_id::text, 0));
$$;

-- Lo jugado que no está en ninguna liquidación ni retenido.
create or replace function public._reservas_por_liquidar(p_complejo_id uuid, p_hasta date)
returns table (reserva_id uuid, base integer, descuento integer)
language sql stable security definer set search_path = public as $$
  select r.id, r.precio_total, coalesce(d.monto, 0)
    from public.reservas r
    join public.canchas_reservables k on k.id = r.cancha_id
    left join public.reserva_descuentos_pasarela d on d.reserva_id = r.id
   where k.complejo_id = p_complejo_id
     and r.estado = 'confirmada'
     and r.confirmada_at >= public._pagos_desde()
     and r.fecha <= p_hasta
     and public.fin_de_reserva(r.fecha, r.hora_inicio, r.hora_fin) <= now()
     and not exists (select 1 from public.liquidacion_lineas l where l.reserva_id = r.id and l.tipo = 'reserva')
     and not exists (select 1 from public.reserva_retenciones t where t.reserva_id = r.id and t.resultado is null);
$$;

-- Sin nada positivo que pagar no hay liquidación: lo suyo vuelve a esperar.
create or replace function public._deshacer_si_no_hay_que_pagar(p_liquidacion_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce((select sum(monto) from public.liquidacion_lineas where liquidacion_id = p_liquidacion_id), 0) > 0 then return; end if;
  update public.liquidacion_lineas set liquidacion_id = null where liquidacion_id = p_liquidacion_id and tipo = 'ajuste';
  delete from public.liquidaciones where id = p_liquidacion_id and estado = 'por_pagar';
end $$;

-- A quien ve los ingresos. Sin montos ni datos bancarios: sale por push.
create or replace function public._avisar_ingresos(p_complejo_id uuid, p_titulo text, p_cuerpo text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, type, title, body, data)
  select a.user_id, 'recinto_pagos', p_titulo, c.nombre || ': ' || p_cuerpo,
         jsonb_build_object('complejoId', c.id, 'ingresos', true)
    from public.complejos c
    join public.complejo_admins a on a.complejo_id = c.id and (a.rol = 'dueño' or a.puede_ingresos)
   where c.id = p_complejo_id;
$$;

create or replace function public._avisar_tesoreria(p_titulo text, p_cuerpo text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, type, title, body, data)
  select user_id, 'recinto_pagos', p_titulo, p_cuerpo, jsonb_build_object('tesoreria', true)
    from public.tesoreros;
$$;

-- ── 3. El permiso «Ver ingresos» ─────────────────────────────────
-- Mismo método que la 279: se edita el cuerpo VIVO y se exige encontrar el texto.
create or replace function pg_temp.editar(p_fn text, p_busca text, p_pone text, p_ya text)
returns void language plpgsql as $$
declare v_oid oid; v_def text; v_n integer := 0;
begin
  for v_oid in select oid from pg_proc where proname = p_fn and pronamespace = 'public'::regnamespace loop
    v_n := v_n + 1;
    v_def := pg_get_functiondef(v_oid);
    if position(p_ya in v_def) > 0 then continue; end if;
    if v_def !~ p_busca then raise exception '291: no encontré el texto a cambiar en %', p_fn; end if;
    execute regexp_replace(v_def, p_busca, p_pone);
  end loop;
  if v_n = 0 then raise exception '291: no existe %', p_fn; end if;
end $$;

select pg_temp.editar('puede_en_complejo', '(when ''ficha''\s+then v_fila\.puede_ficha)',
  E'\\1\n        when ''ingresos'' then v_fila.puede_ingresos', 'puede_ingresos');

-- Las dos que siguen cambian de firma: se recrean con sus mismos permisos.
do $$
declare v_def text;
begin
  select pg_get_functiondef(oid) into v_def from pg_proc
   where proname = 'admin_mis_complejos' and pronamespace = 'public'::regnamespace;
  if position('puede_ingresos' in v_def) = 0 then
    if v_def !~ 'puede_ficha boolean\)' or v_def !~ 'coalesce\(ca\.puede_ficha, false\)' then
      raise exception '291: admin_mis_complejos cambió';
    end if;
    v_def := replace(v_def, 'puede_ficha boolean)', 'puede_ficha boolean, puede_ingresos boolean)');
    v_def := replace(v_def, 'coalesce(ca.puede_ficha, false)',
      E'coalesce(ca.puede_ficha, false),\n           ca.rol = ''dueño'' or coalesce(ca.puede_ingresos, false)');
    drop function public.admin_mis_complejos();
    execute v_def;
  end if;

  select pg_get_functiondef(oid) into v_def from pg_proc
   where proname = 'admin_permisos_admin' and pronamespace = 'public'::regnamespace;
  if position('p_ingresos' in v_def) = 0 then
    if v_def !~ 'p_ficha boolean\)' or v_def !~ 'puede_ficha   = coalesce\(p_ficha, false\)' then
      raise exception '291: admin_permisos_admin cambió';
    end if;
    -- Nulo es «no lo toques»: las apps instaladas no mandan este permiso.
    v_def := replace(v_def, 'p_ficha boolean)', 'p_ficha boolean, p_ingresos boolean DEFAULT NULL::boolean)');
    v_def := replace(v_def, 'puede_ficha   = coalesce(p_ficha, false)',
      E'puede_ficha   = coalesce(p_ficha, false),\n           puede_ingresos = coalesce(p_ingresos, puede_ingresos)');
    drop function public.admin_permisos_admin(uuid, uuid, boolean, boolean, boolean);
    execute v_def;
  end if;
end $$;

-- Anular una reserva ya jugada no libera ninguna hora.
select pg_temp.editar('tg_avisar_al_recinto', 'elsif new\.estado = ''cancelada'' and old\.estado = ''confirmada'' then',
  'elsif new.estado = ''cancelada'' and old.estado = ''confirmada'' and public.inicio_de_reserva(new.fecha, new.hora_inicio) > now() then',
  'inicio_de_reserva');
select pg_temp.editar('evento_estado_de_la_reserva', 'if new\.estado = old\.estado or not new\.es_desafio_club then',
  E'if new.estado = old.estado or not new.es_desafio_club\n       or (old.estado = ''confirmada'' and public.fin_de_reserva(new.fecha, new.hora_inicio, new.hora_fin) <= now()) then',
  'fin_de_reserva');

-- ── 4. Armar ─────────────────────────────────────────────────────
create or replace function public.armar_liquidaciones()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := public._hoy_en_chile();
  v_hasta date := v_hoy - extract(isodow from v_hoy)::integer;
  v_c uuid; v_id uuid; v_neto bigint; v_n integer := 0;
begin
  if public._pagos_desde() is null then return 0; end if;
  for v_c in select id from public.complejos order by id loop
    perform public._bloquear_pagos_de(v_c);
    continue when exists (select 1 from public.liquidaciones where complejo_id = v_c and hasta = v_hasta);
    select coalesce((select sum(base - descuento) from public._reservas_por_liquidar(v_c, v_hasta)), 0)
         + coalesce((select sum(monto) from public.liquidacion_lineas where complejo_id = v_c and liquidacion_id is null), 0)
      into v_neto;
    continue when v_neto <= 0;

    insert into public.liquidaciones (complejo_id, desde, hasta, fecha_pago)
    values (v_c, v_hasta - 6, v_hasta, public.dia_de_pago(v_hasta)) returning id into v_id;
    insert into public.liquidacion_lineas (liquidacion_id, complejo_id, reserva_id, tipo, base, descuento)
    select v_id, v_c, reserva_id, 'reserva', base, descuento from public._reservas_por_liquidar(v_c, v_hasta);
    update public.liquidacion_lineas set liquidacion_id = v_id where complejo_id = v_c and liquidacion_id is null;
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    perform public._avisar_tesoreria('Pagos de la semana listos',
      case when v_n = 1 then 'Hay 1 recinto por pagar.' else 'Hay ' || v_n || ' recintos por pagar.' end);
  end if;
  return v_n;
end $$;

-- El día de pago y cada día hábil siguiente mientras quede algo.
create or replace function public.recordar_pagos_a_recintos()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer; v_hoy date := public._hoy_en_chile();
begin
  if extract(isodow from v_hoy) > 5 then return 0; end if;
  select count(*) into v_n from public.liquidaciones where estado <> 'pagada' and fecha_pago <= v_hoy;
  if v_n > 0 then
    perform public._avisar_tesoreria('Hoy toca pagar a los recintos',
      case when v_n = 1 then 'Queda 1 pago por hacer.' else 'Quedan ' || v_n || ' pagos por hacer.' end);
  end if;
  return v_n;
end $$;

-- ── 5. Una reserva deja de pagarse ───────────────────────────────
-- En un disparador y no en la anulación: vale para cualquier camino que la
-- cancele. Por pagar, sale; pagada o transfiriéndose, se descuenta en la
-- siguiente.
create or replace function public.tg_reserva_ya_no_se_paga()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_complejo uuid; v_l public.liquidacion_lineas; v_estado text;
begin
  select complejo_id into v_complejo from public.canchas_reservables where id = new.cancha_id;
  perform public._bloquear_pagos_de(v_complejo);
  update public.reserva_retenciones set resultado = 'anulada', resuelta_at = now()
   where reserva_id = new.id and resultado is null;
  select * into v_l from public.liquidacion_lineas where reserva_id = new.id and tipo = 'reserva';
  if not found then return null; end if;
  select estado into v_estado from public.liquidaciones where id = v_l.liquidacion_id;
  if v_estado = 'por_pagar' then
    delete from public.liquidacion_lineas where id = v_l.id;
    perform public._deshacer_si_no_hay_que_pagar(v_l.liquidacion_id);
  else
    insert into public.liquidacion_lineas (complejo_id, reserva_id, tipo, base, descuento, motivo)
    values (v_complejo, new.id, 'ajuste', -v_l.base, -v_l.descuento,
            coalesce(nullif(current_setting('futfinder.motivo_anulacion', true), ''), 'La reserva se anuló después de pagada.'))
    on conflict (reserva_id, tipo) do nothing;
  end if;
  return null;
end $$;
drop trigger if exists trg_reserva_ya_no_se_paga on public.reservas;
create trigger trg_reserva_ya_no_se_paga after update of estado on public.reservas
  for each row when (old.estado = 'confirmada' and new.estado <> 'confirmada')
  execute function public.tg_reserva_ya_no_se_paga();

-- ── 6. Lo que se muestra ─────────────────────────────────────────
-- Una reserva en una línea: cuándo, dónde y cuánto. Sin el nombre de nadie.
create or replace function public._reserva_en_linea(p_reserva_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('reserva_id', r.id, 'fecha', r.fecha, 'hora', to_char(r.hora_inicio, 'HH24:MI'), 'cancha', k.nombre)
    from public.reservas r join public.canchas_reservables k on k.id = r.cancha_id where r.id = p_reserva_id;
$$;

create or replace function public._resumen_liquidacion(l public.liquidaciones)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'numero', l.numero, 'complejo_id', l.complejo_id,
           'complejo', (select nombre from public.complejos where id = l.complejo_id),
           'desde', l.desde, 'hasta', l.hasta, 'fecha_pago', l.fecha_pago, 'estado', l.estado,
           'operacion', l.operacion, 'transferida_el', l.transferida_el,
           -- Sin cuenta confirmada el pago está detenido, y el recinto lo tiene que saber.
           'cuenta_confirmada', coalesce((select cuenta_confirmada from public.recinto_datos_pago where complejo_id = l.complejo_id), false),
           'reservas', count(*) filter (where x.tipo = 'reserva'),
           'base', coalesce(sum(x.base), 0), 'descuento', coalesce(sum(x.descuento), 0), 'neto', coalesce(sum(x.monto), 0))
    from public.liquidacion_lineas x where x.liquidacion_id = l.id;
$$;

create or replace function public._detalle_liquidacion(l public.liquidaciones)
returns jsonb language sql stable security definer set search_path = public as $$
  select public._resumen_liquidacion(l) || jsonb_build_object('ok', true, 'lineas', coalesce((
    select jsonb_agg(public._reserva_en_linea(x.reserva_id) || jsonb_build_object(
             'tipo', x.tipo, 'base', x.base, 'descuento', x.descuento, 'monto', x.monto, 'motivo', x.motivo,
             'anulada', r.estado <> 'confirmada')
             order by (x.tipo = 'ajuste'), r.fecha, r.hora_inicio)
      from public.liquidacion_lineas x join public.reservas r on r.id = x.reserva_id
     where x.liquidacion_id = l.id), '[]'::jsonb));
$$;

-- Lo jugado que entra en la próxima, con los ajustes que esperan.
create or replace function public._por_liquidar(p_complejo_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with p as (select * from public._reservas_por_liquidar(p_complejo_id, public._hoy_en_chile())),
       a as (select * from public.liquidacion_lineas where complejo_id = p_complejo_id and liquidacion_id is null)
  select jsonb_build_object(
    'reservas', (select count(*) from p),
    'neto', coalesce((select sum(base - descuento) from p), 0) + coalesce((select sum(monto) from a), 0),
    'lineas', coalesce((select jsonb_agg(public._reserva_en_linea(p.reserva_id) || jsonb_build_object(
                 'tipo', 'reserva', 'base', p.base, 'descuento', p.descuento, 'monto', p.base - p.descuento)
                 order by r.fecha, r.hora_inicio) from p join public.reservas r on r.id = p.reserva_id), '[]'::jsonb)
           || coalesce((select jsonb_agg(public._reserva_en_linea(a.reserva_id) || jsonb_build_object(
                 'tipo', 'ajuste', 'base', a.base, 'descuento', a.descuento, 'monto', a.monto, 'motivo', a.motivo)
                 order by a.created_at) from a), '[]'::jsonb));
$$;

create or replace function public._retenidas(p_complejo_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public._reserva_en_linea(t.reserva_id) || jsonb_build_object(
           'motivo', t.motivo, 'desde', t.created_at, 'complejo_id', t.complejo_id,
           'complejo', (select nombre from public.complejos where id = t.complejo_id),
           'monto', r.precio_total - coalesce(d.monto, 0)) order by t.created_at), '[]'::jsonb)
    from public.reserva_retenciones t
    join public.reservas r on r.id = t.reserva_id
    left join public.reserva_descuentos_pasarela d on d.reserva_id = r.id
   where t.resultado is null and (p_complejo_id is null or t.complejo_id = p_complejo_id);
$$;

-- ── 7. El recinto ────────────────────────────────────────────────
create or replace function public._exigir_ingresos(p_complejo_id uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null then perform public._exigir_mfa_si_administro(); end if;
  if auth.uid() is null or p_complejo_id is null or not public.puede_en_complejo(p_complejo_id, 'ingresos') then
    raise exception 'No tienes permiso para ver los ingresos de este recinto' using errcode = '42501';
  end if;
end $$;

create or replace function public.admin_ingresos(p_complejo_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_ingresos(p_complejo_id);
  return jsonb_build_object(
    'ok', true,
    'activo', public._pagos_desde() is not null,
    'soy_dueno', exists (select 1 from public.complejo_admins where complejo_id = p_complejo_id and user_id = auth.uid() and rol = 'dueño'),
    'por_pagar', coalesce((select jsonb_agg(public._resumen_liquidacion(l) order by l.hasta)
                             from public.liquidaciones l where l.complejo_id = p_complejo_id and l.estado <> 'pagada'), '[]'::jsonb),
    'pagadas', coalesce((select jsonb_agg(public._resumen_liquidacion(l) order by l.transferida_el desc, l.numero desc)
                           from (select * from public.liquidaciones where complejo_id = p_complejo_id and estado = 'pagada'
                                  order by transferida_el desc, numero desc limit 104) l), '[]'::jsonb),
    'por_liquidar', public._por_liquidar(p_complejo_id),
    'retenidas', public._retenidas(p_complejo_id));
end $$;

create or replace function public.admin_liquidacion(p_liquidacion_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_l public.liquidaciones;
begin
  select * into v_l from public.liquidaciones where id = p_liquidacion_id;
  -- Se deshace cuando se retiene o anula lo único que traía.
  if v_l.id is null then
    return jsonb_build_object('ok', false, 'reason', 'Este pago cambió. Vuelve a Ingresos para ver cómo quedó.');
  end if;
  perform public._exigir_ingresos(v_l.complejo_id);
  return public._detalle_liquidacion(v_l);
end $$;

-- ── 8. Tesorería ─────────────────────────────────────────────────
create or replace function public.tesoreria_pagos()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_tesorero();
  return jsonb_build_object(
    'ok', true,
    'activo', public._pagos_desde() is not null,
    'por_pagar', coalesce((
      select jsonb_agg(public._resumen_liquidacion(l) order by l.fecha_pago, l.numero)
        from public.liquidaciones l where l.estado <> 'pagada'), '[]'::jsonb),
    'pagadas', coalesce((select jsonb_agg(public._resumen_liquidacion(l) order by l.transferida_el desc, l.numero desc)
                           from (select * from public.liquidaciones where estado = 'pagada' order by transferida_el desc, numero desc limit 30) l), '[]'::jsonb),
    'retenidas', public._retenidas(null),
    'por_liquidar', coalesce((
      select jsonb_agg(jsonb_build_object('complejo_id', c.id, 'complejo', c.nombre) || (x.v - 'lineas') order by c.nombre)
        from public.complejos c cross join lateral (select public._por_liquidar(c.id) as v) x
       where jsonb_array_length(x.v -> 'lineas') > 0), '[]'::jsonb));
end $$;

create or replace function public._cuenta_de_pago(d public.recinto_datos_pago)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object('rut', d.rut, 'razon_social', d.razon_social, 'correo', d.correo,
    'banco', d.banco, 'tipo_cuenta', d.tipo_cuenta, 'numero_cuenta', d.numero_cuenta);
$$;

create or replace function public.tesoreria_liquidacion(p_liquidacion_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_l public.liquidaciones; v_d public.recinto_datos_pago;
begin
  perform public._exigir_tesorero();
  select * into v_l from public.liquidaciones where id = p_liquidacion_id;
  if v_l.id is null then
    return jsonb_build_object('ok', false, 'reason', 'Esta liquidación ya no existe: lo suyo pasó a la siguiente.');
  end if;
  select * into v_d from public.recinto_datos_pago where complejo_id = v_l.complejo_id;
  return public._detalle_liquidacion(v_l) || jsonb_build_object(
    'version_cuenta', v_d.version_cuenta,
    'cuenta_cambio', v_l.estado = 'transfiriendo' and v_d.version_cuenta is distinct from v_l.version_cuenta,
    'datos', case when v_l.estado <> 'por_pagar' then v_l.titular
                  when v_d.numero_cuenta is not null then public._cuenta_de_pago(v_d) end);
end $$;

create or replace function public.tesoreria_por_liquidar(p_complejo_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_tesorero();
  return jsonb_build_object('ok', true, 'complejo', (select nombre from public.complejos where id = p_complejo_id))
      || public._por_liquidar(p_complejo_id);
end $$;

create or replace function public.tesoreria_retener(p_reserva_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_r public.reservas; v_c uuid; v_l public.liquidacion_lineas; v_estado text;
  v_motivo text := regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g');
begin
  perform public._exigir_tesorero();
  if length(v_motivo) not between 10 and 300 then
    return jsonb_build_object('ok', false, 'reason', 'Escribe el motivo, entre 10 y 300 letras: el recinto lo va a leer.');
  end if;
  -- Primero el candado del recinto y después la reserva, en el mismo orden que
  -- al armar: al revés se esperarían una a la otra.
  select k.complejo_id into v_c from public.reservas x join public.canchas_reservables k on k.id = x.cancha_id where x.id = p_reserva_id;
  if v_c is not null then perform public._bloquear_pagos_de(v_c); end if;
  select * into v_r from public.reservas where id = p_reserva_id for update;
  if v_r.id is null or v_r.estado <> 'confirmada' then
    return jsonb_build_object('ok', false, 'reason', 'Esa reserva ya no está confirmada.');
  elsif public.fin_de_reserva(v_r.fecha, v_r.hora_inicio, v_r.hora_fin) > now() then
    return jsonb_build_object('ok', false, 'reason', 'Esa reserva todavía no se juega.');
  end if;
  select * into v_l from public.liquidacion_lineas where reserva_id = p_reserva_id and tipo = 'reserva';
  select estado into v_estado from public.liquidaciones where id = v_l.liquidacion_id;
  if v_estado = 'pagada' then
    return jsonb_build_object('ok', false, 'reason', 'Esa reserva ya se pagó. Si corresponde devolverla, anúlala.');
  elsif v_estado = 'transfiriendo' then
    return jsonb_build_object('ok', false, 'reason', 'Ese pago se está transfiriendo. Si todavía no lo haces, toca «No transferí» y vuelve a intentarlo.');
  end if;
  if exists (select 1 from public.reserva_retenciones where reserva_id = p_reserva_id and resultado is null) then
    return jsonb_build_object('ok', true, 'ya', true);
  end if;
  insert into public.reserva_retenciones (reserva_id, complejo_id, motivo, retenida_por)
  values (p_reserva_id, v_c, v_motivo, auth.uid());
  if v_l.id is not null then
    delete from public.liquidacion_lineas where id = v_l.id;
    perform public._deshacer_si_no_hay_que_pagar(v_l.liquidacion_id);
  end if;
  perform public._avisar_ingresos(v_c, 'Retuvimos el pago de una reserva',
    'la del ' || to_char(v_r.fecha, 'DD/MM') || ' a las ' || to_char(v_r.hora_inicio, 'HH24:MI') || '. Mira el motivo en Ingresos.');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.tesoreria_liberar(p_reserva_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r public.reservas; v_c uuid;
begin
  perform public._exigir_tesorero();
  select k.complejo_id into v_c from public.reservas x join public.canchas_reservables k on k.id = x.cancha_id where x.id = p_reserva_id;
  if v_c is not null then perform public._bloquear_pagos_de(v_c); end if;
  select * into v_r from public.reservas where id = p_reserva_id for update;
  if v_c is null then return jsonb_build_object('ok', false, 'reason', 'Esa reserva no existe.'); end if;
  update public.reserva_retenciones set resultado = 'liberada', resuelta_at = now()
   where reserva_id = p_reserva_id and resultado is null;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Esa reserva ya no está retenida.'); end if;
  perform public._avisar_ingresos(v_c, 'Liberamos el pago de una reserva',
    'la del ' || to_char(v_r.fecha, 'DD/MM') || ' a las ' || to_char(v_r.hora_inicio, 'HH24:MI') || ' entra en tu próximo pago.');
  return jsonb_build_object('ok', true);
end $$;

-- Devuelve el 100 % al saldo, con el cargo incluido. El motivo lo leen los
-- jugadores y el recinto.
create or replace function public.tesoreria_anular_reserva(p_reserva_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_r public.reservas; v_c uuid; v_nombre text; v_pagada boolean; v_sin_dueno integer;
  v_motivo text := regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g');
begin
  perform public._exigir_tesorero();
  if length(v_motivo) not between 10 and 300 then
    return jsonb_build_object('ok', false, 'reason', 'Escribe el motivo, entre 10 y 300 letras: lo leen los jugadores y el recinto.');
  end if;
  select k.complejo_id into v_c from public.reservas x join public.canchas_reservables k on k.id = x.cancha_id where x.id = p_reserva_id;
  if v_c is not null then perform public._bloquear_pagos_de(v_c); end if;
  select * into v_r from public.reservas where id = p_reserva_id for update;
  if v_r.id is null or v_r.estado <> 'confirmada' then
    return jsonb_build_object('ok', false, 'reason', 'Esa reserva ya no está confirmada.');
  elsif public.fin_de_reserva(v_r.fecha, v_r.hora_inicio, v_r.hora_fin) > now() then
    return jsonb_build_object('ok', false, 'reason', 'Esa reserva todavía no se juega.');
  end if;
  select nombre into v_nombre from public.complejos where id = v_c;
  select exists (select 1 from public.liquidacion_lineas l join public.liquidaciones q on q.id = l.liquidacion_id
                  where l.reserva_id = p_reserva_id and l.tipo = 'reserva' and q.estado <> 'por_pagar') into v_pagada;
  perform set_config('futfinder.motivo_anulacion', v_motivo, true);
  perform public.cancelar_reserva_interna(p_reserva_id,
    'Anulamos la reserva del ' || to_char(v_r.fecha, 'DD/MM') || ' a las ' || to_char(v_r.hora_inicio, 'HH24:MI')
    || ' en ' || v_nombre || ' y devolvimos lo que se pagó. Motivo: ' || v_motivo);
  perform set_config('futfinder.motivo_anulacion', '', true);
  perform public._avisar_ingresos(v_c, 'Anulamos una reserva',
    'la del ' || to_char(v_r.fecha, 'DD/MM') || ' a las ' || to_char(v_r.hora_inicio, 'HH24:MI')
    || case when v_pagada then '. Se descuenta de tu próximo pago.' else '. No se paga.' end || ' Motivo: ' || v_motivo);
  -- La parte de quien borró su cuenta no llega a nadie: tesorería lo sabe.
  select coalesce(sum(monto), 0) into v_sin_dueno from public.balance_movimientos
   where reserva_id = p_reserva_id and user_id is null and monto > 0 and created_at = now();
  return jsonb_build_object('ok', true, 'se_descuenta', v_pagada, 'sin_destinatario', v_sin_dueno);
end $$;

-- «Voy a transferir»: fija la cuenta y el neto que se están viendo, ANTES de
-- ir al banco. Desde acá, lo que cambie el recinto no toca este pago.
create or replace function public.tesoreria_empezar_pago(p_liquidacion_id uuid, p_version_cuenta integer, p_neto integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_l public.liquidaciones; v_d public.recinto_datos_pago; v_neto integer;
begin
  perform public._exigir_tesorero();
  select * into v_l from public.liquidaciones where id = p_liquidacion_id;
  if v_l.id is not null then
    perform public._bloquear_pagos_de(v_l.complejo_id);
    select * into v_l from public.liquidaciones where id = p_liquidacion_id for update;
  end if;
  if v_l.id is null then
    return jsonb_build_object('ok', false, 'reason', 'Esta liquidación ya no existe: lo suyo pasó a la siguiente.');
  elsif v_l.estado = 'pagada' then
    return jsonb_build_object('ok', false, 'reason', 'Ya estaba pagada, con la operación ' || v_l.operacion || '.');
  elsif v_l.estado = 'transfiriendo' then
    return jsonb_build_object('ok', false, 'reason', 'Este pago ya se empezó a transferir. Revisa el banco antes de hacerlo de nuevo.');
  end if;
  select * into v_d from public.recinto_datos_pago where complejo_id = v_l.complejo_id for update;
  if not coalesce(v_d.cuenta_confirmada, false) then
    return jsonb_build_object('ok', false, 'reason', 'La cuenta de este recinto no está confirmada. Llama antes de transferir.');
  elsif v_d.version_cuenta is distinct from p_version_cuenta then
    return jsonb_build_object('ok', false, 'reason', 'La cuenta cambió mientras mirabas. Revísala de nuevo.');
  end if;
  select sum(monto) into v_neto from public.liquidacion_lineas where liquidacion_id = v_l.id;
  if v_neto is distinct from p_neto then
    return jsonb_build_object('ok', false, 'reason', 'El monto cambió mientras mirabas. Revísalo de nuevo.');
  end if;
  update public.liquidaciones set estado = 'transfiriendo', neto = v_neto, version_cuenta = v_d.version_cuenta,
         titular = public._cuenta_de_pago(v_d) where id = v_l.id;
  return jsonb_build_object('ok', true);
end $$;

-- «No transferí»: vuelve a estar por pagar.
create or replace function public.tesoreria_soltar_pago(p_liquidacion_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_l public.liquidaciones;
begin
  perform public._exigir_tesorero();
  select * into v_l from public.liquidaciones where id = p_liquidacion_id;
  if v_l.id is not null then
    perform public._bloquear_pagos_de(v_l.complejo_id);
    select * into v_l from public.liquidaciones where id = p_liquidacion_id for update;
  end if;
  if v_l.estado is distinct from 'transfiriendo' then
    return jsonb_build_object('ok', false, 'reason', 'Este pago ya no se está transfiriendo.');
  end if;
  update public.liquidaciones set estado = 'por_pagar', neto = null, titular = null, version_cuenta = null where id = v_l.id;
  -- Lo que se anuló entre medio no alcanzó a pagarse: se van la reserva y su
  -- ajuste. Si el ajuste ya entró en otra liquidación, quedan los dos y cuadran.
  with a as (
    delete from public.liquidacion_lineas x using public.liquidacion_lineas o
     where x.tipo = 'ajuste' and x.liquidacion_id is null and o.reserva_id = x.reserva_id
       and o.tipo = 'reserva' and o.liquidacion_id = v_l.id
    returning x.reserva_id)
  delete from public.liquidacion_lineas l using a where l.reserva_id = a.reserva_id and l.tipo = 'reserva';
  perform public._deshacer_si_no_hay_que_pagar(v_l.id);
  return jsonb_build_object('ok', true);
end $$;

-- Ya se transfirió. La cuenta y el monto son los que se fijaron al empezar.
create or replace function public.tesoreria_marcar_pagada(p_liquidacion_id uuid, p_operacion text, p_fecha date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_l public.liquidaciones;
  v_op text := regexp_replace(trim(coalesce(p_operacion, '')), '\s+', ' ', 'g');
begin
  perform public._exigir_tesorero();
  select * into v_l from public.liquidaciones where id = p_liquidacion_id;
  if v_l.id is not null then
    perform public._bloquear_pagos_de(v_l.complejo_id);
    select * into v_l from public.liquidaciones where id = p_liquidacion_id for update;
  end if;
  if v_l.id is null then
    return jsonb_build_object('ok', false, 'reason', 'Esta liquidación ya no existe: lo suyo pasó a la siguiente.');
  elsif v_op !~ '^[A-Za-z0-9 ./-]{3,40}$' then
    return jsonb_build_object('ok', false, 'reason', 'Escribe el número de operación del banco.');
  elsif v_l.estado = 'pagada' then
    if v_l.operacion = v_op then return jsonb_build_object('ok', true, 'ya', true); end if;
    return jsonb_build_object('ok', false, 'reason', 'Ya estaba pagada, con la operación ' || v_l.operacion || '.');
  elsif v_l.estado <> 'transfiriendo' then
    return jsonb_build_object('ok', false, 'reason', 'Primero toca «Voy a transferir», para fijar la cuenta y el monto.');
  elsif p_fecha is null or p_fecha > public._hoy_en_chile() or p_fecha <= v_l.hasta then
    return jsonb_build_object('ok', false, 'reason', 'Revisa el día de la transferencia.');
  end if;
  update public.liquidaciones
     set estado = 'pagada', operacion = v_op, transferida_el = p_fecha, pagada_at = now(), pagada_por = auth.uid()
   where id = v_l.id;
  perform public._avisar_ingresos(v_l.complejo_id, 'Te hicimos una transferencia',
    'es el pago de lo jugado hasta el ' || to_char(v_l.hasta, 'DD/MM') || '. Mira el detalle en Ingresos.');
  return jsonb_build_object('ok', true);
end $$;

-- ── 9. El mes, para declarar ─────────────────────────────────────
-- Cargos por el día en que se confirmó (o anuló) la reserva; descuentos y
-- transferencias por el día en que se transfirió. Ese criterio lo valida un contador.
create or replace function public.tesoreria_resumen_mes(p_mes date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ini timestamptz := date_trunc('month', p_mes::timestamp) at time zone 'America/Santiago';
  v_fin timestamptz := (date_trunc('month', p_mes::timestamp) + interval '1 month') at time zone 'America/Santiago';
  v_dia_ini date := date_trunc('month', p_mes::timestamp)::date;
  v_dia_fin date := (date_trunc('month', p_mes::timestamp) + interval '1 month')::date;
  v_out jsonb;
begin
  perform public._exigir_tesorero();
  with r as (
    -- Lo que de verdad se cobró: al dividir en cuotas el redondeo puede sumar
    -- unos pesos, y son del cargo.
    select x.id, x.fecha, x.confirmada_at, x.cancelada_at, x.estado, x.precio_total as base,
           c.id as complejo_id, c.nombre as complejo,
           coalesce((select -sum(m.monto) from public.balance_movimientos m
                      where m.reserva_id = x.id and m.created_at <= x.confirmada_at),
                    x.precio_total + x.cargo_servicio)::integer - x.precio_total as cargo,
           x.precio_total - coalesce(d.monto, 0) as neto
      from public.reservas x
      join public.canchas_reservables k on k.id = x.cancha_id
      join public.complejos c on c.id = k.complejo_id
      left join public.reserva_descuentos_pasarela d on d.reserva_id = x.id
     where x.confirmada_at >= public._pagos_desde() and x.confirmada_at < v_fin
  ),
  cargos as (
    select id, confirmada_at as cuando, complejo, fecha, cargo, base, 'cobrado' as tipo from r where confirmada_at >= v_ini
    union all
    select id, cancelada_at, complejo, fecha, -cargo, -base, 'devuelto' from r
     where estado = 'cancelada' and cancelada_at >= v_ini and cancelada_at < v_fin
  ),
  pagadas as (
    select l.*, x.base, x.descuento
      from public.liquidaciones l
      join lateral (select sum(base)::integer as base, sum(descuento)::integer as descuento
                      from public.liquidacion_lineas where liquidacion_id = l.id) x on true
     where l.transferida_el >= v_dia_ini and l.transferida_el < v_dia_fin
  )
  select jsonb_build_object(
    'ok', true, 'mes', to_char(p_mes, 'YYYY-MM'),
    'cargos', coalesce((select jsonb_agg(jsonb_build_object('reserva_id', id, 'dia', (cuando at time zone 'America/Santiago')::date,
                 'recinto', complejo, 'fecha', fecha, 'tipo', tipo, 'cargo', cargo) order by cuando, id) from cargos), '[]'::jsonb),
    'cargos_cobrados', coalesce((select sum(cargo) from cargos where tipo = 'cobrado'), 0),
    'cargos_devueltos', coalesce((select -sum(cargo) from cargos where tipo = 'devuelto'), 0),
    'descuentos', coalesce((select jsonb_agg(z order by z ->> 'recinto') from (
        select jsonb_build_object('recinto', c.nombre, 'rut', p.titular ->> 'rut',
                 'razon_social', (array_agg(p.titular ->> 'razon_social' order by p.numero desc))[1],
                 'correo', (array_agg(p.titular ->> 'correo' order by p.numero desc))[1],
                 'descuento', sum(p.descuento), 'transferido', sum(p.neto)) as z
          from pagadas p join public.complejos c on c.id = p.complejo_id 
         -- Por RUT: si el recinto cambió de titular, son dos facturas.
         group by c.id, c.nombre, p.titular ->> 'rut') q), '[]'::jsonb),
    'pagos', coalesce((select jsonb_agg(jsonb_build_object('numero', p.numero, 'recinto', c.nombre,
                 'dia', p.transferida_el, 'base', p.base, 'descuento', p.descuento,
                 'neto', p.neto, 'operacion', p.operacion) order by p.transferida_el, p.numero)
                 from pagadas p join public.complejos c on c.id = p.complejo_id), '[]'::jsonb),
    'terceros_recibido', coalesce((select sum(base) from cargos where tipo = 'cobrado'), 0),
    'terceros_devuelto', coalesce((select -sum(base) from cargos where tipo = 'devuelto'), 0),
    'transferido', coalesce((select sum(neto) from pagadas), 0),
    -- Al cierre del mes: lo confirmado que seguía sin transferirse, menos lo
    -- pagado de más que todavía no se descontaba.
    'pendiente', coalesce((select sum(r.neto) from r
         where not (r.estado = 'cancelada' and r.cancelada_at < v_fin)
           and not exists (select 1 from public.liquidacion_lineas l join public.liquidaciones q on q.id = l.liquidacion_id
                            where l.reserva_id = r.id and l.tipo = 'reserva' and q.transferida_el < v_dia_fin)), 0)
      + coalesce((select sum(l.monto) from public.liquidacion_lineas l left join public.liquidaciones q on q.id = l.liquidacion_id
                   where l.tipo = 'ajuste' and l.created_at < v_fin and (q.transferida_el is null or q.transferida_el >= v_dia_fin)
                     -- Pudo anularse antes de que saliera el dinero.
                     and exists (select 1 from public.liquidacion_lineas o join public.liquidaciones z on z.id = o.liquidacion_id
                                  where o.reserva_id = l.reserva_id and o.tipo = 'reserva' and z.transferida_el < v_dia_fin)), 0)
  ) into v_out;
  return v_out;
end $$;

-- ── 10. Quién llama qué ──────────────────────────────────────────
do $$
declare
  f regprocedure;
  v_puertas text[] := array['admin_ingresos', 'admin_liquidacion', 'tesoreria_pagos', 'tesoreria_liquidacion',
    'tesoreria_por_liquidar', 'tesoreria_retener', 'tesoreria_liberar', 'tesoreria_anular_reserva',
    'tesoreria_empezar_pago', 'tesoreria_soltar_pago', 'tesoreria_marcar_pagada', 'tesoreria_resumen_mes', 'admin_mis_complejos', 'admin_permisos_admin'];
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and (proname = any (v_puertas)
      or proname in ('tg_liquidacion_pagada_fija', 'tg_linea_pagada_fija', 'tg_mandato_fecha_de_inicio', '_pagos_desde',
        '_hoy_en_chile', 'dia_de_pago', '_bloquear_pagos_de', '_reservas_por_liquidar', '_deshacer_si_no_hay_que_pagar',
        '_avisar_ingresos', '_avisar_tesoreria', 'armar_liquidaciones', 'recordar_pagos_a_recintos', 'tg_reserva_ya_no_se_paga',
        '_reserva_en_linea', '_resumen_liquidacion', '_detalle_liquidacion', '_por_liquidar', '_retenidas', '_exigir_ingresos', '_cuenta_de_pago')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname = any (v_puertas) loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ── 11. Tareas ───────────────────────────────────────────────────
-- Lunes y martes, varias veces: repetir no crea otra, y así una caída del
-- servidor a una hora no deja la semana sin pagar.
select cron.schedule('futfinder-armar-liquidaciones', '0 9,12,15 * * 1,2', 'select public.armar_liquidaciones();');
select cron.schedule('futfinder-recordar-pagos', '0 13 * * *', 'select public.recordar_pagos_a_recintos();');

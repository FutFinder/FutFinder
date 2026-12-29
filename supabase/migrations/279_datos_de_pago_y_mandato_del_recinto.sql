-- =============================================================
-- 279. DATOS DE PAGO, MANDATO Y DESCUENTO DE LA PASARELA
--
-- Primera entrega de los pagos a recintos. Diseño aprobado:
-- docs/superpowers/specs/2026-12-29-pagos-y-liquidaciones-a-recintos-design.md
--
--   1. El dueño entrega RUT y cuenta, y acepta que FutFinder cobre por él.
--   2. Tesorería confirma cada cuenta por teléfono. Cualquier cambio de la
--      cuenta vuelve a dejarla sin confirmar.
--   3. Cada reserva congela, al confirmarse, el descuento de la pasarela.
--   4. `mandato_recinto_obligatorio` (nace APAGADA) exige cuenta confirmada
--      y mandato vigente para publicar y para recibir reservas.
--
-- LOS DATOS BANCARIOS no tienen políticas ni privilegios de cliente: se leen
-- y escriben sólo por estas RPC, que piden verificación en dos pasos SIEMPRE,
-- también con `mfa_obligatoria_staff` apagada. Los avisos nunca los nombran.
--
-- No cambia reservas anteriores: las ya confirmadas no tienen descuento.
-- Idempotente. Pruebas: supabase/tests/279_*_test.sql
-- =============================================================

-- ── 1. Tablas ────────────────────────────────────────────────────
insert into public.feature_flags (nombre, activo, descripcion)
values ('mandato_recinto_obligatorio', false,
        'Exige cuenta confirmada y mandato vigente para publicar un recinto y recibir reservas. Encender antes del primer cobro real.')
on conflict (nombre) do nothing;

create table if not exists public.tesoreros (
    user_id uuid primary key references public.profiles(id) on delete cascade,
    nota text,
    created_at timestamptz not null default now()
);
comment on table public.tesoreros is
  'Quién ve cuentas bancarias y paga a los recintos (279). Distinto de moderadores a propósito. Se agrega por SQL.';

create table if not exists public.mandato_versiones (
    version text primary key,
    texto text not null check (length(texto) > 0),
    -- Desde este día la versión es exigible. Una versión nueva se publica
    -- con 30 días de plazo.
    exigible_desde date not null,
    created_at timestamptz not null default now()
);

create table if not exists public.recinto_mandatos (
    complejo_id uuid not null references public.complejos(id) on delete cascade,
    version text not null references public.mandato_versiones(version),
    aceptado_por uuid references public.profiles(id) on delete set null,
    -- Copia para que el acuerdo siga probándose si esa cuenta se elimina.
    aceptado_usuario text,
    titular_rut text,
    aceptado_at timestamptz not null default now()
);
create unique index if not exists recinto_mandatos_uidx
    on public.recinto_mandatos (complejo_id, version, aceptado_por);

create table if not exists public.recinto_datos_pago (
    complejo_id uuid primary key references public.complejos(id) on delete cascade,
    rut text,
    razon_social text,
    correo text,
    banco text,
    tipo_cuenta text check (tipo_cuenta in ('corriente', 'vista', 'ahorro')),
    numero_cuenta text,
    -- Lo fija tesorería; el dueño lo ve y no lo cambia.
    telefono_pagos text,
    -- Sube con cada cambio de la cuenta: confirmar exige la versión leída.
    version_cuenta integer not null default 0,
    cuenta_confirmada boolean not null default false,
    confirmada_at timestamptz,
    confirmada_por uuid references public.profiles(id) on delete set null,
    -- Sin llave a propósito: al borrar la cuenta tiene que seguir acá hasta
    -- que `tg_sale_un_dueno` lo lea.
    guardada_por uuid,
    updated_at timestamptz not null default now()
);

create index if not exists idx_recinto_mandatos_version on public.recinto_mandatos (version);
create index if not exists idx_recinto_mandatos_aceptado_por on public.recinto_mandatos (aceptado_por);
create index if not exists idx_recinto_datos_pago_confirmada_por on public.recinto_datos_pago (confirmada_por);

create table if not exists public.reserva_descuentos_pasarela (
    reserva_id uuid primary key references public.reservas(id) on delete cascade,
    base integer not null check (base >= 0),
    tasa numeric(6, 5) not null check (tasa between 0 and 1),
    iva_tasa numeric(5, 4) not null check (iva_tasa between 0 and 1),
    monto integer not null check (monto >= 0 and monto <= base),
    created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['tesoreros', 'mandato_versiones', 'recinto_mandatos',
                           'recinto_datos_pago', 'reserva_descuentos_pasarela'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

insert into public.mandato_versiones (version, texto, exigible_desde) values ('2026-12-29',
'1. Autorizas a FutFinder SpA a cobrar en tu nombre las reservas de tu recinto que se pagan en la app.

2. Por cada reserva jugada te transferimos el precio de la cancha y de tus adicionales, menos el costo de la pasarela de pago. Ese descuento se ve en cada reserva.

3. El cargo por servicio que paga el jugador es de FutFinder y no forma parte de tu precio.

4. Pagamos cada jueves, o el día hábil siguiente, lo jugado hasta el domingo anterior. La transferencia va a la cuenta que registraste, que debe estar a nombre del mismo RUT.

5. Tú emites el documento tributario por el arriendo de tu cancha y respondes por tus impuestos. FutFinder documenta su cargo por servicio y el descuento de la pasarela.

6. Si una reserva se cancela antes de jugarse, el jugador recupera su pago y no te descontamos nada.

7. Si un jugador reclama que la cancha no estaba disponible, podemos retener ese pago mientras lo revisamos contigo. Si el reclamo corresponde, le devolvemos su dinero y esa reserva no se te paga.

8. Si cambias tu cuenta bancaria, te llamamos para confirmarla antes de seguir pagando.

9. Puedes terminar este acuerdo cuando quieras despublicando tu recinto. Te pagamos igual lo que ya se haya jugado.

10. Si cambiamos estas condiciones o el costo de la pasarela, te avisamos con al menos 30 días.',
'2026-12-29')
on conflict (version) do nothing;

-- El tipo de aviso nuevo. La lista va completa (la lee `avisosCompletos.test.js`);
-- si a la base viva le quedara un tipo que acá falta, esto se detiene.
do $$
declare v_def text; v_falta text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_type_check';
  select string_agg(m[1], ', ') into v_falta
    from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''::text', 'g') m
   where m[1] <> all (array[
  'match_join', 'friend_request', 'moderacion',
  'friend_accept', 'message_new', 'match_reminder',
  'match_rate', 'join_request', 'join_approved',
  'join_rejected', 'match_cancelled', 'match_updated',
  'match_slot_free', 'waitlist_turn', 'match_left',
  'match_attendance', 'club_request', 'club_request_accepted',
  'club_request_rejected', 'club_member_joined', 'club_member_left',
  'club_invite_accepted', 'club_challenge', 'club_challenge_accepted',
  'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension',
  'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected',
  'club_match_published', 'club_match_reserva_omitida', 'club_match_change',
  'club_match_change_responded', 'club_match_cancelled', 'club_sancionado',
  'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado',
  'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada',
  'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada',
  'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada',
  'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago',
  'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido',
  'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio',
  'club_premium_vencido', 'club_pausa', 'reserva_parte_devuelta',
  'reserva_participante_salio', 'recinto_pagos'
]);
  if v_falta is not null then raise exception '279: faltan tipos de aviso: %', v_falta; end if;
end $$;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'match_join', 'friend_request', 'moderacion',
  'friend_accept', 'message_new', 'match_reminder',
  'match_rate', 'join_request', 'join_approved',
  'join_rejected', 'match_cancelled', 'match_updated',
  'match_slot_free', 'waitlist_turn', 'match_left',
  'match_attendance', 'club_request', 'club_request_accepted',
  'club_request_rejected', 'club_member_joined', 'club_member_left',
  'club_invite_accepted', 'club_challenge', 'club_challenge_accepted',
  'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension',
  'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected',
  'club_match_published', 'club_match_reserva_omitida', 'club_match_change',
  'club_match_change_responded', 'club_match_cancelled', 'club_sancionado',
  'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado',
  'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada',
  'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada',
  'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada',
  'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago',
  'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido',
  'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio',
  'club_premium_vencido', 'club_pausa', 'reserva_parte_devuelta',
  'reserva_participante_salio', 'recinto_pagos'
]));

-- ── 2. El descuento ──────────────────────────────────────────────
-- La única copia de la tasa. 3,19 % + IVA es la tarifa publicada de Flow:
-- se confirma en el panel del comercio antes del primer cobro real.
create or replace function public.descuento_pasarela_params()
returns json language sql immutable set search_path = public as $$
  select json_build_object('tasa', 0.0319, 'iva_tasa', 0.19);
$$;

create or replace function public.calcular_descuento_pasarela(p_base integer)
returns integer language sql immutable set search_path = public as $$
  select round(greatest(coalesce(p_base, 0), 0)
       * (public.descuento_pasarela_params()->>'tasa')::numeric
       * (1 + (public.descuento_pasarela_params()->>'iva_tasa')::numeric))::integer;
$$;

create or replace function public.tg_congelar_descuento_pasarela()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Las de antes de la 205 ya pagan su comisión congelada: no pagan dos veces.
  if exists (select 1 from public.reserva_comisiones where reserva_id = new.id) then return null; end if;
  insert into public.reserva_descuentos_pasarela (reserva_id, base, tasa, iva_tasa, monto)
  values (new.id, new.precio_total,
          (public.descuento_pasarela_params()->>'tasa')::numeric,
          (public.descuento_pasarela_params()->>'iva_tasa')::numeric,
          public.calcular_descuento_pasarela(new.precio_total))
  on conflict (reserva_id) do nothing;
  return null;
end $$;

drop trigger if exists trg_congelar_descuento_pasarela on public.reservas;
create trigger trg_congelar_descuento_pasarela
  after update of estado on public.reservas
  for each row when (new.estado = 'confirmada' and old.estado is distinct from 'confirmada')
  execute function public.tg_congelar_descuento_pasarela();

-- Lo que se muestra: el congelado; antes de confirmar, el que tendría;
-- cancelada, nada.
create or replace function public.descuento_de_reserva(p_reserva_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.reserva_comisiones c where c.reserva_id = r.id) then 0
              when r.estado = 'confirmada' then coalesce(d.monto, 0)
              when r.estado in ('armando', 'procesando') then public.calcular_descuento_pasarela(r.precio_total)
              else 0 end
    from public.reservas r
    left join public.reserva_descuentos_pasarela d on d.reserva_id = r.id
   where r.id = p_reserva_id;
$$;

-- ── 3. Preguntas internas ────────────────────────────────────────
create or replace function public._exigir_dos_pasos()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'Para ver datos de pago necesitas la verificación en dos pasos.'
      using errcode = '42501', detail = 'MFA_REQUERIDA';
  end if;
end $$;

create or replace function public._exigir_dueno(p_complejo_id uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.complejo_admins
     where complejo_id = p_complejo_id and user_id = auth.uid() and rol = 'dueño') then
    raise exception 'Solo quien es dueño ve y cambia los datos de pago' using errcode = '42501';
  end if;
end $$;

create or replace function public._exigir_tesorero()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from public.tesoreros where user_id = auth.uid()) then
    raise exception 'NO_TESORERIA' using errcode = '42501';
  end if;
  perform public._exigir_dos_pasos();
end $$;

-- Vale la aceptación de quien HOY es dueño: si se va, el nuevo acepta otra vez.
create or replace function public.recinto_con_mandato(p_complejo_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.recinto_mandatos m
      join public.mandato_versiones v on v.version = m.version
      join public.complejo_admins a on a.complejo_id = m.complejo_id
                                   and a.user_id = m.aceptado_por and a.rol = 'dueño'
     where m.complejo_id = p_complejo_id
       and v.exigible_desde >= (
         select max(x.exigible_desde) from public.mandato_versiones x
          where x.exigible_desde <= (now() at time zone 'America/Santiago')::date));
$$;

create or replace function public.recinto_recibe_reservas(p_complejo_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not public.flag_activo('mandato_recinto_obligatorio')
      or (exists (select 1 from public.recinto_datos_pago
                   where complejo_id = p_complejo_id and cuenta_confirmada)
          and public.recinto_con_mandato(p_complejo_id));
$$;

create or replace function public.normaliza_rut(p_rut text)
returns text language plpgsql immutable set search_path = public as $$
declare
  v text := lower(regexp_replace(coalesce(p_rut, ''), '[.\-\s]', '', 'g'));
  v_n text; s integer := 0; m integer := 2; i integer; r integer;
begin
  if v !~ '^[0-9]{7,8}[0-9k]$' then return null; end if;
  v_n := left(v, length(v) - 1);
  for i in reverse length(v_n) .. 1 loop
    s := s + substr(v_n, i, 1)::integer * m;
    m := case when m = 7 then 2 else m + 1 end;
  end loop;
  r := 11 - s % 11;
  if right(v, 1) <> (case r when 11 then '0' when 10 then 'k' else r::text end) then return null; end if;
  return ltrim(v_n, '0') || '-' || right(v, 1);
end $$;

-- A los dueños y a tesorería. NUNCA lleva datos bancarios: el aviso sale por
-- push y queda en la pantalla bloqueada.
create or replace function public._avisar_recinto_pagos(
  p_complejo_id uuid, p_titulo text, p_cuerpo text, p_titulo_tesoreria text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_nombre text;
begin
  select nombre into v_nombre from public.complejos where id = p_complejo_id;
  if v_nombre is null then return; end if;
  insert into public.notifications (user_id, type, title, body, data)
  select user_id, 'recinto_pagos', p_titulo, v_nombre || ': ' || p_cuerpo,
         jsonb_build_object('complejoId', p_complejo_id)
    from public.complejo_admins where complejo_id = p_complejo_id and rol = 'dueño';
  if p_titulo_tesoreria is not null then
    insert into public.notifications (user_id, type, title, body, data)
    select user_id, 'recinto_pagos', p_titulo_tesoreria, v_nombre || ': llama para confirmar la cuenta.',
           jsonb_build_object('tesoreria', true)
      from public.tesoreros;
  end if;
end $$;

-- ── 4. El dueño ──────────────────────────────────────────────────
-- Para el panel: qué falta, sin un solo dato bancario y sin pedir dos pasos.
create or replace function public.admin_estado_pago(p_complejo_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_d public.recinto_datos_pago; v_mandato boolean; v_ultima text;
begin
  -- Quien administra sin ser dueño sabe si se reciben reservas, no el porqué.
  if exists (select 1 from public.complejo_admins
              where complejo_id = p_complejo_id and user_id = auth.uid() and rol <> 'dueño') then
    return jsonb_build_object('ok', true, 'recibe', public.recinto_recibe_reservas(p_complejo_id));
  end if;
  perform public._exigir_dueno(p_complejo_id);
  select * into v_d from public.recinto_datos_pago where complejo_id = p_complejo_id;
  v_mandato := public.recinto_con_mandato(p_complejo_id);
  select version into v_ultima from public.mandato_versiones order by exigible_desde desc limit 1;
  return jsonb_build_object(
    'ok', true,
    'estado', case when v_d.numero_cuenta is null then 'faltan_datos'
                   when not v_mandato then 'falta_mandato'
                   when not v_d.cuenta_confirmada then 'por_confirmar'
                   else 'listo' end,
    'mandato_nuevo', v_mandato and not exists (
        select 1 from public.recinto_mandatos m
          join public.complejo_admins a on a.complejo_id = m.complejo_id and a.user_id = m.aceptado_por and a.rol = 'dueño'
         where m.complejo_id = p_complejo_id and m.version = v_ultima),
    'recibe', public.recinto_recibe_reservas(p_complejo_id),
    'obligatorio', public.flag_activo('mandato_recinto_obligatorio'));
end $$;

create or replace function public.admin_datos_pago(p_complejo_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_v public.mandato_versiones; v_out jsonb; v_acepto timestamptz;
begin
  perform public._exigir_dueno(p_complejo_id);
  perform public._exigir_dos_pasos();
  select * into v_v from public.mandato_versiones order by exigible_desde desc limit 1;
  select max(m.aceptado_at) into v_acepto
    from public.recinto_mandatos m
    join public.complejo_admins a on a.complejo_id = m.complejo_id and a.user_id = m.aceptado_por and a.rol = 'dueño'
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
end $$;

create or replace function public.admin_guardar_datos_pago(
  p_complejo_id uuid, p_rut text, p_razon_social text, p_correo text,
  p_banco text, p_tipo_cuenta text, p_numero_cuenta text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_rut text := public.normaliza_rut(p_rut);
  v_razon text := regexp_replace(trim(coalesce(p_razon_social, '')), '\s+', ' ', 'g');
  v_correo text := lower(trim(coalesce(p_correo, '')));
  v_banco text := trim(coalesce(p_banco, ''));
  v_numero text := regexp_replace(coalesce(p_numero_cuenta, ''), '[\s.\-]', '', 'g');
  v_a public.recinto_datos_pago; v_cambia boolean;
begin
  perform public._exigir_dueno(p_complejo_id);
  perform public._exigir_dos_pasos();
  if v_rut is null then
    return jsonb_build_object('ok', false, 'reason', 'Revisa el RUT: no coincide con su dígito verificador.');
  elsif length(v_razon) not between 3 and 120 then
    return jsonb_build_object('ok', false, 'reason', 'Escribe el nombre o razón social del titular.');
  elsif v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_correo) > 160 then
    return jsonb_build_object('ok', false, 'reason', 'Revisa el correo de facturación.');
  elsif length(v_banco) not between 3 and 60 then
    return jsonb_build_object('ok', false, 'reason', 'Elige el banco.');
  elsif coalesce(p_tipo_cuenta, '') not in ('corriente', 'vista', 'ahorro') then
    return jsonb_build_object('ok', false, 'reason', 'Elige el tipo de cuenta.');
  elsif v_numero !~ '^[0-9]{5,20}$' then
    return jsonb_build_object('ok', false, 'reason', 'Revisa el número de cuenta: son sólo números, entre 5 y 20.');
  end if;

  -- La fila existe antes de mirarla: dos guardados a la vez se esperan.
  insert into public.recinto_datos_pago (complejo_id) values (p_complejo_id) on conflict do nothing;
  select * into v_a from public.recinto_datos_pago where complejo_id = p_complejo_id for update;
  v_cambia := (v_a.rut, v_a.razon_social, v_a.banco, v_a.tipo_cuenta, v_a.numero_cuenta)
              is distinct from (v_rut, v_razon, v_banco, p_tipo_cuenta, v_numero);

  update public.recinto_datos_pago
     set rut = v_rut, razon_social = v_razon, correo = v_correo, banco = v_banco,
         tipo_cuenta = p_tipo_cuenta, numero_cuenta = v_numero, updated_at = now(),
         guardada_por = case when v_cambia then auth.uid() else guardada_por end,
         version_cuenta = version_cuenta + case when v_cambia then 1 else 0 end,
         cuenta_confirmada = cuenta_confirmada and not v_cambia,
         confirmada_at = case when v_cambia then null else confirmada_at end,
         confirmada_por = case when v_cambia then null else confirmada_por end
   where complejo_id = p_complejo_id;

  if v_cambia then
    perform public._avisar_recinto_pagos(p_complejo_id,
      case when v_a.numero_cuenta is null then 'Recibimos tus datos de pago' else 'Cambió la cuenta de pagos' end,
      case when v_a.numero_cuenta is null then 'te llamaremos para confirmar la cuenta.'
           else 'los pagos quedan detenidos hasta confirmarla por teléfono. Si no fuiste tú, escríbenos de inmediato.' end,
      'Cuenta de recinto por confirmar');
  end if;
  return jsonb_build_object('ok', true, 'cambio', v_cambia);
end $$;

create or replace function public.admin_aceptar_mandato(p_complejo_id uuid, p_version text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_dueno(p_complejo_id);
  perform public._exigir_dos_pasos();
  if p_version is distinct from (select version from public.mandato_versiones order by exigible_desde desc limit 1) then
    return jsonb_build_object('ok', false, 'reason', 'El acuerdo cambió mientras lo leías. Vuelve a abrir esta pantalla.');
  end if;
  insert into public.recinto_mandatos (complejo_id, version, aceptado_por, aceptado_usuario, titular_rut)
  values (p_complejo_id, p_version, auth.uid(),
          (select username from public.profiles where id = auth.uid()),
          (select rut from public.recinto_datos_pago where complejo_id = p_complejo_id))
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- ── 5. Tesorería ─────────────────────────────────────────────────
create or replace function public.soy_tesorero()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tesoreros where user_id = auth.uid());
$$;

create or replace function public.tesoreria_recintos()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_tesorero();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'nombre', c.nombre, 'comuna', c.comuna, 'publicado', c.publicado,
             'mandato', public.recinto_con_mandato(c.id),
             'telefono_pagos', d.telefono_pagos,
             -- El que dejó al pedir sumarse: una pista, no una verificación.
             'telefono_solicitud', (select s.telefono from public.autorizaciones_recinto z
                                      join public.solicitudes_recinto s on s.id = z.solicitud_id
                                     where z.complejo_id = c.id limit 1),
             'version_cuenta', d.version_cuenta,
             'cuenta_confirmada', coalesce(d.cuenta_confirmada, false),
             'datos', case when d.numero_cuenta is not null then jsonb_build_object(
                 'rut', d.rut, 'razon_social', d.razon_social, 'correo', d.correo, 'banco', d.banco,
                 'tipo_cuenta', d.tipo_cuenta, 'numero_cuenta', d.numero_cuenta) end)
           order by (d.numero_cuenta is not null and not d.cuenta_confirmada) desc nulls last, c.nombre)
      from public.complejos c
      left join public.recinto_datos_pago d on d.complejo_id = c.id
     where c.aprobado_futfinder or c.revision_pedida_at is not null or d.complejo_id is not null), '[]'::jsonb);
end $$;

create or replace function public.tesoreria_fijar_telefono(p_complejo_id uuid, p_telefono text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_t text := public.normaliza_telefono_cl(p_telefono);
begin
  perform public._exigir_tesorero();
  if v_t is null then
    return jsonb_build_object('ok', false, 'reason', 'Revisa el teléfono: son 9 dígitos y parte con 9.');
  end if;
  if not exists (select 1 from public.complejos where id = p_complejo_id) then
    return jsonb_build_object('ok', false, 'reason', 'Ese recinto ya no existe.');
  end if;
  insert into public.recinto_datos_pago (complejo_id, telefono_pagos) values (p_complejo_id, v_t)
  on conflict (complejo_id) do update set telefono_pagos = excluded.telefono_pagos, updated_at = now();
  return jsonb_build_object('ok', true, 'telefono', v_t);
end $$;

create or replace function public.tesoreria_confirmar_cuenta(p_complejo_id uuid, p_version integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_d public.recinto_datos_pago;
begin
  perform public._exigir_tesorero();
  select * into v_d from public.recinto_datos_pago where complejo_id = p_complejo_id for update;
  if v_d.numero_cuenta is null then
    return jsonb_build_object('ok', false, 'reason', 'Este recinto todavía no entrega su cuenta.');
  elsif v_d.telefono_pagos is null then
    return jsonb_build_object('ok', false, 'reason', 'Primero registra el teléfono de pagos y llama a ese número.');
  elsif v_d.version_cuenta is distinct from p_version then
    return jsonb_build_object('ok', false, 'reason', 'La cuenta cambió mientras la revisabas. Ahora ves la nueva: confírmala por teléfono.');
  end if;
  if not v_d.cuenta_confirmada then
    update public.recinto_datos_pago
       set cuenta_confirmada = true, confirmada_at = now(), confirmada_por = auth.uid(), updated_at = now()
     where complejo_id = p_complejo_id;
    perform public._avisar_recinto_pagos(p_complejo_id, 'Cuenta confirmada', 'ya podemos transferirte lo que se juegue.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ── 6. Se va un dueño ────────────────────────────────────────────
create or replace function public.tg_sale_un_dueno()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- La cuenta que anotó quien se va puede ser suya: se borra con su salida.
  update public.recinto_datos_pago
     set rut = null, razon_social = null, correo = null, banco = null, tipo_cuenta = null,
         numero_cuenta = null, telefono_pagos = null, guardada_por = null,
         cuenta_confirmada = false, confirmada_at = null, confirmada_por = null,
         version_cuenta = version_cuenta + 1, updated_at = now()
   where complejo_id = old.complejo_id and guardada_por = old.user_id;
  if found then
    perform public._avisar_recinto_pagos(old.complejo_id, 'Agrega tus datos de pago',
      'quien anotó la cuenta ya no es dueño del recinto y la borramos. Agrega la nueva.', 'Recinto sin cuenta de pagos');
    return null;
  end if;
  update public.recinto_datos_pago
     set cuenta_confirmada = false, confirmada_at = null, confirmada_por = null,
         version_cuenta = version_cuenta + 1, updated_at = now()
   where complejo_id = old.complejo_id and numero_cuenta is not null;
  if found then
    perform public._avisar_recinto_pagos(old.complejo_id, 'Confirma tus datos de pago',
      'cambió quién es dueño del recinto. Revisa la cuenta y el acuerdo de pagos.', 'Cuenta de recinto por confirmar');
  end if;
  return null;
end $$;

drop trigger if exists trg_sale_un_dueno on public.complejo_admins;
create trigger trg_sale_un_dueno after delete on public.complejo_admins
  for each row when (old.rol = 'dueño') execute function public.tg_sale_un_dueno();
drop trigger if exists trg_deja_de_ser_dueno on public.complejo_admins;
create trigger trg_deja_de_ser_dueno after update of rol on public.complejo_admins
  for each row when (old.rol = 'dueño' and new.rol <> 'dueño') execute function public.tg_sale_un_dueno();

-- ── 7. Lo que ya existe, con la regla nueva ──────────────────────
-- Se edita el cuerpo VIVO (mismo método que la 166 y la 167) y se exige
-- encontrar el texto: si otra migración lo cambió, esto falla y no adivina.
create or replace function pg_temp.editar(p_fn text, p_busca text, p_pone text, p_ya text)
returns void language plpgsql as $$
declare v_oid oid; v_def text; v_n integer := 0;
begin
  for v_oid in select oid from pg_proc where proname = p_fn and pronamespace = 'public'::regnamespace loop
    v_n := v_n + 1;
    v_def := pg_get_functiondef(v_oid);
    if position(p_ya in v_def) > 0 then continue; end if;
    if v_def !~ p_busca then raise exception '279: no encontré el texto a cambiar en %', p_fn; end if;
    execute regexp_replace(v_def, p_busca, p_pone, 'g');
  end loop;
  if v_n = 0 then raise exception '279: no existe %', p_fn; end if;
end $$;

do $$
declare f text;
begin
  -- Buscar, ver horas, crear, pagar y confirmar: donde se exige «publicado».
  foreach f in array array['buscar_complejos', 'complejos_libres_en', 'get_disponibilidad_cancha',
      'crear_reserva', 'autorizar_cobro_reserva', 'confirmar_reserva_interna', 'confirmar_pago',
      'iniciar_carga_saldo'] loop
    perform pg_temp.editar(f, '\mc\.publicado\M', 'c.publicado and public.recinto_recibe_reservas(c.id)', 'recinto_recibe_reservas');
  end loop;

  -- Publicar: último requisito, con lo que falta por su nombre.
  perform pg_temp.editar('admin_publicar_complejo',
    '(raise exception ''FutFinder todavía no aprueba este recinto[^;]*;\s*end if;)',
    E'\\1\n\n        if not public.recinto_recibe_reservas(p_complejo_id) then\n'
    || E'            raise exception ''Para publicar necesitas una cuenta confirmada y el acuerdo de pagos aceptado. Míralo en «Datos de pago».'';\n        end if;',
    'recinto_recibe_reservas');

  -- El último dueño no se va dejando el recinto a un administrador.
  perform pg_temp.editar('delete_my_account',
    'where o\.complejo_id = a\.complejo_id and o\.user_id <> v_uid\)',
    'where o.complejo_id = a.complejo_id and o.user_id <> v_uid and (a.rol <> ''dueño'' or o.rol = ''dueño''))',
    'a.rol <> ''dueño''');
  perform pg_temp.editar('delete_my_account',
    'Administras el recinto «%» y nadie más lo hace\.',
    'Eres la única persona a cargo del recinto «%».', 'Eres la única persona a cargo');

  -- El dinero que ve el recinto.
  perform pg_temp.editar('admin_reserva_detalle',
    '''neto'', coalesce\(c\.base, r\.precio_total\) - coalesce\(c\.monto, 0\)',
    '''descuento_pasarela'', public.descuento_de_reserva(r.id), ''neto'', coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id)',
    'descuento_pasarela');
  perform pg_temp.editar('admin_reservas_proximas',
    'coalesce\(c\.base, r\.precio_total\) - coalesce\(c\.monto, 0\) as neto',
    'public.descuento_de_reserva(r.id) as descuento_pasarela, coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id) as neto',
    'descuento_pasarela');
  perform pg_temp.editar('admin_agenda_complejo',
    'coalesce\(sum\(coalesce\(cc\.base, r\.precio_total\) - coalesce\(cc\.monto, 0\)\)',
    'coalesce(sum(coalesce(cc.base, r.precio_total) - coalesce(cc.monto, 0) - public.descuento_de_reserva(r.id))',
    'cc.monto, 0) - public.descuento_de_reserva');
  perform pg_temp.editar('admin_agenda_complejo', '''neto_confirmado'',',
    '''descuento_confirmado'', coalesce(sum(public.descuento_de_reserva(r.id)) filter (where r.estado = ''confirmada''), 0), ''neto_confirmado'',',
    'descuento_confirmado');
  perform pg_temp.editar('admin_agenda_complejo',
    'coalesce\(c\.base, r\.precio_total\) - coalesce\(c\.monto, 0\) as neto',
    'public.descuento_de_reserva(r.id) as descuento_pasarela, coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id) as neto',
    'as descuento_pasarela');
end $$;

-- ── 8. Quién llama qué ───────────────────────────────────────────
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname in (
      'descuento_pasarela_params', 'calcular_descuento_pasarela', 'tg_congelar_descuento_pasarela',
      'descuento_de_reserva', '_exigir_dos_pasos', '_exigir_dueno', '_exigir_tesorero', 'recinto_con_mandato',
      'recinto_recibe_reservas', 'normaliza_rut', '_avisar_recinto_pagos', 'tg_sale_un_dueno',
      'admin_estado_pago', 'admin_datos_pago', 'admin_guardar_datos_pago', 'admin_aceptar_mandato',
      'soy_tesorero', 'tesoreria_recintos', 'tesoreria_fijar_telefono', 'tesoreria_confirmar_cuenta') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname in (
      'admin_estado_pago', 'admin_datos_pago', 'admin_guardar_datos_pago', 'admin_aceptar_mandato',
      'soy_tesorero', 'tesoreria_recintos', 'tesoreria_fijar_telefono', 'tesoreria_confirmar_cuenta') loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

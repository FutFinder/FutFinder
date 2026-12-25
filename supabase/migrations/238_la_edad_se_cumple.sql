-- =============================================================
-- 238. LA EDAD SE CUMPLE
--
-- `profiles.edad` guardaba el número del día del registro y la 177 impide
-- cambiarlo (era la forma de saltarse el rango de edad de un partido): quien
-- se registró con 17 seguía con 17 para siempre. La app YA pedía la fecha de
-- nacimiento completa, calculaba la edad y botaba la fecha.
--
--   1. La fecha se guarda, en una tabla aparte: `profiles` la lee cualquiera
--      con cuenta y a los demás sólo les toca ver la edad. Mismo patrón que
--      el teléfono (138) y la ubicación (139), pero su dueño sí la lee.
--   2. La escribe sólo `registrar_fecha_nacimiento`, una vez. Quien ya tenía
--      edad da una fecha que calce con ella: si no, este camino volvería a
--      abrir lo que cerró la 177.
--   3. `edad` queda como la copia calculada, y un cron la pone al día cada
--      madrugada. Así no cambia ninguna de las funciones que la leen.
--
-- Compatible con la app de antes: poner `edad` una primera vez con UPDATE
-- sigue funcionando; esa cuenta queda sin fecha hasta que la dé.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/238_la_edad_se_cumple_test.sql
-- =============================================================

create table if not exists public.perfil_nacimientos (
  user_id       uuid primary key references public.profiles(id) on delete cascade,
  fecha         date not null,
  registrada_at timestamptz not null default now()
);
alter table public.perfil_nacimientos enable row level security;
revoke all on public.perfil_nacimientos from public, anon, authenticated;
grant select on public.perfil_nacimientos to authenticated;

drop policy if exists perfil_nacimientos_propia on public.perfil_nacimientos;
create policy perfil_nacimientos_propia on public.perfil_nacimientos
  for select to authenticated using (user_id = (select auth.uid()));

-- Años cumplidos a un día dado. Quien nació un 29 de febrero los cumple el
-- 1 de marzo en los años que no son bisiestos, igual que en la app.
create or replace function public.edad_cumplida(p_nacimiento date, p_dia date)
returns integer
language sql
immutable
set search_path = public
as $$
  select extract(year from p_dia)::int - extract(year from p_nacimiento)::int
       - case when (extract(month from p_dia), extract(day from p_dia))
                 < (extract(month from p_nacimiento), extract(day from p_nacimiento))
              then 1 else 0 end;
$$;
revoke all on function public.edad_cumplida(date, date) from public, anon, authenticated;

create or replace function public.registrar_fecha_nacimiento(p_fecha date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_hoy     date := (now() at time zone 'America/Santiago')::date;
  v_antes   integer;
  v_creada  date;
  v_guardada public.perfil_nacimientos%rowtype;
  v_edad    integer;
begin
  if v_uid is null then
    raise exception 'Inicia sesión para guardar tu fecha de nacimiento.' using errcode = '42501';
  end if;

  -- El candado serializa dos toques: el segundo ve la fecha del primero.
  select edad, (created_at at time zone 'America/Santiago')::date
    into v_antes, v_creada
    from public.profiles where id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'sin_perfil', 'reason', 'No encontramos tu perfil.');
  end if;

  if p_fecha is null or p_fecha > v_hoy then
    return jsonb_build_object('ok', false, 'code', 'invalida', 'reason', 'Ingresa una fecha de nacimiento válida.');
  end if;
  v_edad := public.edad_cumplida(p_fecha, v_hoy);

  select * into v_guardada from public.perfil_nacimientos where user_id = v_uid;
  if found then
    if v_guardada.fecha = p_fecha then
      -- Reintento de quien no alcanzó a ver la respuesta, o una cuenta que ya
      -- existía y volvió a pasar por «Crear cuenta».
      return jsonb_build_object('ok', true, 'edad', v_antes,
        'cuenta_previa', v_guardada.registrada_at < now() - interval '1 hour');
    end if;
    return jsonb_build_object('ok', false, 'code', 'ya_registrada',
      'reason', 'Tu fecha de nacimiento ya quedó registrada. Si está mal, escríbenos a futfindercl@gmail.com.');
  end if;

  if v_antes is null then
    if v_edad < 14 then
      return jsonb_build_object('ok', false, 'code', 'fuera_de_rango', 'reason', 'FutFinder se puede usar desde los 14 años.');
    end if;
  -- La edad se escribió algún día entre que nació la cuenta y hoy: la fecha
  -- tiene que darla en ese tramo. Sin esto, alguien de 17 se declararía de 25.
  elsif v_edad < v_antes or public.edad_cumplida(p_fecha, v_creada) > v_antes then
    return jsonb_build_object('ok', false, 'code', 'no_calza',
      'reason', format('Esa fecha no calza con los %s años que registraste. Si están mal, escríbenos a futfindercl@gmail.com.', v_antes));
  end if;
  -- El mismo tope del CHECK de `profiles.edad`.
  if v_edad < 12 or v_edad > 99 then
    return jsonb_build_object('ok', false, 'code', 'fuera_de_rango', 'reason', 'Ingresa una fecha de nacimiento válida.');
  end if;

  insert into public.perfil_nacimientos (user_id, fecha) values (v_uid, p_fecha);
  update public.profiles set edad = v_edad where id = v_uid and edad is distinct from v_edad;
  return jsonb_build_object('ok', true, 'edad', v_edad, 'cuenta_previa', v_antes is not null);
end;
$$;
revoke all on function public.registrar_fecha_nacimiento(date) from public, anon;
grant execute on function public.registrar_fecha_nacimiento(date) to authenticated;

-- Quienes están de cumpleaños (y a quien se le haya saltado un día).
-- `privacy_visible_in_search` no se toca: al cumplir 18 se queda apagada y la
-- persona la enciende si quiere.
create or replace function public.actualizar_edades(
  p_hoy date default (now() at time zone 'America/Santiago')::date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  update public.profiles p
     set edad = least(public.edad_cumplida(n.fecha, p_hoy), 99)
    from public.perfil_nacimientos n
   where n.user_id = p.id
     and p.edad is distinct from least(public.edad_cumplida(n.fecha, p_hoy), 99);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.actualizar_edades(date) from public, anon, authenticated;

-- 04:10 UTC: la 1:10 en horario de verano de Chile y las 0:10 en invierno.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('futfinder-edades', '10 4 * * *', 'select public.actualizar_edades();');
  end if;
end $$;

-- =============================================================
-- FutFinder — 272: el recinto aprobado no cambia de identidad solo,
-- y los avisos al equipo no gastan el correo de los códigos.
--
-- 1. NOMBRE Y DIRECCIÓN DE UN RECINTO APROBADO. La aprobación del equipo
--    vale para el recinto que se revisó. La comuna y el mapa ya los cambia
--    sólo el equipo; el nombre y la dirección quedaban abiertos después de
--    aprobar. Va en un disparador, como los permisos de la 83, para que
--    cubra cualquier función que se agregue mañana. Descripción, fotos y
--    servicios siguen siendo del recinto. Sin sesión (el equipo por SQL)
--    pasa igual que en `puede_en_complejo`.
--
-- 2. CUPO DE CORREOS. Los avisos «reportaron un problema» y «quieren sumar
--    un recinto» salen del mismo proveedor que los códigos de registro. El
--    tope era por hora y por persona, y el de recintos no tenía. Ahora hay
--    tope por hora, por día y por persona, y uno diario entre todos, con un
--    cupo para cada aviso: uno no deja mudo al otro. El reporte y la
--    solicitud SE GUARDAN SIEMPRE; lo que se corta es sólo el correo.
-- =============================================================

create or replace function public.tg_recinto_aprobado()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is not null and old.aprobado_futfinder
     and (new.nombre, new.direccion, new.comuna, new.region, new.latitud, new.longitud)
         is distinct from
         (old.nombre, old.direccion, old.comuna, old.region, old.latitud, old.longitud)
  then
    raise exception 'El nombre y la dirección de un recinto aprobado los cambia el equipo de FutFinder. Escríbenos desde «Reportar un problema» y lo vemos contigo.';
  end if;
  return new;
end;
$function$;

drop trigger if exists tg_recinto_aprobado on public.complejos;
create trigger tg_recinto_aprobado
  before update of nombre, direccion, comuna, region, latitud, longitud on public.complejos
  for each row execute function public.tg_recinto_aprobado();

-- El orden importa: el cupo de todos se toca sólo si la persona todavía
-- tiene cupo propio. Al revés, una sola cuenta insistiendo lo agotaría.
create or replace function public._cupo_de_correo(p_cubo text, p_hora integer, p_dia integer, p_total integer)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return false;
  end if;
  if not public._limite_de_uso(v_uid::text, p_cubo, p_hora, 3600) then
    return false;
  end if;
  if not public._limite_de_uso(v_uid::text, p_cubo || '_dia', p_dia, 86400) then
    return false;
  end if;
  return public._limite_de_uso('todos', p_cubo || '_dia', p_total, 86400);
end;
$function$;

create or replace function public.limite_correo_de_reporte()
returns boolean
language sql
security definer
set search_path to 'public'
as $function$
  select public._cupo_de_correo('reporte_correo', 5, 8, 15);
$function$;

create or replace function public.limite_correo_de_solicitud()
returns boolean
language sql
security definer
set search_path to 'public'
as $function$
  select public._cupo_de_correo('solicitud_correo', 3, 5, 15);
$function$;

revoke all on function public.tg_recinto_aprobado() from public, anon, authenticated;
revoke all on function public._cupo_de_correo(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.limite_correo_de_reporte() from public, anon;
revoke all on function public.limite_correo_de_solicitud() from public, anon;
grant execute on function public.limite_correo_de_reporte() to authenticated, service_role;
grant execute on function public.limite_correo_de_solicitud() to authenticated, service_role;

notify pgrst, 'reload schema';

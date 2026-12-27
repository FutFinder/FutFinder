-- =============================================================
-- 252. UNA CUENTA SUSPENDIDA NO CAMBIA SU FOTO NI SU PORTADA
--
-- Auditoría profunda, error 166. A quien modera se le promete que la persona
-- suspendida no podrá «subir fotos», pero la 194 sólo cerró las galerías
-- (INSERT): la foto reportada se podía reemplazar por otra igual.
--
--   1. `profiles`: se rechaza poner una foto o portada NUEVA. Quitarla (null)
--      sigue permitido, y el resto del perfil se puede editar como antes.
--   2. Bucket `avatars`: tampoco se puede pisar un archivo ya subido (mismo
--      path, otra imagen), que habría saltado lo de arriba.
--
-- No toca datos. El mensaje es el mismo de la 194 y la app ya lo muestra.
-- Pruebas: supabase/tests/252_cuenta_suspendida_no_cambia_fotos_de_perfil_test.sql
-- =============================================================

drop trigger if exists a_bloqueo_por_moderacion_fotos on public.profiles;
create trigger a_bloqueo_por_moderacion_fotos
  before update of foto_url, banner_url on public.profiles
  for each row
  when ((new.foto_url is not null and new.foto_url is distinct from old.foto_url)
     or (new.banner_url is not null and new.banner_url is distinct from old.banner_url))
  execute function public.tg_bloqueo_por_moderacion();

-- La tabla de suspensiones no la lee ningún cliente: la política de Storage
-- pregunta por esta función, que sólo contesta por quien llama.
create or replace function public.estoy_suspendido_por_moderacion()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.moderacion_suspensiones
     where user_id = auth.uid() and hasta > now()
  );
$$;

revoke all on function public.estoy_suspendido_por_moderacion() from public, anon;
grant execute on function public.estoy_suspendido_por_moderacion() to authenticated;

drop policy if exists avatars_suspendida_no_pisa on storage.objects;
create policy avatars_suspendida_no_pisa on storage.objects
  as restrictive
  for update to authenticated
  using (bucket_id <> 'avatars' or not public.estoy_suspendido_por_moderacion());

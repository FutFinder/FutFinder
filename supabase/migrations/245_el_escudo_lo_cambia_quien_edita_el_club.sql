-- =============================================================
-- FutFinder migration 245: el escudo lo cambia quien edita el club
-- =============================================================
-- Auditoría profunda, #90.
--
-- `clubs_update` mira el permiso `editClub` (migración 119), pero las
-- políticas de Storage de `club-logos` (17 y 177) seguían exigiendo ser
-- administrador: el capitán delegado no podía subir el escudo ni la portada
-- y se le caía el guardado entero. Las cuatro pasan a la misma regla. La de
-- SELECT también: el upsert de Storage la necesita.
--
-- El club se compara como texto contra `clubs.id` para que una carpeta que no
-- sea un uuid no reviente la política.
--
-- Idempotente.
-- =============================================================

drop policy if exists club_logos_admin_upload on storage.objects;
drop policy if exists club_logos_admin_update on storage.objects;
drop policy if exists club_logos_admin_delete on storage.objects;
drop policy if exists club_logos_admin_select on storage.objects;
drop policy if exists club_logos_editor_insert on storage.objects;
drop policy if exists club_logos_editor_update on storage.objects;
drop policy if exists club_logos_editor_delete on storage.objects;
drop policy if exists club_logos_editor_select on storage.objects;

create policy club_logos_editor_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'club-logos' and exists (
    select 1 from public.clubs c
     where c.id::text = (storage.foldername(objects.name))[1]
       and public.tiene_permiso_de_club(c.id, (select auth.uid()), 'editClub')));

create policy club_logos_editor_update on storage.objects for update to authenticated
  using (bucket_id = 'club-logos' and exists (
    select 1 from public.clubs c
     where c.id::text = (storage.foldername(objects.name))[1]
       and public.tiene_permiso_de_club(c.id, (select auth.uid()), 'editClub')));

create policy club_logos_editor_delete on storage.objects for delete to authenticated
  using (bucket_id = 'club-logos' and exists (
    select 1 from public.clubs c
     where c.id::text = (storage.foldername(objects.name))[1]
       and public.tiene_permiso_de_club(c.id, (select auth.uid()), 'editClub')));

create policy club_logos_editor_select on storage.objects for select to authenticated
  using (bucket_id = 'club-logos' and exists (
    select 1 from public.clubs c
     where c.id::text = (storage.foldername(objects.name))[1]
       and public.tiene_permiso_de_club(c.id, (select auth.uid()), 'editClub')));

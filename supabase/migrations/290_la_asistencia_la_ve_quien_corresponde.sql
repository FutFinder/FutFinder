-- =============================================================
-- 290. LA ASISTENCIA DE UN PARTIDO LA VE QUIEN CORRESPONDE
--
--   · Una fila de la nómina con atraso o ausencia la ven su dueño, quien
--     organizó, quienes estaban en ese partido y los dos clubes. El resto de
--     la nómina se ve igual que antes.
--   · La tasa de asistencia del perfil se cuenta en el servidor
--     (`conteo_de_asistencias`) y no nombra partidos.
--
-- No cambia columnas ni permisos: una app instalada sigue leyendo igual.
-- Pruebas: supabase/tests/290_la_asistencia_la_ve_quien_corresponde_test.sql
-- =============================================================

-- Con `security definer` porque la política de `attendees` no puede consultar
-- `attendees`. Sólo responde por quien pregunta.
create or replace function public.ve_la_asistencia(p_match_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (select 1 from public.matches m
                  where m.id = p_match_id and m.id_organizador = auth.uid())
      or exists (select 1 from public.attendees a
                  where a.id_partido = p_match_id and a.id_jugador = auth.uid()
                    and a.estado in ('inscrito', 'confirmado_gps', 'no_asistio'))
      or exists (select 1 from public.matches m
                   join public.club_members cm on cm.club_id in (m.club_local_id, m.club_visitante_id)
                  where m.id = p_match_id and cm.user_id = auth.uid());
$function$;

revoke all on function public.ve_la_asistencia(uuid) from public, anon;
grant execute on function public.ve_la_asistencia(uuid) to authenticated, service_role;

drop policy if exists attendees_read_si_veo_el_partido on public.attendees;
create policy attendees_read_si_veo_el_partido on public.attendees
  for select to authenticated
  using (
    exists (select 1 from public.matches m where m.id = attendees.id_partido)
    and (
      (estado <> 'no_asistio' and coalesce(asistencia, 'asistio') = 'asistio')
      or id_jugador = (select auth.uid())
      or public.ve_la_asistencia(id_partido)
    )
  );

-- `null` si no puedo ver ese perfil. Un partido cancelado conserva la nómina,
-- pero no se jugó: no suma en `total`.
create or replace function public.conteo_de_asistencias(p_user uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
           'confirmadas', count(*) filter (where a.estado = 'confirmado_gps'),
           'ausencias',   count(*) filter (where a.estado = 'no_asistio'),
           'total',       count(*) filter (where a.estado in ('inscrito', 'confirmado_gps', 'no_asistio')
                                             and m.estado <> 'cancelado'))
    from public.profiles p
    left join public.attendees a on a.id_jugador = p.id
    left join public.matches m on m.id = a.id_partido
   where p.id = p_user
     and auth.uid() is not null
     and (p.id = auth.uid() or p.privacy_visible_in_search is true or public.perfil_relacionado(p.id))
   group by p.id;
$function$;

revoke all on function public.conteo_de_asistencias(uuid) from public, anon;
grant execute on function public.conteo_de_asistencias(uuid) to authenticated, service_role;

-- ============================================================
-- 266. Quitar el teléfono mientras no sea obligatorio (auditoría 179)
-- ============================================================
-- Quien registró su número cuando no hacía falta sólo podía cambiarlo o
-- eliminar la cuenta. Se puede quitar mientras `telefono_obligatorio` y
-- `telefono_verificacion_sms` estén apagados y el número no esté verificado
-- en `auth.users` (eso es la identidad de la cuenta, no se toca acá).
-- `mi_telefono()` suma `se_puede_quitar`: la app sólo muestra la opción si el
-- servidor lo dice, así funciona igual sin esta migración.

create or replace function public.mi_telefono()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'registrado', t.telefono is not null,
    'mascara', case when t.telefono is null then null
                    else '+56 9 •••• ' || right(t.telefono, 4) end,
    'verificado', t.verificado_at is not null or public.telefono_verificado(auth.uid()),
    'cumple', public.telefono_cumple(auth.uid()),
    'obligatorio', public.flag_activo('telefono_obligatorio'),
    'verificacion_sms', public.flag_activo('telefono_verificacion_sms'),
    'se_puede_quitar', t.telefono is not null
                       and not public.flag_activo('telefono_obligatorio')
                       and not public.flag_activo('telefono_verificacion_sms')
                       and not public.telefono_verificado(auth.uid()))
  from (select 1) x
  left join public.perfil_telefonos t on t.user_id = auth.uid();
$function$;

create or replace function public.quitar_telefono()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
  perform public._exigir_limite('quitar_telefono', 10, 3600);
  if public.flag_activo('telefono_obligatorio')
     or public.flag_activo('telefono_verificacion_sms')
     or public.telefono_verificado(v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'Tu número no se puede quitar: puedes cambiarlo por otro.');
  end if;
  delete from public.perfil_telefonos where user_id = v_uid;
  return jsonb_build_object('ok', true);
end
$function$;

revoke all on function public.quitar_telefono() from public, anon;
grant execute on function public.quitar_telefono() to authenticated;

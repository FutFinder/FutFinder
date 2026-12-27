-- Arnés de la migración 266. Todo dentro de una transacción que se revierte.
\set ON_ERROR_STOP on
begin;
\i supabase/migrations/266_quitar_el_telefono.sql

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000026601', 'uno266@ejemplo.test'),
  ('00000000-0000-0000-0000-000000026602', 'dos266@ejemplo.test');
insert into public.perfil_telefonos (user_id, telefono) values
  ('00000000-0000-0000-0000-000000026601', '+56900026601'),
  ('00000000-0000-0000-0000-000000026602', '+56900026602');
update public.feature_flags set activo = false
 where nombre in ('telefono_obligatorio', 'telefono_verificacion_sms');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000026601","role":"authenticated"}', true);

do $$
declare r jsonb;
begin
  assert (public.mi_telefono() ->> 'se_puede_quitar')::boolean, 'debería poder quitarlo';
  r := public.quitar_telefono();
  assert (r ->> 'ok')::boolean, r::text;
  assert not (public.mi_telefono() ->> 'registrado')::boolean, 'sigue registrado';
end $$;

reset role;
do $$
begin
  assert exists (select 1 from public.perfil_telefonos where user_id = '00000000-0000-0000-0000-000000026602'),
    'borró el número de otra persona';
  assert not has_function_privilege('anon', 'public.quitar_telefono()', 'execute'), 'anon la ejecuta';
end $$;

update public.feature_flags set activo = true where nombre = 'telefono_obligatorio';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000026602","role":"authenticated"}', true);
do $$
begin
  assert not (public.mi_telefono() ->> 'se_puede_quitar')::boolean, 'obligatorio: no se ofrece';
  assert not (public.quitar_telefono() ->> 'ok')::boolean, 'obligatorio: no se quita';
  assert (public.mi_telefono() ->> 'registrado')::boolean, 'lo borró igual';
end $$;

select '266 OK' as resultado;
rollback;

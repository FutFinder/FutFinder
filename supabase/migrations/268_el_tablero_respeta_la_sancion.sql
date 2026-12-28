-- =============================================================
-- FutFinder migration 268: el tablero abierto respeta la sanción
-- =============================================================
-- Un club sancionado no puede enviar ni aceptar desafíos directos (47), pero
-- sí podía publicar en el tablero abierto y responder publicaciones ajenas.
-- El rechazo llegaba recién al aceptar: el otro club elegía una respuesta y
-- le decían que ese club no podía jugar.
--
-- Ahora se rechaza al publicar, al responder y al volver a postular una
-- respuesta retirada. Que quien publicó deshaga un rechazo sobre un club
-- sancionado se rechaza también, con el texto que habla del otro club.
-- Editar o retirar lo ya publicado sigue permitido.
--
-- Security definer porque `club_esta_sancionado()` está revocada de
-- `authenticated`; el disparador no necesita EXECUTE del cliente (47b).
-- Idempotente. Pruebas: supabase/tests/268_el_tablero_respeta_la_sancion_test.sql
-- =============================================================

create or replace function public.club_open_challenges_valida_sancion()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
    v_fin timestamptz;
begin
    if not public.club_esta_sancionado(new.club_id) then
        return new;
    end if;

    if tg_op = 'UPDATE' and old.estado = 'rechazada' then
        raise exception 'Ese club está sancionado y no puede jugar desafíos por ahora'
            using errcode = 'check_violation';
    end if;

    select max(fin_at) into v_fin from public.club_sanctions
     where club_id = new.club_id
       and estado in ('vigente', 'provisional')
       and fin_at > now();
    raise exception 'Tu club está sancionado hasta el % y no puede publicar ni responder desafíos',
        coalesce(to_char(v_fin at time zone 'America/Santiago', 'DD/MM/YYYY'), 'que termine la sanción')
        using errcode = 'check_violation';
end;
$function$;

revoke all on function public.club_open_challenges_valida_sancion() from public, anon, authenticated;

drop trigger if exists trg_club_open_challenges_valida_sancion on public.club_open_challenges;
create trigger trg_club_open_challenges_valida_sancion
    before insert on public.club_open_challenges
    for each row execute function public.club_open_challenges_valida_sancion();

drop trigger if exists trg_club_open_responses_valida_sancion on public.club_open_challenge_responses;
create trigger trg_club_open_responses_valida_sancion
    before insert on public.club_open_challenge_responses
    for each row execute function public.club_open_challenges_valida_sancion();

drop trigger if exists trg_club_open_responses_valida_sancion_vuelve on public.club_open_challenge_responses;
create trigger trg_club_open_responses_valida_sancion_vuelve
    before update of estado on public.club_open_challenge_responses
    for each row when (new.estado = 'pendiente' and old.estado in ('retirada', 'rechazada'))
    execute function public.club_open_challenges_valida_sancion();

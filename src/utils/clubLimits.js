/**
 * Topes de un club según su plan (migración 208).
 *
 *                    gratis   premium
 *   integrantes        15       26
 *   administradores     2        5
 *   capitanes           2        5
 *
 * Vive acá y no en `services/clubs.js` porque lo necesita código que se
 * prueba sin red: ese servicio importa `./supabase` sin extensión, que solo
 * resuelve Metro, así que requerirlo bajo `node --test` falla. El servicio lo
 * re-exporta para que sus llamadores no cambien.
 *
 * El servidor manda: `check_club_limits()`, colgado del trigger
 * `trg_check_club_limits` sobre `club_members`, valida estos mismos números
 * según `clubs.plan` y lanza excepción si se pasan. Estos son para AVISAR
 * antes, no para autorizar.
 *
 * NO CONFUNDIR con `check_user_club_limit()` de la migración 24, que es otra
 * cosa: limita a 3 los clubes a los que puede pertenecer UN JUGADOR. Este
 * archivo no habla de eso.
 */
export const LIMITES_POR_PLAN = Object.freeze({
  gratis: Object.freeze({ miembros: 15, admins: 2, capitanes: 2 }),
  premium: Object.freeze({ miembros: 26, admins: 5, capitanes: 5 }),
});

/**
 * ¿El club es Premium? Lee `plan`; un club sin el dato (una consulta que no
 * lo pidió, o la base sin la 208) cuenta como gratis, que es el tope que el
 * servidor le va a aplicar.
 */
export function esClubPremium(club) {
  return club?.plan === 'premium';
}

/** Los topes que le corresponden a un club, o a un plan dado como texto. */
export function limitesDelClub(clubOPlan) {
  const plan = typeof clubOPlan === 'string' ? clubOPlan : clubOPlan?.plan;
  return plan === 'premium' ? LIMITES_POR_PLAN.premium : LIMITES_POR_PLAN.gratis;
}

/**
 * Leer la sesión al abrir la app: «no hay sesión» no es lo mismo que «no
 * pude renovarla porque no hay señal».
 *
 * Con el token vencido y sin red, `getSession()` responde `session: null` MÁS
 * un error de red, y la sesión sigue guardada en el equipo. Leerlo como «sin
 * sesión» mostraba la portada con «Crear cuenta» a quien ya tenía cuenta.
 *
 * Puro: sin React ni Supabase, para probarlo en Node.
 */
const PARECE_DE_RED = /network|fetch|load failed|timeout|offline|revisa tu internet/i;

export function esFalloDeRed(error) {
  if (!error) return false;
  return error.name === 'AuthRetryableFetchError' || PARECE_DE_RED.test(String(error.message || ''));
}

/** @returns {{ session: object|null, sinConexion: boolean }} */
export function leerRespuestaDeSesion(respuesta) {
  const session = respuesta?.data?.session ?? null;
  return { session, sinConexion: !session && esFalloDeRed(respuesta?.error) };
}

export const CADA_CUANTO_REINTENTA_MS = 15000;

/**
 * Hace que la próxima lectura vuelva a pedir la renovación en vez de recibir
 * el fallo guardado (`REFRESH_FAILURE_COOLDOWN_MS` de @supabase/auth-js).
 */
export function olvidarFalloDeRenovacion(auth) {
  if (auth && 'lastRefreshFailure' in auth) auth.lastRefreshFailure = null;
}

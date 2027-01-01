/*
 * Lo que se le dice a la persona cuando el servidor rechaza una foto.
 *
 * Storage no manda el texto que escribe la base: un rechazo del tope de
 * subidas (migración 274) llega como «database error, code: P0001», y uno de
 * permisos como «new row violates row-level security policy». Los dos
 * terminaban tal cual en la pantalla.
 */
export const TOPE_DE_SUBIDAS =
  'Llegaste al límite de fotos por ahora. Prueba de nuevo mañana o borra alguna que ya no uses.';
export const SUBIDA_SIN_PERMISO = 'No tienes permiso para cambiar esta foto.';
export const SUBIDA_SUSPENDIDA =
  'Tu cuenta está suspendida por una revisión de moderación y por ahora no puede subir fotos. Si crees que es un error, escríbenos a futfindercl@gmail.com.';
export const SUBIDA_FALLIDA = 'No pudimos subir la foto. Revisa tu conexión e intenta de nuevo.';

export function errorDeSubida(error) {
  if (!error) return null;
  const texto = String(error.message || '');
  let message = SUBIDA_FALLIDA;
  if (/P0001/.test(texto)) message = TOPE_DE_SUBIDAS;
  else if (/row-level security/i.test(texto)) message = SUBIDA_SIN_PERMISO;
  return { message, original: error };
}

// Los buckets donde una suspensión vigente no deja subir (migración 283).
const CON_SUSPENSION = ['avatars', 'complejo-fotos'];

/**
 * Lo mismo, pero si el rechazo fue por la suspensión lo dice. Storage contesta
 * igual que sin permiso, así que se pregunta aparte; si no se puede saber,
 * queda el mensaje de siempre.
 */
export async function motivoDeSubida(error, bucket, preguntarSuspension) {
  const traducido = errorDeSubida(error);
  if (traducido?.message !== SUBIDA_SIN_PERMISO || !CON_SUSPENSION.includes(bucket)) return traducido;
  try {
    const { data } = await preguntarSuspension();
    return data === true ? { ...traducido, message: SUBIDA_SUSPENDIDA } : traducido;
  } catch {
    return traducido;
  }
}

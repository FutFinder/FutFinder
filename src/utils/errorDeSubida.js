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
export const SUBIDA_FALLIDA = 'No pudimos subir la foto. Revisa tu conexión e intenta de nuevo.';

export function errorDeSubida(error) {
  if (!error) return null;
  const texto = String(error.message || '');
  let message = SUBIDA_FALLIDA;
  if (/P0001/.test(texto)) message = TOPE_DE_SUBIDAS;
  else if (/row-level security/i.test(texto)) message = SUBIDA_SIN_PERMISO;
  return { message, original: error };
}

/**
 * El borrador de la propuesta oficial mientras se elige cancha en Reservas.
 *
 * POR QUÉ (auditoría de flujos, B9). «Elegir de FutFinder» tiene que ir a la
 * pestaña Reservas, que vive debajo de todo; para llegar se sacan de encima
 * el formulario y el chat. Lo que se había llenado (modalidad, nivel, cupos,
 * cuota, instrucciones…) se perdía, y al volver con la cancha elegida el
 * formulario aparecía en blanco salvo la cancha.
 *
 * Se guarda en memoria por desafío y se toma UNA vez al volver a abrir la
 * propuesta. Caduca a la media hora, igual que la intención de reserva
 * (`intencionDeReserva.js`): después de eso ya no es «lo que estaba
 * llenando», es una sorpresa.
 */

export const VIGENCIA_BORRADOR_MS = 30 * 60 * 1000;

const borradores = new Map();

/** Guarda el borrador de `challengeId`. Sin id o sin datos no guarda nada. */
export function guardarBorradorPropuesta(challengeId, datos, ahora = Date.now()) {
  if (!challengeId || !datos || typeof datos !== 'object') return false;
  borradores.set(String(challengeId), { datos: { ...datos }, guardadoEn: ahora });
  return true;
}

/**
 * Devuelve el borrador vigente de `challengeId` y lo borra (se toma una sola
 * vez). Caducado o inexistente: `null`.
 */
export function tomarBorradorPropuesta(challengeId, ahora = Date.now()) {
  if (!challengeId) return null;
  const clave = String(challengeId);
  const b = borradores.get(clave);
  borradores.delete(clave);
  if (!b) return null;
  if (ahora - b.guardadoEn > VIGENCIA_BORRADOR_MS) return null;
  return b.datos;
}

/** Olvida el borrador (al enviar la propuesta). */
export function olvidarBorradorPropuesta(challengeId) {
  if (challengeId) borradores.delete(String(challengeId));
}

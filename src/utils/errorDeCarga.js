/*
 * Lo que responde el servidor cuando de verdad no hay nada que mostrar: cero
 * filas (`PGRST116`), «ya no existe» (`P0002`) o «no es de tus clubes»
 * (`42501`). Cualquier otro fallo es que no se pudo leer, y ahí corresponde
 * ofrecer «Reintentar» en vez de afirmar que desapareció.
 */
const RESPUESTAS_DEFINITIVAS = ['PGRST116', 'P0002', '42501'];

export function noSePudoCargar(...errores) {
  return errores.some((e) => !!e && !RESPUESTAS_DEFINITIVAS.includes(e.code));
}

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

/*
 * El texto que va bajo «No pudimos cargar…». Sin red, postgrest-js no lanza:
 * devuelve `message: "TypeError: Failed to fetch"` (en Safari, «Load failed»),
 * y eso llegaba tal cual a la pantalla. Sólo se muestra lo que escribió la
 * propia base en español (`RAISE` → P0001); el resto, el texto de respaldo.
 */
export function textoDeFalloDeCarga(error, respaldo = 'Revisa tu conexión e intenta de nuevo.') {
  if (error?.code === 'P0001' && typeof error.message === 'string' && error.message.trim()) {
    return error.message;
  }
  return respaldo;
}

/**
 * Correr un guardado en pasos sin que la pantalla se quede cargando para
 * siempre.
 *
 * EL FALLO (2026-12-08): en un iPhone, «Guardar cambios» de Editar club se
 * quedó girando más de un minuto y no llegó nada al servidor (los registros
 * muestran que la red funcionaba hasta un segundo antes). La pantalla hacía
 * `await` de cada paso —subir el logo, subir el banner, guardar los datos—
 * sin `try/catch` y sin tiempo límite: un paso que lanza en vez de devolver
 * `{ error }`, o que nunca responde, dejaba `saving` en `true` para siempre
 * y sin decir nada.
 *
 * Acá cada paso corre con su tiempo límite y su `try/catch`, y el resultado
 * dice QUÉ paso falló: el mensaje que ve la persona lo nombra, así que si
 * vuelve a pasar sabemos dónde mirar.
 *
 * Puro —sin React ni Supabase— para probarlo con `node --test`.
 */

/** Lo que espera un paso antes de darlo por perdido. */
export const LIMITE_PASO_MS = 60000;

/** Una promesa que se rechaza si no termina en `ms`. */
export function conLimite(promesa, ms) {
  let reloj;
  const vencida = new Promise((_, rechazar) => {
    reloj = setTimeout(() => {
      const e = new Error('No respondió a tiempo');
      e.tiempoAgotado = true;
      rechazar(e);
    }, ms);
  });
  return Promise.race([Promise.resolve().then(promesa), vencida]).finally(() => clearTimeout(reloj));
}

/**
 * Corre `pasos` ([{ nombre, fn }]) en orden. Cada `fn` devuelve una promesa
 * de `{ error?, ... }`. Se detiene en el primero que falla —por `error`,
 * porque lanzó o porque se acabó el tiempo— y devuelve
 * `{ error, paso, resultado }`. Sin fallas, `error` es `null` y `resultado`
 * es lo que devolvió el último paso.
 */
export async function correrPasos(pasos, { limiteMs = LIMITE_PASO_MS } = {}) {
  let resultado = null;
  for (const { nombre, fn } of pasos) {
    try {
      resultado = (await conLimite(fn, limiteMs)) || {};
    } catch (e) {
      return { error: e || new Error('Error desconocido'), paso: nombre, resultado: null };
    }
    if (resultado.error) return { error: resultado.error, paso: nombre, resultado };
  }
  return { error: null, paso: null, resultado };
}

/** «No se pudo subir el banner: …» para el banner de error. */
export function mensajeDePaso(paso, error) {
  const detalle = error?.tiempoAgotado
    ? 'no respondió a tiempo. Revisa tu conexión e inténtalo de nuevo.'
    : error?.message || 'algo salió mal. Inténtalo de nuevo.';
  // TEMPORAL (2026-12-12): el diagnóstico de la subida, si lo trae.
  const diagnostico = error?.diagnostico ? ` (diagnóstico: ${error.diagnostico})` : '';
  return `No se pudo ${paso}: ${detalle}${diagnostico}`;
}

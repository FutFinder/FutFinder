/**
 * Medidas de la barra de pestañas (`MainTabs`), para que las pantallas que
 * viven debajo de ella sepan cuánto espacio dejar al final de su scroll.
 *
 * La barra es absoluta: se dibuja ENCIMA del contenido. Si una pantalla no
 * reserva este espacio, lo último del scroll queda tapado por la barra o por
 * el «+» del centro, que sobresale por arriba de ella. Así pasó con «Publicar
 * un partido» en la pestaña Partidos.
 *
 * Es puro —sin React— para probarlo sin montar la navegación.
 */

/** Alto de la barra sin el área segura de abajo. */
export const ALTO_BARRA = 88;

/** El «+» mide 58 y está corrido 20 hacia arriba (`-top-5`): eso sobresale. */
export const SOBRESALE_CREAR = 20;

/** Aire entre lo último del scroll y el «+». */
const AIRE = 16;

/**
 * Relleno inferior que necesita el contenido de una pestaña para que lo
 * último quede visible y se pueda tocar por encima de la barra y del «+».
 * @param {number} insetInferior  `useSafeAreaInsets().bottom`
 */
export function espacioBajoLaBarra(insetInferior = 0) {
  const inset = Number.isFinite(insetInferior) && insetInferior > 0 ? insetInferior : 0;
  return ALTO_BARRA + SOBRESALE_CREAR + AIRE + inset;
}

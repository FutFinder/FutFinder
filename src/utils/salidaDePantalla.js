/**
 * ¿La remoción que avisa `beforeRemove` es un «volver»?
 *
 * Sólo `GO_BACK` y `POP` lo son (flecha, gesto del sistema, botón de Android).
 * Un push que lleva a una pestaña (`navigate Main` con `pop`) o un `replace`
 * también remueven la pantalla, y quien los trataba como «atrás» retrocedía un
 * paso del formulario y se tragaba la navegación.
 */
export function esIntentoDeVolver(accion) {
  return accion?.type === 'GO_BACK' || accion?.type === 'POP';
}

/** ¿Hay marcas de asistencia distintas de las guardadas? */
export function hayMarcasSinGuardar(marcas = {}, guardadas = {}) {
  return Object.keys(marcas).some((id) => marcas[id] !== guardadas[id]);
}

/** ¿El formulario difiere de como se abrió? Compara texto, sin espacios de borde. */
export function formularioCambiado(actual, inicial) {
  if (!actual || !inicial) return false;
  const limpio = (v) => (typeof v === 'string' ? v.trim() : JSON.stringify(v ?? null));
  return Object.keys({ ...inicial, ...actual }).some((k) => limpio(actual[k]) !== limpio(inicial[k]));
}

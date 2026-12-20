/** Lo que el servidor cobra sin TrueScore (`swap_match` y `cancel_match_and_join`, 134). */
export const COSTO_CAMBIO_SIN_TRUESCORE = { salir: 3, cancelar: 25 };

/** La frase del costo que va en la confirmación de «cambiarte de partido». */
export function fraseCostoCambio(puntos, nombrePuntaje) {
  const n = Math.abs(Number(puntos) || 0);
  if (!n) return `No afecta tu ${nombrePuntaje}.`;
  return `Tu ${nombrePuntaje} baja ${n} ${n === 1 ? 'punto' : 'puntos'}.`;
}

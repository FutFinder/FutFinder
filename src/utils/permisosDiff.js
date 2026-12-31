/**
 * Qué excepciones hay que guardar de cada integrante.
 *
 * Sin excepción previa el permiso sigue al rol, así que una nueva en «no» es
 * un cambio: comparar valores a secas la confundía con «no había nada» y el
 * integrante conservaba lo que se le acababa de quitar.
 */
export function diffOverrides(original, actual, permisos) {
  const cambios = [];
  for (const uid of new Set([...Object.keys(original || {}), ...Object.keys(actual || {})])) {
    const antes = original?.[uid] || {};
    const ahora = actual?.[uid] || {};
    for (const p of permisos) {
      if (p in ahora && (!(p in antes) || !!antes[p] !== !!ahora[p])) {
        cambios.push({ userId: uid, permiso: p, activo: !!ahora[p] });
      }
    }
  }
  return cambios;
}

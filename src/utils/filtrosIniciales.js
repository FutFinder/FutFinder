/**
 * Con qué filtros parte Partidos.
 *
 * «Región y comuna» de Ajustes se guardaba (`pref_region`/`pref_comuna`) y
 * nadie la leía: Partidos partía siempre en «Cualquier región» (revisión como
 * jugador, 2026-11-30). Ahora, si la persona no eligió región, se parte en la
 * suya.
 *
 * LA COMUNA, SÓLO SI LA ELIGIÓ EN AJUSTES. La comuna donde vive (`comuna` del
 * perfil) dejaría fuera el partido de la comuna de al lado, y al principio
 * hay pocos: mejor toda la región.
 *
 * Una región que no está en la lista (texto viejo, otro formato) no se usa:
 * filtraría por algo que ningún partido tiene y la lista quedaría vacía.
 *
 * @param {object} filtros  los filtros actuales
 * @param {object|null} perfil  fila de `profiles`
 * @param {string[]} regionesValidas  nombres de `REGIONES`
 */
export function filtrosConPreferencia(filtros, perfil, regionesValidas = []) {
  if (!perfil || filtros?.region) return filtros;
  const region = perfil.pref_region || perfil.region || null;
  if (!region || !regionesValidas.includes(region)) return filtros;
  return { ...filtros, region, comuna: perfil.pref_comuna || null };
}

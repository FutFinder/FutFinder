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
 * filtraría por algo que ningún partido tiene y la lista quedaría vacía. Si es
 * la de Ajustes, se parte en la del perfil, sin comuna.
 *
 * «Todas las regiones», elegida a propósito en Ajustes, se respeta: sin eso no
 * había cómo volver a ver todo Chile, porque sin preferencia se parte en la
 * región del perfil.
 *
 * @param {object} filtros  los filtros actuales
 * @param {object|null} perfil  fila de `profiles`
 * @param {string[]} regionesValidas  nombres de `REGIONES`
 */
/** Valor de `pref_region` para quien quiere ver todo Chile. */
export const TODAS_LAS_REGIONES = 'Todas las regiones';

/**
 * Lo que la hoja «Región y comuna» de Ajustes trae marcado. La región es la que
 * de verdad filtra (la de Ajustes o, sin ella, la del perfil); la comuna, sólo
 * la elegida en Ajustes: precargar la del perfil la guardaba como filtro sin
 * que nadie la pidiera.
 */
export function ubicacionElegible(perfil, regionesValidas, comunasDe) {
  if (perfil?.pref_region === TODAS_LAS_REGIONES) return { region: TODAS_LAS_REGIONES, comuna: '' };
  const region = [perfil?.pref_region, perfil?.region]
    .find((r) => r && regionesValidas.includes(r)) || '';
  const comuna = perfil?.pref_comuna || '';
  return { region, comuna: region && comunasDe(region).includes(comuna) ? comuna : '' };
}

/**
 * Con qué región abren «Crear club» y «Publicar partido»: la de la persona
 * (la de Ajustes o la del perfil), y `porDefecto` si no eligió ninguna.
 * Abrían siempre en la Metropolitana (2026-12-29).
 */
export function regionParaFormulario(perfil, regionesValidas, porDefecto) {
  return [perfil?.pref_region, perfil?.region].find((r) => r && regionesValidas.includes(r)) || porDefecto;
}

export function filtrosConPreferencia(filtros, perfil, regionesValidas = []) {
  if (!perfil || filtros?.region || perfil.pref_region === TODAS_LAS_REGIONES) return filtros;
  const region = [perfil.pref_region, perfil.region].find((r) => r && regionesValidas.includes(r));
  if (!region) return filtros;
  // La comuna elegida pertenece a la región elegida: con la del perfil, no.
  const descartada = perfil.pref_region && perfil.pref_region !== region;
  return { ...filtros, region, comuna: descartada ? null : perfil.pref_comuna || null };
}

/**
 * Partidos queda montada como pestaña: cada vez que vuelve al frente relee la
 * preferencia. Sólo toca los filtros si la preferencia CAMBIÓ desde la última
 * vez; así no deshace lo que la persona eligió a mano en el buscador.
 *
 * `anterior` es la `clave` devuelta la vez pasada, o `null` al entrar.
 */
export function filtrosTrasReleerPreferencia(filtros, perfil, anterior, regionesValidas = []) {
  if (!perfil) return { filtros, clave: anterior };
  const clave = JSON.stringify([perfil.pref_region, perfil.pref_comuna, perfil.region].map((v) => v || null));
  if (clave === anterior) return { filtros, clave };
  const base = anterior === null ? filtros : { ...filtros, region: null, comuna: null };
  return { filtros: filtrosConPreferencia(base, perfil, regionesValidas), clave };
}

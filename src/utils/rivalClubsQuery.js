import { slugClub } from './clubEdit.js';

/**
 * Construcción pura de la consulta de clubes candidatos a rival.
 *
 * Vive acá, sin importar nada de Supabase, para poder probar con un
 * cliente falso que la exclusión de los clubes propios viaja DENTRO de la
 * consulta y no como un `filter()` posterior en JavaScript. La diferencia
 * importa: filtrar después trae las filas igual, deja los clubes propios
 * al alcance de cualquiera que mire la respuesta de red, y descuadra el
 * `limit` (pides 30, excluyes 2, muestras 28 y parece que no hay más).
 *
 * Esta es solo la primera de las tres capas que exige el enunciado. Las
 * otras dos son `listRivalCandidates()` en src/services/clubs.js y, sobre
 * todo, el trigger `club_challenges_valida_rival()` de la migración 41,
 * que es el único que de verdad impide desafiar a un club propio: un
 * cliente modificado puede saltarse esta consulta, pero no el trigger.
 */

/**
 * Columnas mínimas para pintar una tarjeta de club rival.
 *
 * `tema` está acá porque la tarjeta se pinta con el color del RIVAL, no con
 * el del club que la mira: el carrusel «Buscar rivales» vive dentro de «Mi
 * club», y sin esta columna dos clubes con temas distintos se contaminarían
 * en la misma pantalla. Requiere la migración 53; `listRivalCandidates()`
 * reintenta sin ella si todavía no está aplicada.
 */
export const RIVAL_CLUB_COLUMNS =
  'id, nombre, slug, foto_url, region, comuna, verificado, modalidad, tema, nivel, categoria';

// En LIKE `%`, `_` y `\\` son comodines; dentro de las comillas de PostgREST
// `\\` y `"` van escapados otra vez.
const literalLike = (t) => t.replace(/[\\%_]/g, '\\$&');
const entreComillas = (t) => `"${t.replace(/["\\]/g, '\\$&')}"`;

/**
 * Busca por nombre sin exigir tildes: `ilike` las distingue, pero el `slug`
 * se guarda sin ellas. Se mira en los dos.
 */
export function filtrarPorNombre(q, texto) {
  const t = String(texto || '').trim();
  if (!t) return q;
  const partes = [`nombre.ilike.${entreComillas(`%${literalLike(t)}%`)}`];
  const slug = slugClub(t);
  if (slug) partes.push(`slug.ilike.${entreComillas(`%${slug}%`)}`);
  return q.or(partes.join(','));
}

/**
 * Los ids de los clubes más cercanos a `base`. La base no sabe de distancias
 * (salen del centro de cada comuna), así que se ordena acá, sobre todos los
 * de la región y no sobre los últimos creados.
 */
export function idsPorCercania(base, clubes, distancia, limit = 30) {
  const km = (c) => distancia(base, c) ?? Infinity;
  return (clubes || [])
    .map((c) => ({ id: c.id, km: km(c) }))
    .sort((a, b) => (a.km === b.km ? 0 : a.km - b.km))
    .slice(0, limit)
    .map((c) => c.id);
}

/**
 * @param soloIds       si viene, sólo estos clubes
 * @param client        cliente de Supabase (o uno falso, en pruebas)
 * @param excludeIds    ids de clubes que nunca deben aparecer: el club que
 *                      reta y todos los clubes del usuario
 * @param query         término de búsqueda por nombre
 * @param region        región exacta (opcional)
 * @param comuna        comuna exacta (opcional)
 * @param limit         tope de filas
 * @param columns       columnas a traer
 */
export function buildRivalClubsQuery(
  client,
  { soloIds = null, excludeIds = [], query = '', region = null, comuna = null, categoria = null, limit = 30, columns = RIVAL_CLUB_COLUMNS } = {}
) {
  let q = client.from('clubs').select(columns);

  // Sin ids que excluir no se agrega el filtro: `in.()` con lista vacía es
  // sintaxis inválida en PostgREST y tumbaría la consulta entera.
  const limpios = [...new Set((excludeIds || []).filter(Boolean))];
  if (limpios.length > 0) {
    q = q.not('id', 'in', `(${limpios.join(',')})`);
  }

  if (soloIds) q = q.in('id', soloIds);
  q = filtrarPorNombre(q, query);
  if (region) q = q.eq('region', region);
  if (comuna) q = q.eq('comuna', comuna);
  // Migración 232; sólo si la columna viene en esta consulta (tolerada).
  if (categoria && String(columns).includes('categoria')) q = q.eq('categoria', categoria);

  // Mismo orden que searchClubs(): los verificados primero.
  return q
    .order('verificado', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);
}

/**
 * Qué estado vacío le toca al explorador de clubes.
 *
 * VIVE ACÁ Y NO EN EL JSX porque es una decisión, no un adorno, y porque
 * ya se equivocó una vez de una forma que nadie podía ver leyendo el
 * componente: `catalogoConClubes` —antes llamada `hasAnyClub`— significa
 * «la consulta sin filtros trajo algo», NO «la persona tiene club». En
 * modo rival esa consulta excluye los clubes propios a propósito, así que
 * cero resultados no dice nada sobre los clubes de quien mira, y la
 * pantalla le decía «Todavía no tienes clubes» —ofreciéndole crear uno— a
 * un integrante que venía de ver su club en la portada dos toques antes.
 *
 * Devuelve: 'cargando' | 'error' | 'sin-rivales' | 'sin-clubes' |
 * 'sin-resultados' | 'con-filas'.
 */
export function estadoDelExplorador({
  cargando = false,
  error = false,
  cantidad = 0,
  hayTexto = false,
  hayFiltros = false,
  modoRival = false,
  catalogoConClubes = true,
} = {}) {
  if (cargando) return 'cargando';
  if (error) return 'error';
  if (cantidad > 0) return 'con-filas';

  // Con texto o filtros puestos, «no hay» es siempre «no calza», nunca
  // «no existe»: el botón que corresponde es limpiar, no crear.
  if (hayTexto || hayFiltros) return 'sin-resultados';

  if (modoRival) return 'sin-rivales';
  return catalogoConClubes ? 'sin-resultados' : 'sin-clubes';
}

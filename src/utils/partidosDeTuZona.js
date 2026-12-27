/**
 * Inicio sin GPS: primero los partidos de la zona que la persona guardó.
 *
 * «¿Dónde juegas?» promete «Te mostramos primero los partidos… de tu zona», y
 * sin GPS Inicio pedía los próximos de todo Chile sin mirar región ni comuna
 * (auditoría profunda del 2026-12-25, n.º 1). Se ORDENA, no se filtra: con
 * pocos partidos, filtrar dejaba la portada vacía.
 *
 * Se piden la comuna y la región aparte porque el tope se aplica en la base:
 * veinte partidos lejanos más tempranos taparían al primero de la zona.
 */
import { filtrosConPreferencia } from './filtrosIniciales.js';

/**
 * `{ region, comuna }` guardadas, o `null`. Manda lo elegido en Ajustes; la
 * comuna del perfil sólo vale si es de esa misma región.
 */
export function zonaDelPerfil(perfil, regionesValidas = []) {
  const { region, comuna } = filtrosConPreferencia({ region: null, comuna: null }, perfil, regionesValidas);
  if (!region) return null;
  return { region, comuna: comuna || (perfil.region === region ? perfil.comuna : null) || null };
}

/**
 * @param {object} p
 * @param {{region: string, comuna: string|null}|null} p.zona
 * @param {(filtros: object) => Promise<{data: object[], error: any}>} p.listar  `listOpenMatches`
 * @param {number} p.limit
 */
export async function proximosPrimeroEnTuZona({ zona, listar, limit }) {
  if (!zona) return listar({ limit });
  const [deComuna, deRegion, todos] = await Promise.all([
    zona.comuna ? listar({ limit, region: zona.region, comuna: zona.comuna }) : { data: [] },
    listar({ limit, region: zona.region }),
    listar({ limit }),
  ]);
  // Si falla la consulta general no hay lista que dar; las de zona sólo ordenan.
  if (todos.error) return todos;
  const vistos = new Set();
  const data = [deComuna, deRegion, todos]
    .flatMap((r) => r.data || [])
    .filter((m) => !vistos.has(m.id) && vistos.add(m.id))
    .slice(0, limit);
  return { data, error: null };
}

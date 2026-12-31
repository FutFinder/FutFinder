/**
 * Traer lo que llegó mientras el hilo no escuchaba.
 *
 * El chat usa Broadcast, que no guarda lo emitido sin conexión: con el
 * teléfono bloqueado o sin red, esos mensajes no vuelven a pasar. Al volver se
 * pide desde el final hacia atrás hasta empalmar con algo que ya se mostraba.
 */
import { cursorDeHistorial } from './cursorDeMensajes.js';

/**
 * `pedir(before)` devuelve `{ data, hasMore, error }`, de antiguo a nuevo.
 * Sin empalme tras `maxPaginas`, `empalmo` es false: entre medio falta algo y
 * no se puede pegar con lo de antes.
 */
export async function traerRecientes(pedir, conocidos, maxPaginas = 10) {
  let filas = [];
  let before = null;
  for (let i = 0; i < maxPaginas; i += 1) {
    const page = await pedir(before);
    if (!page || page.error) return { error: page?.error || { message: 'Sin respuesta' } };
    const data = page.data || [];
    filas = [...data, ...filas];
    if (conocidos.size === 0) return { filas, empalmo: false, hasMore: !!page.hasMore };
    if (!page.hasMore || data.length === 0 || data.some((m) => conocidos.has(m.id))) {
      return { filas, empalmo: true };
    }
    before = cursorDeHistorial(filas);
    if (!before) break;
  }
  return { filas, empalmo: false, hasMore: true };
}

/** Une por `id`; un envío propio en vuelo o fallido se reemplaza por su fila. */
export function fusionarRecientes(prev, { filas = [], empalmo = true } = {}) {
  const enviados = new Set(filas.map((m) => m.client_id).filter(Boolean));
  const locales = prev.filter((m) => m._local && !(m.client_id && enviados.has(m.client_id)));
  const porId = new Map();
  if (empalmo) prev.forEach((m) => { if (!m._local) porId.set(m.id, m); });
  filas.forEach((m) => porId.set(m.id, { ...porId.get(m.id), ...m }));
  const orden = (m) => `${new Date(m.created_at).toISOString()}|${m.created_at}|${m.id}`;
  const servidor = [...porId.values()].sort((a, b) => (orden(a) < orden(b) ? -1 : 1));
  return [...servidor, ...locales];
}

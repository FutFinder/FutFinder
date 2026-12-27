/**
 * El buscador de direcciones devolvía el mismo lugar varias veces (la plaza,
 * su paradero y su estación): filas que no se distinguen entre sí (auditoría
 * 190). Se queda la primera, que es la mejor puntuada.
 */
const CERCA_KM = 0.3;

/** Distancia en km entre dos puntos `{ lat, lng }` (haversine). */
function km(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const limpiar = (t) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** El nombre del lugar: lo que va antes de la primera coma o «·». */
const nombre = (label) => limpiar(String(label || '').split(/,| · /)[0]);

export function sugerenciasSinRepetir(items = []) {
  const out = [];
  for (const item of items) {
    const repetido = out.some((o) => {
      if (limpiar(o.label) === limpiar(item.label)) return true;
      if (nombre(o.label) !== nombre(item.label)) return false;
      const a = o._direct;
      const b = item._direct;
      if (!a || !b) return false;
      return km(a, b) <= CERCA_KM;
    });
    if (!repetido) out.push(item);
  }
  return out;
}

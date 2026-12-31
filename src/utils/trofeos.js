/**
 * Galería de Trofeos (Premium, migración 212). Lógica pura del formulario y
 * de la lista; el servidor valida lo mismo con sus CHECK y su RLS.
 */

export const TOPE_TROFEOS = 60;
export const LARGO_TITULO = 60;
export const LARGO_DESCRIPCION = 140;

/** Lo que el servidor rechazaría del formulario, o `null`. */
export function validarTrofeo({ titulo, descripcion, anio } = {}, { ahora = new Date() } = {}) {
  const t = String(titulo ?? '').trim();
  if (!t) return 'Ponle un nombre al trofeo.';
  if (t.length > LARGO_TITULO) return `El nombre puede tener hasta ${LARGO_TITULO} caracteres.`;
  if (String(descripcion ?? '').trim().length > LARGO_DESCRIPCION) {
    return `La descripción puede tener hasta ${LARGO_DESCRIPCION} caracteres.`;
  }
  if (anio != null && String(anio).trim() !== '') {
    const n = Number(String(anio).trim());
    const max = ahora.getFullYear();
    if (!Number.isInteger(n) || n < 1900 || n > max) return `El año tiene que estar entre 1900 y ${max}.`;
  }
  return null;
}

/** La fila que se inserta (sin la foto, que la pone el servicio). */
export function filaDeTrofeo({ titulo, descripcion, anio } = {}) {
  const d = String(descripcion ?? '').trim();
  const a = String(anio ?? '').trim();
  return {
    titulo: String(titulo ?? '').trim(),
    descripcion: d || null,
    fecha: a ? `${a}-01-01` : null,
  };
}

/** Un trofeo de la tabla listo para dibujar. */
export function normalizarTrofeo(fila = {}) {
  const anio = fila.fecha ? String(fila.fecha).slice(0, 4) : null;
  return {
    id: fila.id,
    fotoUrl: fila.foto_url || null,
    titulo: fila.titulo || 'Trofeo',
    descripcion: fila.descripcion || null,
    anio: anio && /^\d{4}$/.test(anio) ? anio : null,
    subidoPor: fila.created_by || null,
  };
}

/** Sólo dígitos y hasta 4, para el campo del año. */
export function anioDesdeTexto(texto) {
  return String(texto ?? '').replace(/\D/g, '').slice(0, 4);
}

/** La ruta del archivo en el bucket: la carpeta que exige el CHECK de la 212. */
export function rutaDeTrofeo(clubId, ext, ahora = Date.now()) {
  return `${clubId}/trofeos/${ahora}.${ext || 'jpg'}`;
}

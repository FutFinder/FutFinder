/** Partes del texto del geocodificador que no ayudan a llegar. */
const SOBRA = [/^\d{7}$/, /^chile$/i, /^provincia de /i, /^regi[oó]n /i];
const CALLE = /^(av\.?|avenida|calle|pasaje|pje\.?|camino|ruta|autopista) /i;

/**
 * «Plaza de Armas, 1234, Avenida Uno, Santiago, Provincia de Santiago, Región
 * Metropolitana de Santiago, 8320000, Chile» → «Avenida Uno 1234, Santiago».
 *
 * `cancha` es el nombre que ya se muestra al lado: no se repite.
 */
export function direccionCorta(texto, cancha = null) {
  const nombre = String(cancha || '').trim().toLowerCase();
  const partes = String(texto || '')
    .split(',')
    .map((p) => p.trim())
    .filter((p, i, todas) => p && todas.indexOf(p) === i && !SOBRA.some((r) => r.test(p)));
  const sinNombre = partes.filter((p) => p.toLowerCase() !== nombre);
  const quedan = sinNombre.length ? sinNombre : partes;
  // El geocodificador pone el número antes de la calle; en Chile va después.
  const n = quedan.findIndex((p) => /^\d+[a-z]?$/i.test(p));
  if (n > 0 && CALLE.test(quedan[n - 1])) quedan.splice(n - 1, 2, `${quedan[n - 1]} ${quedan[n]}`);
  else if (n >= 0 && n < quedan.length - 1) quedan.splice(n, 2, `${quedan[n + 1]} ${quedan[n]}`);
  return quedan.join(', ');
}

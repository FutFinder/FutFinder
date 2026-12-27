/**
 * El nombre de pila para saludar, y cómo se guarda.
 *
 * El nombre es PRIVADO (decisión de Vicente, 2026-12-01): vive en los
 * metadatos de la cuenta (`user_metadata.nombre`), que sólo lee su dueño, y
 * no en `profiles`. Ver `__tests__/nombreParaSaludo.test.js`.
 */

const TOPE_NOMBRE = 60;

/** Espacios de más fuera y un tope de largo; vacío → `null`. */
export function limpiarNombre(nombre) {
  const limpio = String(nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, TOPE_NOMBRE).trim();
  return limpio || null;
}

function conMayusculaInicial(palabra) {
  const minusculas = palabra.toLocaleLowerCase('es-CL');
  return minusculas.charAt(0).toLocaleUpperCase('es-CL') + minusculas.slice(1);
}

/**
 * «Diego» para «Diego Soto»; sin nombre guardado, el @usuario; sin nada,
 * «jugador».
 */
export function nombreParaSaludo(user, username) {
  // Google no manda `nombre`: manda `full_name` o `name`.
  const datos = user?.user_metadata;
  const nombre = limpiarNombre(datos?.nombre) || limpiarNombre(datos?.full_name) || limpiarNombre(datos?.name);
  if (nombre) return conMayusculaInicial(nombre.split(' ')[0]);
  return (username && String(username).trim()) || 'jugador';
}

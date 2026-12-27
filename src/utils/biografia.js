/** Caracteres que caben, a lo más, en un renglón de la tarjeta «Sobre mí». */
const POR_RENGLON = 50;

/**
 * ¿La biografía ocupa más de `renglones`? Cuenta los saltos de línea: cinco
 * líneas cortas suman pocas letras, y quedaban cortadas sin «Ver más».
 */
export function biografiaPasaDe(texto, renglones) {
  const total = String(texto || '')
    .split('\n')
    .reduce((n, linea) => n + Math.max(1, Math.ceil(linea.length / POR_RENGLON)), 0);
  return total > renglones;
}

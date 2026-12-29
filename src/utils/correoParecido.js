/**
 * «gmial.com» crea la cuenta igual, el código parte a un correo que no existe
 * y la persona se queda esperando sin saber por qué. Esto propone el dominio
 * que probablemente quiso escribir. Es una sugerencia: nunca bloquea.
 */

const DOMINIOS = [
  'gmail.com', 'hotmail.com', 'hotmail.cl', 'outlook.com', 'outlook.cl',
  'yahoo.com', 'yahoo.es', 'icloud.com',
];

// Existen de verdad y se parecen a los de arriba: no se corrigen.
const REALES = ['ymail.com', 'hotmail.es', 'hotmail.fr', 'outlook.es', 'yahoo.cl', 'yahoo.fr'];

// Más de una letra de diferencia, pero nadie tiene correo ahí.
const DIRECTOS = { 'gmail.cl': 'gmail.com', 'gmail.es': 'gmail.com', 'icloud.cl': 'icloud.com' };

/** A una sola letra: cambiada, de más, de menos, o dos vecinas al revés. */
function aUnaLetra(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1)
      || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** El correo corregido, o `null` si no hay nada que sugerir. */
export function correoSugerido(correo) {
  const limpio = String(correo || '').trim();
  const arroba = limpio.lastIndexOf('@');
  if (arroba < 1) return null;
  const dominio = limpio.slice(arroba + 1).toLowerCase();
  if (!dominio || DOMINIOS.includes(dominio) || REALES.includes(dominio)) return null;
  const bueno = DIRECTOS[dominio] || DOMINIOS.find((d) => aUnaLetra(dominio, d));
  return bueno ? `${limpio.slice(0, arroba)}@${bueno}` : null;
}

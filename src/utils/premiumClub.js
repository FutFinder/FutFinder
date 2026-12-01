/**
 * La pantalla Premium del club: precio, precio por persona, beneficios y
 * vigencia. Lógica pura (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
 */
import { LIMITES_POR_PLAN, esClubPremium } from './clubLimits.js';

/** Precio mensual del Premium de club, en pesos. */
export const PRECIO_PREMIUM_CLP = 10000;

/** «$10.000», con punto de miles, sin depender del motor de Intl. */
export function pesosCLP(monto) {
  const n = Math.round(Number(monto) || 0);
  return '$' + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Cuánto pone cada integrante si lo pagan entre todos: el precio dividido
 * por los integrantes, redondeado hacia ARRIBA a la centena (con 10, $1.000;
 * con 14, $800). Con 0 o 1 integrante, el precio entero.
 */
export function precioPorPersona(integrantes, precio = PRECIO_PREMIUM_CLP) {
  const n = Math.floor(Number(integrantes) || 0);
  if (n <= 1) return precio;
  return Math.ceil(precio / n / 100) * 100;
}

/** Los beneficios, en el orden en que se muestran. */
export function beneficiosPremium() {
  const g = LIMITES_POR_PLAN.gratis;
  const p = LIMITES_POR_PLAN.premium;
  return [
    {
      clave: 'cupos',
      titulo: `Hasta ${p.miembros} integrantes`,
      detalle: `En vez de ${g.miembros}. También ${p.admins} administradores y ${p.capitanes} capitanes (gratis: ${g.admins} y ${g.capitanes}).`,
    },
    {
      clave: 'nomina',
      titulo: 'Nómina final y estadísticas',
      detalle: 'Quién fue, goles, asistencias, tarjetas y el MVP de cada partido. Goleadores y ranking del club.',
    },
    {
      clave: 'cobros',
      titulo: 'Cobros entre ustedes',
      detalle: 'Quién puso la plata, quién debe y cuánto, sumado entre partidos, con recordatorio por notificación.',
    },
    {
      clave: 'resumen',
      titulo: 'Resumen en el chat y logros',
      detalle: 'La tarjeta de cada partido en el chat del club, la racha con 🔥 y diez logros por desbloquear.',
    },
    {
      clave: 'trofeos',
      titulo: 'Galería de Trofeos',
      detalle: 'Las fotos de los trofeos que ganó el club, a la vista de todos.',
    },
    {
      clave: 'sello',
      titulo: 'Sello Premium',
      detalle: 'El check junto al nombre del club, y aparecer primero cuando otros buscan rival.',
    },
  ];
}

/** Lo que pasa si el club deja de pagar: se dice ANTES de contratar. */
export function advertenciaDejarDePagar() {
  const g = LIMITES_POR_PLAN.gratis;
  return (
    `Si el club deja de pagar, vuelve a ${g.miembros} integrantes: los menos activos quedan ` +
    'en pausa hasta que renueven. Las estadísticas, cobros, logros y trofeos no se borran: ' +
    'se ocultan y vuelven al reactivar.'
  );
}

/** «Premium hasta el 31 dic 2026», o `null` si el club no es Premium. */
export function textoVigencia(club) {
  if (!esClubPremium(club)) return null;
  if (!club?.premium_hasta) return 'Premium activo';
  const d = new Date(club.premium_hasta);
  if (Number.isNaN(d.getTime())) return 'Premium activo';
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  return `Premium hasta el ${d.getDate()} ${meses[d.getMonth()]} ${d.getFullYear()}`;
}

/** El subtítulo de la fila «Premium» del club. */
export function subtituloPremium(club, integrantes) {
  const vigencia = textoVigencia(club);
  if (vigencia) return vigencia;
  return `${pesosCLP(PRECIO_PREMIUM_CLP)} al mes · ${pesosCLP(precioPorPersona(integrantes))} por persona`;
}

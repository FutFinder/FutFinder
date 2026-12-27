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
      detalle: 'Quién pagó por todos, quién debe y cuánto, sumado entre partidos, con recordatorio por notificación.',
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
  const fecha = `${d.getDate()} ${meses[d.getMonth()]} ${d.getFullYear()}`;
  // 213: vencido pero todavía en los 7 días de gracia.
  if (d.getTime() <= Date.now()) return `Premium vencido el ${fecha}`;
  return `Premium hasta el ${fecha}`;
}

/** El subtítulo de la fila «Premium» del club. */
export function subtituloPremium(club, integrantes) {
  const vigencia = textoVigencia(club);
  if (vigencia) return vigencia;
  // Con uno solo, «por persona» repetía el precio completo.
  if (!(integrantes > 1)) return `${pesosCLP(PRECIO_PREMIUM_CLP)} al mes por club`;
  return `${pesosCLP(PRECIO_PREMIUM_CLP)} al mes · ${pesosCLP(precioPorPersona(integrantes))} por persona`;
}

// ── Si el club deja de pagar (migración 213) ─────────────────────────

/** Los integrantes que ocupan cupo: los que no están en pausa. */
export function integrantesActivos(miembros = []) {
  return miembros.filter((m) => !m?.congelado);
}

/** «8 dic», con la hora del dispositivo. */
function fechaCorta(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  return `${d.getDate()} ${meses[d.getMonth()]}`;
}

const ACCIONES = {
  queda: 'Se queda',
  baja_a_jugador: 'Se queda como jugador',
  pausa: 'Queda en pausa',
};

/** La respuesta de `estado_premium_club()` lista para dibujar. */
export function normalizarEstadoPremium(r) {
  if (!r) return null;
  const plan = (r.plan_de_pausa || []).map((x) => ({
    userId: x.user_id,
    username: x.username || 'Jugador',
    rol: x.rol || 'jugador',
    protegido: x.protegido === true,
    actividad: Number(x.actividad) || 0,
    accion: x.accion,
    textoAccion: ACCIONES[x.accion] || '',
  }));
  return {
    plan: r.plan || 'gratis',
    enGracia: r.en_gracia === true,
    graciaHasta: r.gracia_hasta || null,
    soyAdmin: r.soy_admin === true,
    yoEnPausa: r.yo_en_pausa === true,
    enPausa: (r.en_pausa || []).map((p) => ({ userId: p.user_id, username: p.username || 'Jugador' })),
    planDePausa: plan,
    quedarianEnPausa: plan.filter((x) => x.accion === 'pausa'),
  };
}

/** El texto del aviso de gracia, o `null` si el club no está en gracia. */
export function textoGracia(estado) {
  if (!estado?.enGracia) return null;
  const n = estado.quedarianEnPausa.length;
  const cuando = estado.graciaHasta ? `El ${fechaCorta(estado.graciaHasta)}` : 'En unos días';
  if (!estado.soyAdmin) return `Venció el Premium del club. ${cuando} vuelve al plan gratis si no lo renuevan.`;
  if (n === 0) return `Venció el Premium del club. ${cuando} vuelve al plan gratis si no lo renuevan; nadie queda en pausa.`;
  return `Venció el Premium del club. ${cuando} vuelve al plan gratis y ${n} ${n === 1 ? 'integrante queda' : 'integrantes quedan'} en pausa si no lo renuevan. Marca a quién mantener.`;
}

/** El texto para quien está en pausa. */
export const TEXTO_EN_PAUSA =
  'El club volvió al plan gratis y no participaste en los últimos partidos. ' +
  'Sigues apareciendo y tus datos se guardan, pero no puedes escribir en el chat ni inscribirte. ' +
  'Vuelves apenas renueven Premium o se libere un cupo.';

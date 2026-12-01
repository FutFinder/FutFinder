/**
 * Tarjetas del chat del club y logros (Premium, migración 211).
 *
 * El servidor guarda en `messages.tarjeta` sólo DATOS (tipo, código,
 * marcador, goleadores); la redacción vive acá, probada, para corregirla
 * sin migrar filas. El `content` del mensaje lleva un texto equivalente
 * para las versiones de la app que no conocen las tarjetas.
 */

/** Catálogo de logros, en el orden en que se muestran. */
export const LOGROS = Object.freeze([
  { codigo: 'primera_victoria', emoji: '🥇', titulo: 'Primera victoria', detalle: 'Ganar el primer partido' },
  { codigo: 'racha_3', emoji: '🔥', titulo: 'Racha de 3', detalle: '3 victorias seguidas' },
  { codigo: 'racha_5', emoji: '🔥', titulo: 'Racha de 5', detalle: '5 victorias seguidas' },
  { codigo: 'invicto_5', emoji: '🛡️', titulo: '5 invicto', detalle: '5 partidos seguidos sin perder' },
  { codigo: 'valla_invicta', emoji: '🧤', titulo: 'Valla invicta', detalle: 'Ganar o empatar sin recibir goles' },
  { codigo: 'goleada', emoji: '💥', titulo: 'Goleada', detalle: 'Ganar por 4 goles o más' },
  { codigo: 'hat_trick', emoji: '🎩', titulo: 'Hat-trick', detalle: 'Un jugador del club mete 3 en un partido' },
  { codigo: 'partidos_10', emoji: '⚽', titulo: '10 partidos', detalle: 'Jugar 10 partidos con resultado' },
  { codigo: 'partidos_25', emoji: '⚽', titulo: '25 partidos', detalle: 'Jugar 25 partidos con resultado' },
  { codigo: 'partidos_50', emoji: '⚽', titulo: '50 partidos', detalle: 'Jugar 50 partidos con resultado' },
]);

const POR_CODIGO = new Map(LOGROS.map((l) => [l.codigo, l]));

/** El logro de un código, o uno genérico si la app todavía no lo conoce. */
export function logroDe(codigo) {
  return POR_CODIGO.get(codigo) || { codigo, emoji: '🏆', titulo: 'Logro del club', detalle: '' };
}

/**
 * Los logros del club para la grilla: todos los del catálogo, marcando los
 * obtenidos (con su fecha) primero y los que faltan después.
 */
export function grillaDeLogros(obtenidos = []) {
  const fechas = new Map(obtenidos.map((o) => [o.codigo, o.obtenido_at || o.obtenidoAt || null]));
  const todos = LOGROS.map((l) => ({ ...l, obtenido: fechas.has(l.codigo), obtenidoAt: fechas.get(l.codigo) || null }));
  return [...todos.filter((l) => l.obtenido), ...todos.filter((l) => !l.obtenido)];
}

/** La racha se celebra desde 3 victorias seguidas. */
export const RACHA_MINIMA = 3;

/** «🔥 4 victorias seguidas», o `null` bajo el mínimo. */
export function textoRacha(n) {
  const v = Number(n) || 0;
  return v >= RACHA_MINIMA ? `🔥 ${v} victorias seguidas` : null;
}

/** «pedro 2, juan 1» desde `[{ username, n }]`. */
export function listaConCuenta(items = []) {
  return items
    .filter((i) => i && i.username && Number(i.n) > 0)
    .map((i) => `${i.username} ${Number(i.n)}`)
    .join(', ');
}

/**
 * Una tarjeta de `messages.tarjeta` lista para dibujar, o `null` si no es
 * una tarjeta que la app sepa mostrar (entonces va como mensaje normal).
 */
export function normalizarTarjeta(tarjeta) {
  if (!tarjeta || typeof tarjeta !== 'object') return null;
  if (tarjeta.tipo === 'resumen_partido') {
    const gf = tarjeta.goles_a_favor;
    const gc = tarjeta.goles_en_contra;
    const hayMarcador = Number.isFinite(Number(gf)) && Number.isFinite(Number(gc)) && gf !== null && gc !== null;
    let titular = 'Marcador por confirmar';
    let desenlace = null;
    if (hayMarcador) {
      desenlace = gf > gc ? 'V' : gf < gc ? 'D' : 'E';
      titular = `${desenlace === 'V' ? 'Ganamos' : desenlace === 'D' ? 'Perdimos' : 'Empatamos'} ${gf}-${gc}`;
    }
    return {
      tipo: 'resumen_partido',
      matchId: tarjeta.match_id || null,
      rivalNombre: tarjeta.rival_nombre || 'el rival',
      titular,
      desenlace,
      goles: listaConCuenta(tarjeta.goleadores),
      asistencias: listaConCuenta(tarjeta.asistidores),
      mvp: tarjeta.mvp || null,
      asistieron: Number(tarjeta.asistieron) || 0,
      racha: textoRacha(tarjeta.racha),
    };
  }
  if (tarjeta.tipo === 'logro') {
    const l = logroDe(tarjeta.codigo);
    return { tipo: 'logro', codigo: l.codigo, emoji: l.emoji, titulo: l.titulo, detalle: l.detalle };
  }
  return null;
}

/**
 * El resumen y los logros que dispara cerrar una nómina nacen en la MISMA
 * transacción, así que llevan el mismo `created_at` (el servidor lo fija
 * con `now()`) y su orden queda al azar: el logro podía salir antes que el
 * resumen que lo explica. Esto los ordena por hora y, sólo en un empate,
 * pone el resumen primero y los logros después. Lo demás no se mueve.
 */
export function ordenarEmpatesDeTarjetas(mensajes = []) {
  const rango = (m) => (m?.tarjeta?.tipo === 'resumen_partido' ? 0 : m?.tarjeta?.tipo === 'logro' ? 2 : 1);
  const hora = (m) => {
    const t = new Date(m?.created_at).getTime();
    return Number.isNaN(t) ? 0 : t;
  };
  return mensajes
    .map((m, i) => ({ m, i }))
    .sort((a, b) => hora(a.m) - hora(b.m) || rango(a.m) - rango(b.m) || a.i - b.i)
    .map((x) => x.m);
}

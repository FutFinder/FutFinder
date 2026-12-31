/**
 * Lo que la pantalla de moderación necesita decidir, sin red.
 *
 * POR QUÉ EXISTE ESTE ARCHIVO. La pantalla muestra cinco colas que vienen
 * en un solo `jsonb` de `moderacion_cola()` (migraciones 151, 164, 194 y 275) y
 * tiene que decidir qué se puede resolver y cómo. Los reportes de usuario se
 * resuelven desde la 194 con cuatro decisiones (descartar, advertir, quitar
 * el contenido, suspender), y lo que cada una significa vive acá y no en el
 * JSX, junto con lo que se valida antes de mandarla.
 *
 * Y la otra razón: una cola vacía y una cola que no se pudo leer se ven
 * igual en pantalla si nadie las distingue, y son cosas muy distintas cuando
 * lo que estás mirando son sanciones sin resolver.
 */

/** Las cinco colas, en el orden en que la pantalla las muestra. */
export const COLAS = [
  {
    clave: 'revisiones_de_sancion',
    titulo: 'Revisiones de sanción',
    vacio: 'Ningún club pidió revisar una sanción.',
    accionable: true,
  },
  {
    clave: 'resultados_en_disputa',
    titulo: 'Resultados en disputa',
    vacio: 'Ningún encuentro quedó con el marcador trabado.',
    accionable: true,
  },
  {
    clave: 'reportes_sin_mirar',
    titulo: 'Reportes sin mirar',
    // Apple y Google piden actuar sobre lo reportado dentro de 24 horas: ver
    // `docs/memoria/operacion/revision-diaria.md`.
    vacio: 'Nadie ha reportado nada.',
    accionable: true,
    nota: 'Revísalos dentro de 24 horas. La persona reportada recibe un aviso con lo que decidas, salvo si descartas.',
  },
  {
    clave: 'recintos_esperando',
    titulo: 'Recintos esperando revisión',
    // VA ÚLTIMA Y NO PRIMERA a propósito: las tres de arriba son conflictos
    // entre personas y envejecen peor. Esta es un trámite.
    vacio: 'Ningún recinto está esperando que lo miremos.',
    accionable: true,
    nota: 'Aprobar lo deja listo para que el dueño publique cuando quiera. Rechazar todavía no está: hace falta decidir el motivo, si se puede volver a pedir y qué ve el dueño.',
  },
  {
    clave: 'solicitudes_recinto',
    titulo: 'Quieren sumar su recinto',
    vacio: 'Ninguna solicitud por atender.',
    accionable: true,
    nota: 'Habla con la persona antes de autorizar. Autorizar la deja crear UN recinto; publicarlo pasa después por la revisión de arriba.',
  },
];

/** Lo que se puede hacer con una solicitud de recinto (migración 275). */
export function decisionesDeSolicitud(solicitud) {
  return [
    ...(solicitud?.tiene_cuenta ? ['autorizar'] : []),
    ...(solicitud?.estado === 'nueva' ? ['contactada'] : []),
    'descartada',
  ];
}

/**
 * Cuántos días lleva esperando un recinto.
 *
 * Es lo que convierte la cola en algo que se mira: «hace 35 días» pesa y una
 * fecha suelta no. Se cuenta por días de calendario, no por múltiplos de 24
 * horas: pedida ayer a las 23:00 y mirada hoy a las 09:00 es «ayer», que es
 * lo que diría cualquiera.
 */
export function diasEsperando(pedidaAt, ahora = new Date()) {
  if (!pedidaAt) return null;
  const d = new Date(pedidaAt);
  if (Number.isNaN(d.getTime())) return null;
  const aMedianoche = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const dias = Math.round((aMedianoche(ahora) - aMedianoche(d)) / 86400000);
  return dias < 0 ? 0 : dias;
}

/** «hoy», «ayer», «hace 35 días». Null si no hay fecha que contar. */
export function esperaLegible(pedidaAt, ahora = new Date()) {
  const dias = diasEsperando(pedidaAt, ahora);
  if (dias === null) return null;
  if (dias === 0) return 'hoy';
  if (dias === 1) return 'ayer';
  return `hace ${dias} días`;
}

/** Una cola del jsonb, siempre como arreglo. Nunca lanza. */
export function filasDe(cola, clave) {
  const v = cola?.[clave];
  return Array.isArray(v) ? v : [];
}

/** Cuántas cosas esperan en total. Es lo que va en el distintivo. */
export function totalPendiente(cola) {
  return COLAS.reduce((n, c) => n + filasDe(cola, c.clave).length, 0);
}

/**
 * El motivo de un reporte, en español.
 *
 * Los valores vienen de `user_reports.motivo` en snake_case. Un motivo que no
 * conocemos se muestra tal cual en vez de esconderse: en una cola de
 * moderación, no enseñar algo es peor que enseñarlo feo.
 */
const MOTIVOS = {
  // Los que acepta hoy `user_reports_motivo_check`.
  suplantacion: 'Suplantación de identidad',
  informacion_falsa: 'Información falsa',
  contenido_ofensivo: 'Contenido ofensivo',
  foto_inapropiada: 'Foto inapropiada',
  conducta_antideportiva: 'Conducta antideportiva',
  // Nombres viejos que pueden quedar en reportes anteriores.
  acoso: 'Acoso',
  lenguaje_ofensivo: 'Lenguaje ofensivo',
  spam: 'Spam',
  no_se_presento: 'No se presentó',
  otro: 'Otro',
};

export function motivoLegible(motivo) {
  if (!motivo) return 'Sin motivo';
  return MOTIVOS[motivo] || String(motivo).replace(/_/g, ' ');
}

/** El tipo de una revisión de sanción, en español. */
const TIPOS_SANCION = {
  sancion: 'Sanción',
  cancelacion: 'Cancelación',
  incomparecencia: 'Incomparecencia',
  cancelacion_tardia: 'Cancelación tardía',
  resultado_en_disputa: 'Resultado en disputa',
};

/**
 * Qué se puede hacer con una revisión. Una cancelación no trae sanción que
 * retirar: sólo se cierra, que para el servidor es «mantener».
 */
export function accionesDeRevision(rev) {
  if (rev?.tipo === 'cancelacion') {
    return [{
      decision: 'mantener',
      etiqueta: 'Cerrar la revisión',
      titulo: 'Cerrar la revisión',
      texto: 'La cancelación queda como está y no hay sanción que retirar.',
      principal: true,
    }];
  }
  return [
    {
      decision: 'retirar',
      etiqueta: 'Retirar sanción',
      titulo: 'Retirar la sanción',
      texto: 'La sanción se levanta y el club queda sin castigo por este encuentro.',
      principal: true,
      positivo: true,
    },
    {
      decision: 'mantener',
      etiqueta: 'Mantener sanción',
      titulo: 'Mantener la sanción',
      texto: 'La sanción se confirma y el club la cumple.',
    },
  ];
}

export function tipoSancionLegible(tipo) {
  if (!tipo) return 'Sanción';
  return TIPOS_SANCION[tipo] || String(tipo).replace(/_/g, ' ');
}

const ESTADOS_EXPEDIENTE = {
  pendiente: 'Pendiente',
  negociacion: 'En negociación',
  esperando_aprobacion: 'Esperando aprobación',
  publicado: 'Publicado',
  en_juego: 'En juego',
  esperando_resultado: 'Esperando resultado',
  finalizado: 'Finalizado',
  rechazado: 'Rechazado',
  sin_acuerdo: 'Sin acuerdo',
  cancelado: 'Cancelado',
  resultado_en_disputa: 'Resultado en disputa',
  bloqueado_sancion: 'Bloqueado por sanción',
  expirado: 'Expirado',
  aceptado: 'Aceptado',
  abierto: 'Abierto',
  lleno: 'Lleno',
  en_curso: 'En curso',
  vigente: 'Vigente',
  provisional: 'Provisional',
  retirada: 'Retirada',
};

const EVENTOS_EXPEDIENTE = {
  encuentro_cancelado: 'Encuentro cancelado',
  sancion_aplicada: 'Sanción aplicada',
  sancion_retirada: 'Sanción retirada',
  incomparecencia_reportada: 'Incomparecencia informada',
  revision_solicitada: 'Revisión solicitada',
  revision_resuelta: 'Revisión resuelta',
  cambio_propuesto: 'Cambio propuesto',
  cambio_respondido: 'Cambio respondido',
  propuesta_aprobada: 'Propuesta aprobada',
  partido_publicado: 'Partido publicado',
  partido_en_juego: 'Partido en juego',
};

/**
 * El expediente de una revisión (`contexto`, migración 47c) en frases. Antes se
 * mostraba como JSON. Los identificadores internos se omiten.
 *
 * @param {object|string|null} contexto
 * @param {(iso: string) => string} fecha  cómo escribir una fecha
 * @returns {string[]} una línea por dato; vacío si no hay nada que mostrar
 */
export function expedienteLegible(contexto, fecha = (iso) => String(iso)) {
  if (!contexto) return [];
  if (typeof contexto === 'string') return [contexto];
  const { partido, desafio, sancion, incomparecencia, tiempos, eventos } = contexto;
  const estado = (e) => ESTADOS_EXPEDIENTE[e] || String(e).replace(/_/g, ' ');
  const lineas = [];
  const agrega = (rotulo, valor) => {
    if (valor !== null && valor !== undefined && valor !== '') lineas.push(`${rotulo}: ${valor}`);
  };
  const cuando = (rotulo, iso) => agrega(rotulo, iso ? fecha(iso) : null);
  const horas = (n) => `${String(Math.abs(Number(n))).replace('.', ',')} horas`;

  agrega('Partido', partido?.titulo);
  cuando('Hora del partido', partido?.hora || tiempos?.hora_partido);
  agrega('Cancha', [partido?.cancha_nombre, partido?.comuna].filter(Boolean).join(', '));
  if (partido?.estado) agrega('Estado del partido', estado(partido.estado));
  agrega('Inscritos', partido?.inscritos);
  agrega('Motivo de la cancelación', partido?.motivo_cancelacion);
  if (desafio?.estado) agrega('Estado del desafío', estado(desafio.estado));
  agrega('Motivo del cierre', desafio?.motivo_cierre);
  if (sancion) {
    agrega('Sanción', tipoSancionLegible(sancion.tipo));
    agrega('Motivo de la sanción', sancion.motivo);
    if (sancion.estado) agrega('Estado de la sanción', estado(sancion.estado));
    cuando('Sanción desde', sancion.inicio_at);
    cuando('Sanción hasta', sancion.fin_at);
  }
  if (incomparecencia) {
    agrega('Incomparecencia informada', incomparecencia.motivo || 'sin detalle');
    cuando('Informada el', incomparecencia.created_at);
  }
  cuando('Cancelado el', tiempos?.cancelado_at);
  if (tiempos?.horas_de_aviso != null) {
    agrega(
      'Aviso de la cancelación',
      `${horas(tiempos.horas_de_aviso)} ${Number(tiempos.horas_de_aviso) < 0 ? 'después' : 'antes'} del partido`,
    );
  }
  if (tiempos?.horas_desde_el_partido != null) {
    agrega(
      'Revisión pedida',
      `${horas(tiempos.horas_desde_el_partido)} ${Number(tiempos.horas_desde_el_partido) < 0 ? 'antes' : 'después'} del partido`,
    );
  }
  for (const ev of Array.isArray(eventos) ? eventos : []) {
    const nombre = EVENTOS_EXPEDIENTE[ev?.tipo] || String(ev?.tipo || 'Evento').replace(/_/g, ' ');
    lineas.push(ev?.created_at ? `${fecha(ev.created_at)} — ${nombre}` : nombre);
  }
  return lineas;
}

/** El servidor dijo que esta cuenta no modera: reintentar no sirve. */
export function sinPermisoDeModerar(error) {
  return error?.code === '42501';
}

/**
 * Qué mostrar en una cola: su contenido, que está vacía, o que no se pudo
 * leer. El tercer caso es el que se pierde si nadie lo separa.
 */
export function estadoDeLaCola({ cargando, error, cola, clave } = {}) {
  if (cargando) return 'cargando';
  if (error) return 'error';
  if (!cola) return 'error';
  return filasDe(cola, clave).length > 0 ? 'con-filas' : 'vacia';
}

/**
 * ¿Se puede mandar esta resolución?
 *
 * `resolver_revision_sancion` (migración 47c) sólo acepta «retirar» o
 * «mantener», y rechaza una nota de más de 1000 caracteres. Comprobarlo acá
 * evita un viaje de ida y vuelta para recibir un `ok:false` que ya sabíamos.
 */
export const NOTA_MAX = 1000;

export function puedeResolver({ decision, nota } = {}) {
  if (decision !== 'retirar' && decision !== 'mantener') return false;
  if (typeof nota === 'string' && nota.length > NOTA_MAX) return false;
  return true;
}

/**
 * Resolver un reporte (migración 194).
 *
 * Las cuatro decisiones que acepta `moderacion_resolver_reporte()`, con el
 * texto que ve quien modera antes de confirmar. `avisa` dice si la persona
 * reportada recibe un aviso: descartar no avisa, porque no hay nada que
 * contarle y le revelaría que alguien la reportó.
 */
export const DECISIONES_REPORTE = {
  descartar: {
    etiqueta: 'Descartar',
    titulo: 'Descartar el reporte',
    avisa: false,
  },
  advertir: {
    etiqueta: 'Advertir',
    titulo: 'Advertir a la persona',
    avisa: true,
  },
  quitar_contenido: {
    etiqueta: 'Quitar contenido',
    titulo: 'Quitar el contenido',
    avisa: true,
  },
  suspender: {
    etiqueta: 'Suspender',
    titulo: 'Suspender la cuenta',
    avisa: true,
  },
};

/** Los días de suspensión que ofrece la pantalla. El servidor acepta 1 a 365. */
export const DIAS_SUSPENSION = [7, 30];
export const NOTA_REPORTE_MAX = 600;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

/** `2026-11-15T23:00:00Z` → `15-nov`, en hora de Chile (donde se juega). */
function diaDelPartido(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago', day: 'numeric', month: 'numeric',
  }).formatToParts(d);
  const dia = partes.find((p) => p.type === 'day')?.value;
  const mes = Number(partes.find((p) => p.type === 'month')?.value);
  return dia && mes ? `${dia}-${MESES[mes - 1]}` : null;
}

/**
 * Qué se reportó, en español. `elemento` es `tipo:uuid` o null cuando se
 * reportó a la persona (su perfil).
 *
 * `nombre` y `hora` los trae la cola desde la migración 196
 * (`elemento_nombre`, `elemento_hora`): el nombre del club, el de la foto
 * del club o el título del partido. `null` es que ya no existe (se borró
 * después del reporte); `undefined` es una cola sin la 196, y entonces se
 * dice lo genérico de antes.
 */
export function elementoLegible(elemento, nombre, hora) {
  const tipo = typeof elemento === 'string' && elemento.includes(':')
    ? elemento.split(':')[0]
    : null;
  const conNombre = typeof nombre === 'string' && nombre.trim() !== '';
  if (tipo === 'club' && conNombre) return `El club «${nombre}»`;
  if (tipo === 'foto_club' && conNombre) return `Una foto del club «${nombre}»`;
  if (tipo === 'trofeo' && conNombre) return `El trofeo «${nombre}»`;
  if (tipo === 'partido' && conNombre) {
    const dia = hora ? diaDelPartido(hora) : null;
    return dia ? `El partido «${nombre}» del ${dia}` : `El partido «${nombre}»`;
  }
  if (nombre === null) {
    if (tipo === 'club') return 'Un club que ya no existe';
    if (tipo === 'foto_club') return 'Una foto de club que ya no existe';
    if (tipo === 'trofeo') return 'Un trofeo que ya no existe';
    if (tipo === 'partido') return 'Un partido que ya no existe';
  }
  switch (tipo) {
    case 'foto_club': return 'Una foto de un club';
    case 'foto': return 'Una foto de su perfil';
    case 'club': return 'Un club';
    case 'partido': return 'Un partido';
    case 'trofeo': return 'Un trofeo de un club';
    case 'mensaje': return 'Un mensaje de chat';
    case null: return 'Su perfil';
    default: return String(elemento);
  }
}

/** Lo que borra «Quitar contenido» según lo reportado, para confirmarlo. */
export function queQuitaElContenido(elemento) {
  const tipo = typeof elemento === 'string' && elemento.includes(':')
    ? elemento.split(':')[0]
    : null;
  switch (tipo) {
    case 'foto_club': return 'Se borra la foto del club.';
    case 'foto': return 'Se borra esa foto de su perfil.';
    case 'trofeo': return 'Se borra el trofeo de la galería del club.';
    case 'mensaje': return 'Se borra el mensaje del chat.';
    case 'club': return 'Se quitan el escudo, la portada y la descripción del club.';
    case 'partido': return 'Se quitan la descripción y la portada del partido.';
    default: return 'Se quitan su foto, su portada y su bio.';
  }
}

/** ¿Se puede mandar esta resolución? Lo mismo que valida el servidor. */
export function puedeResolverReporte({ decision, dias, nota } = {}) {
  if (!DECISIONES_REPORTE[decision]) return false;
  if (decision === 'suspender' && !(Number.isInteger(dias) && dias >= 1 && dias <= 365)) return false;
  if (typeof nota === 'string' && nota.length > NOTA_REPORTE_MAX) return false;
  return true;
}

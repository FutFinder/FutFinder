/**
 * Reglas de presentación del perfil de jugador: modalidad, nivel, posición,
 * valoración, tasa de asistencia y estado de participaciones.
 *
 * Vive fuera de los componentes visuales para que la decisión de "qué se
 * muestra cuando el dato no existe" esté en un solo lugar.
 *
 * TRES CASOS DISTINTOS, no los mezcles:
 *   - N.A.        → todavía no hay datos suficientes para calcularlo
 *   - 0 real      → el dato existe y vale cero
 *   - vacío/CTA   → el jugador debe completar algo
 */

/**
 * `profiles.modalidad` usa el MISMO vocabulario que `clubs.modalidad`
 * (migraciones 201 y 206): una o varias de Fútbol 5 · 7 · 11, guardadas con un
 * valor canónico en la misma columna de texto ('futbol5', 'futbol5_7',
 * 'ambos' = 7 y 11, …). Así el perfil admite Fútbol 5 y los perfiles que ya
 * tenían 'futbol7', 'futbol11' o 'ambos' se siguen leyendo igual.
 */
import {
  MODALIDADES,
  OPCIONES_MODALIDAD,
  esModalidadValida as esModalidadDeJuego,
  modalidadInline as modalidadDeJuegoInline,
  modalidadesDe,
  alternarModalidad,
} from './clubModalidad.js';
import { equivalenciaEnPartidos } from './equivalenciaNivel.js';

export { MODALIDADES, OPCIONES_MODALIDAD, modalidadesDe, alternarModalidad };

/** Valores válidos de `profiles.nivel` (migración 30). Autodeclarado. */
// El `hint` dice a qué niveles de partido equivale cada letra (auditoría 182).
export const OPCIONES_NIVEL = ['A', 'B', 'C', 'D'].map((value) => ({
  value,
  label: `Nivel ${value}`,
  hint: `En los partidos: ${equivalenciaEnPartidos(value)}`,
}));

export const POSICION_LABEL = {
  arquero: 'Arquero',
  defensa: 'Defensa',
  medio: 'Mediocampista',
  delantero: 'Delantero',
  lateral: 'Lateral',
  volante: 'Volante',
  sin_definir: 'Sin definir',
};

/** 'Medio · Volante' — nombres en español, sin 'sin_definir'. */
export function etiquetaPosiciones(pref) {
  return posicionesReales(pref)
    .map((p) => POSICION_LABEL[p] || p)
    .join(' · ');
}

export function esModalidadValida(v) {
  return esModalidadDeJuego(v);
}

export function esNivelValido(v) {
  return OPCIONES_NIVEL.some((o) => o.value === v);
}

/**
 * Chips del banner del perfil: modalidad + posiciones + nivel.
 * Cada chip trae `{ label, placeholder }`; `placeholder: true` significa que
 * el dato no existe y debe dibujarse con borde discontinuo y texto apagado.
 */
export function playerBadges(profile) {
  const badges = [];

  const mod = modalidadInline(profile?.modalidad);
  badges.push({ key: 'mod', label: profile?.modalidad ? mod.toUpperCase() : 'SIN MODALIDAD', placeholder: !profile?.modalidad });

  const pos = posicionesReales(profile?.posicion_preferida);
  if (pos.length > 0) {
    for (const p of pos) {
      badges.push({ key: `pos-${p}`, label: (POSICION_LABEL[p] || p).toUpperCase(), placeholder: false });
    }
  } else {
    badges.push({ key: 'pos', label: 'SIN POSICIÓN', placeholder: true });
  }

  badges.push({
    key: 'niv',
    label: profile?.nivel ? `NIVEL ${profile.nivel}` : 'SIN NIVEL',
    placeholder: !profile?.nivel,
  });

  return badges;
}

/**
 * Posiciones realmente declaradas. Tolera el formato antiguo (string) y
 * descarta el centinela 'sin_definir', que no es una posición.
 */
export function posicionesReales(pref) {
  if (!pref) return [];
  const arr = Array.isArray(pref) ? pref : [pref];
  return arr.filter((p) => p && p !== 'sin_definir');
}

/** 'futbol7' → 'Fútbol 7'. Sin modalidad → 'Sin modalidad'. */
export function modalidadInline(modalidad) {
  return modalidadDeJuegoInline(modalidad) || 'Sin modalidad';
}

/**
 * Valoración media del jugador.
 * @returns {{ value: string, hasRatings: boolean, count: number, filled: number }}
 *   value: '4,6' | 'N.A.'   filled: estrellas llenas (0 si no hay evaluaciones)
 */
export function ratingDisplay(summary) {
  // P05: un resumen que no llegó no es «cero evaluaciones».
  if (summary?.desconocido) {
    return { value: '—', hasRatings: false, count: 0, filled: 0, desconocido: true };
  }
  const count = summary?.count ?? 0;
  const overall = Number(summary?.overall ?? 0);
  if (!count || !Number.isFinite(overall) || overall <= 0) {
    return { value: '—', hasRatings: false, count: 0, filled: 0 };
  }
  return {
    value: overall.toFixed(1).replace('.', ','),
    hasRatings: true,
    count,
    filled: Math.round(overall),
  };
}

/**
 * Trust Score / TrueScore del perfil.
 *
 * Las dos épocas no se leen igual y por eso `ts` no es un adorno:
 *
 *   · Sin TrueScore, `trust_score` NACE en 100 por defecto en la BD, así que
 *     sin partidos confirmados no significa nada: se muestra N.A. en vez de
 *     un 100 que el jugador no se ha ganado.
 *   · Con TrueScore (fase 1), el puntaje lo fija el servidor con un evento
 *     «inicio» al crear la cuenta (75 hoy). Es un dato real desde el primer
 *     día y esconderlo detrás de N.A. era el error: el jugador veía «se
 *     calcula tras tus primeros partidos» mientras el servidor ya le había
 *     dado un puntaje con el que otros deciden si lo aceptan.
 *
 * Lo que NO cambia en ninguna de las dos: sin el dato —perfil que no cargó,
 * columna vacía— sigue siendo N.A. La interfaz nunca inventa un puntaje.
 *
 * @param {object|null} profile fila de `profiles`
 * @param {{ ts?: boolean }} opciones `ts`: fase 1 de TrueScore activa
 * @returns {{ value: string, pct: number|null, hint: string }}
 */
export function trustDisplay(profile, { ts = false } = {}) {
  const confirmadas = profile?.asistencias_confirmadas ?? 0;
  const score = profile?.trust_score;
  const n = Number(score);

  if (score === null || score === undefined || !Number.isFinite(n)) {
    return {
      value: '—',
      pct: null,
      hint: ts ? 'No pudimos cargar tu TrueScore' : 'Se calcula tras tus primeros partidos',
    };
  }
  if (!ts && confirmadas <= 0) {
    return { value: '—', pct: null, hint: 'Se calcula tras tus primeros partidos' };
  }
  return {
    value: String(n),
    pct: Math.max(0, Math.min(100, n)),
    // Con TrueScore el nivel lo pone la tabla del servidor y quien pinta la
    // tarjeta lo escribe encima de este texto; esta pista es la de antes.
    hint: n >= 85 ? 'Jugador confiable' : n >= 60 ? 'Reputación en construcción' : 'Reputación baja',
  };
}

/**
 * Tasa de asistencia sobre el historial cargado.
 * Sin participaciones cerradas no se puede calcular → N.A. (nunca 100 %).
 *
 * "Cerrada" = el partido ya ocurrió desde la óptica del jugador: asistió
 * (confirmado_gps) o no asistió (no_asistio). Las inscripciones futuras y
 * las canceladas no cuentan en el denominador.
 *
 * @returns {{ value: string, pct: number|null, hint: string, confirmadas: number, cerradas: number }}
 */
export function attendanceDisplay(history, conteo = null) {
  const { confirmadas, ausencias } = contadoresDeAsistencia(history, conteo);
  const cerradas = confirmadas + ausencias;

  if (cerradas === 0) {
    return {
      value: '—',
      pct: null,
      hint: conteo?.desconocido ? 'No pudimos cargarla' : 'Aún sin partidos suficientes para calcularla',
      confirmadas,
      cerradas,
    };
  }

  const pct = Math.round((confirmadas / cerradas) * 100);
  const hint =
    `${pct >= 90 ? 'Excelente asistencia' : pct >= 70 ? 'Buena asistencia' : 'Asistencia baja'}` +
    ` · ${confirmadas} de ${cerradas} partidos confirmados`;

  return { value: `${pct} %`, pct, hint, confirmadas, cerradas };
}

/**
 * Estado visual de una participación.
 * Los colores vienen del diseño: verde jugado/confirmado, amarillo pendiente,
 * coral ausente, gris cancelado.
 *
 * `attendees.estado` ∈ inscrito | pendiente | confirmado_gps | no_asistio | cancelado
 * Se cruza con la hora del partido para distinguir "inscrito a futuro" de
 * "jugado" (un inscrito cuyo partido ya pasó, sin GPS, no es una ausencia
 * confirmada: se muestra como jugado sin verificar).
 */
export const PARTICIPACION_ESTADO = {
  jugado: { label: 'Jugado', tone: 'green' },
  confirmado: { label: 'Confirmado', tone: 'green' },
  pendiente: { label: 'Pendiente', tone: 'yellow' },
  ausente: { label: 'Ausente', tone: 'coral' },
  cancelado: { label: 'Cancelado', tone: 'muted' },
  sinVerificar: { label: 'Sin verificar', tone: 'muted' },
  organizaste: { label: 'Organizaste', tone: 'green' },
};

/** Estados de `attendees` que cuentan como haber estado en la nómina. */
export const ESTADOS_PARTICIPACION = ['inscrito', 'confirmado_gps', 'no_asistio'];

/**
 * ¿Suma en PARTICIPACIONES? Cancelar un partido conserva la nómina tal cual,
 * así que hay que mirar también el partido. Una solicitud sin responder no es
 * una participación (ni un próximo partido).
 */
export function cuentaComoParticipacion(row) {
  return ESTADOS_PARTICIPACION.includes(row?.estado) && row?.match?.estado !== 'cancelado';
}

/** ¿Suma en PRÓXIMOS? Tengo cupo, el partido sigue en pie y no ha empezado. */
export function esProximoPartido(row, ahora = Date.now()) {
  if (row?.estado !== 'inscrito' || !cuentaComoParticipacion(row) || !row.match?.hora) return false;
  return new Date(row.match.hora).getTime() >= ahora;
}

export function participacionEstado(row) {
  if (row?.match?.estado === 'cancelado') return PARTICIPACION_ESTADO.cancelado;
  const estado = row?.estado;
  const hora = row?.match?.hora ? new Date(row.match.hora).getTime() : null;
  const yaPaso = hora !== null && Number.isFinite(hora) && hora < Date.now();

  if (estado === 'confirmado_gps') return PARTICIPACION_ESTADO.jugado;
  if (estado === 'no_asistio') return PARTICIPACION_ESTADO.ausente;
  if (estado === 'cancelado') return PARTICIPACION_ESTADO.cancelado;
  if (estado === 'pendiente') return PARTICIPACION_ESTADO.pendiente;
  if (estado === 'inscrito') {
    if (!yaPaso) return PARTICIPACION_ESTADO.confirmado;
    // Quien organiza marca la asistencia de los demás, nunca la suya: su fila
    // queda «inscrito». No suma verificados ni mueve el TrueScore.
    const organizo = row.id_jugador && row.id_jugador === row.match?.id_organizador;
    return organizo ? PARTICIPACION_ESTADO.organizaste : PARTICIPACION_ESTADO.sinVerificar;
  }
  return PARTICIPACION_ESTADO.cancelado;
}

/**
 * '2026-07-28T21:00:00Z' → '28 jul'.
 *
 * `toLocaleDateString` con es-CL devuelve "28-jul" en algunos motores (y
 * "28 jul." en otros), así que normalizamos guiones y el punto de la
 * abreviatura para que la fecha se vea igual en web y en nativo.
 */
export function fechaCorta(iso) {
  if (!iso) return '';
  try {
    return new Date(iso)
      .toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })
      .replace(/-/g, ' ')
      .replace('.', '')
      .trim();
  } catch {
    return '';
  }
}

/**
 * Línea secundaria de una participación: '28 jul · Cancha Los Robles'.
 * Se omiten los tramos vacíos en vez de dejar separadores colgando.
 */
export function metaParticipacion(row) {
  return [fechaCorta(row?.match?.hora), row?.match?.cancha_nombre || row?.match?.comuna]
    .filter(Boolean)
    .join(' · ');
}

/** 'Ñuñoa · 12 partidos' — omite lo que no exista. */
export function metaJugador(profile, partidosJugados) {
  const partes = [];
  partes.push(profile?.comuna || 'Comuna no indicada');
  if (partidosJugados > 0) {
    partes.push(`${partidosJugados} ${partidosJugados === 1 ? 'partido' : 'partidos'}`);
  } else {
    partes.push('Sin partidos');
  }
  return partes.join(' · ');
}

/** Inicial para el avatar sin foto. '@vicente22' → 'V'. */
export function inicialDe(profile) {
  const base = (profile?.username || '').trim();
  return base ? base[0].toUpperCase() : '?';
}

/**
 * ¿El perfil está "recién creado"? Se deriva de los datos reales, no de una
 * bandera manual: sin foto, sin bio, sin posición, sin partidos y sin fotos.
 */
export function perfilIncompleto({ profile, history, photos }) {
  if (!profile) return false;
  const sinFoto = !profile.foto_url;
  const sinBio = !profile.bio || !profile.bio.trim();
  const sinPosicion = posicionesReales(profile.posicion_preferida).length === 0;
  const sinActividad = (history || []).length === 0;
  const sinFotos = (photos || []).length === 0;
  return sinFoto && sinBio && sinPosicion && sinActividad && sinFotos;
}

/**
 * Encabezado de la tarjeta «Estado de la cuenta» de Perfil.
 *
 * P04: si la consulta fallaba, el servicio devolvía `suspended: false` y la
 * tarjeta afirmaba «Cuenta en buen estado · Sin sanciones ni restricciones
 * activas». Ahora un fallo llega como `desconocido` y se dice eso.
 *
 * @returns {{ tono: 'ok'|'sancion'|'desconocido', titulo: string, sub: string }}
 */
export function encabezadoEstadoDeCuenta({ suspended = false, desconocido = false, hasta = null, ausencias = 0 } = {}) {
  if (desconocido) {
    return {
      tono: 'desconocido',
      titulo: 'No pudimos comprobar el estado de la cuenta',
      sub: 'Revisa tu conexión y vuelve a abrir el perfil',
    };
  }
  if (suspended) {
    const n = Number(ausencias) || 0;
    return {
      tono: 'sancion',
      titulo: 'Sanción activa',
      sub: [
        hasta ? `No puede inscribirse hasta el ${hasta}` : 'No puede inscribirse',
        n > 0 ? `${n} ${n === 1 ? 'ausencia' : 'ausencias'}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  }
  return { tono: 'ok', titulo: 'Cuenta en buen estado', sub: 'Sin sanciones ni restricciones activas' };
}

/**
 * La pista bajo las estrellas de «Reputación». Distingue «no hay
 * evaluaciones» de «no pudimos cargarlas» (P05).
 */
export function pistaDeValoracion(rating) {
  if (rating?.desconocido) return 'No pudimos cargar las evaluaciones';
  if (rating?.hasRatings) return `${rating.count} ${rating.count === 1 ? 'evaluación' : 'evaluaciones'}`;
  return 'Sin evaluaciones todavía';
}

/**
 * Confirmadas y ausencias del jugador (P01). Con el conteo del servidor
 * (`getConteoDeAsistencias`) se usa ése: el historial cargado son sólo las
 * últimas 20 filas, y contar ahí dejaba fuera ausencias viejas. Sin conteo
 * (falló), lo cargado, como antes.
 */
export function contadoresDeAsistencia(history, conteo = null) {
  if (
    conteo &&
    Number.isFinite(Number(conteo.confirmadas)) &&
    Number.isFinite(Number(conteo.ausencias))
  ) {
    return { confirmadas: Number(conteo.confirmadas), ausencias: Number(conteo.ausencias) };
  }
  const rows = history || [];
  return {
    confirmadas: rows.filter((h) => h.estado === 'confirmado_gps').length,
    ausencias: rows.filter((h) => h.estado === 'no_asistio').length,
  };
}

/**
 * El conteo que usa Perfil. En un perfil ajeno el historial llega sin las
 * filas con atraso o ausencia (290): si el conteo falló, calcular la tasa con
 * esa lista mostraría una asistencia mejor que la real. Se dice que no cargó.
 */
export function conteoDelPerfil(conteo, propio) {
  if (conteo) return conteo;
  return propio ? null : { confirmadas: 0, ausencias: 0, total: null, desconocido: true };
}

/**
 * Cuántas asistencias verificadas mostrar. El contador del perfil no suma los
 * partidos entre clubes ni otros cierres que sí marcan la nómina, y salía
 * «0 verificados» junto a una tasa del 100 %. Las filas, en cambio, se pierden
 * si se borra el partido. Vale la mayor de las dos.
 */
export function asistenciasVerificadas(contador, filas) {
  return Math.max(Number(contador) || 0, Number(filas) || 0);
}

/**
 * El club que muestra la ficha del perfil.
 *
 * En el perfil PROPIO es el club activo, el mismo que el Inicio muestra como
 * «Mi club»: antes salía el primero de la lista y no calzaba (2026-11-30).
 * Si hay más de uno se dice cuántos más («SixSiete +2»). `null` cuando no hay
 * club, o la lista no cargó (quien llama decide qué decir).
 *
 * @param {Array<{club:{id:string,nombre:string}}>|null} clubs
 * @param {string|null} activoId el club activo (sólo para el perfil propio)
 */
export function clubDelPerfil(clubs, activoId = null) {
  if (!Array.isArray(clubs) || clubs.length === 0) return null;
  const elegido = clubs.find((c) => c?.club?.id === activoId) || clubs[0];
  const nombre = elegido?.club?.nombre;
  if (!nombre) return null;
  return clubs.length > 1 ? `${nombre} +${clubs.length - 1}` : nombre;
}

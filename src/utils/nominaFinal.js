/**
 * Nómina final y estadísticas del club (Premium, migración 209).
 *
 * Lógica pura para `ClubNominaFinalScreen` y `ClubEstadisticasScreen`: no
 * importa red ni React, así que se prueba con `node --test`.
 *
 * El servidor manda: `guardar_nomina_final()` valida lo mismo que
 * `validarNomina()` y además quién puede guardar. Esto es para avisar antes
 * de mandar, no para autorizar.
 */

/** Topes por campo. Son los CHECK de `club_nomina_jugadores` (209). */
export const TOPES_NOMINA = Object.freeze({
  goles: 30,
  asistencias: 30,
  amarillas: 2,
  rojas: 1,
});

const CAMPOS = Object.keys(TOPES_NOMINA);

function entero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** Una fila como la usa la pantalla, venga de donde venga. */
export function normalizarFila(fila = {}) {
  return {
    userId: fila.user_id ?? fila.userId ?? null,
    username: fila.username || 'Jugador',
    fotoUrl: fila.foto_url ?? fila.fotoUrl ?? null,
    asistio: fila.asistio !== false,
    goles: entero(fila.goles),
    asistencias: entero(fila.asistencias),
    amarillas: entero(fila.amarillas),
    rojas: entero(fila.rojas),
    mvp: fila.mvp === true,
  };
}

/** La respuesta de `nomina_final_club()` lista para dibujar. */
export function normalizarNomina(respuesta) {
  if (!respuesta || respuesta.premium !== true) {
    return { premium: false, filas: [] };
  }
  return {
    premium: true,
    puedeEditar: respuesta.puede_editar === true,
    jugado: respuesta.jugado === true,
    hora: respuesta.hora || null,
    rivalNombre: respuesta.rival_nombre || 'Rival',
    golesAFavor: respuesta.goles_a_favor ?? null,
    golesEnContra: respuesta.goles_en_contra ?? null,
    cerrada: Boolean(respuesta.cerrada_at),
    filas: (respuesta.filas || []).map(normalizarFila),
  };
}

/**
 * Suma o resta en un campo, dentro de sus topes. Quien no asistió no suma
 * nada: el servidor lo guarda en cero igual.
 */
export function ajustarCampo(filas, userId, campo, delta) {
  if (!CAMPOS.includes(campo)) return filas;
  return filas.map((f) => {
    if (f.userId !== userId || !f.asistio) return f;
    const valor = Math.min(TOPES_NOMINA[campo], Math.max(0, f[campo] + delta));
    return valor === f[campo] ? f : { ...f, [campo]: valor };
  });
}

/**
 * Marca o desmarca la asistencia. Desmarcarla deja en cero lo que tenía y
 * le quita el MVP: es lo que el servidor guardaría.
 */
export function alternarAsistencia(filas, userId) {
  return filas.map((f) => {
    if (f.userId !== userId) return f;
    if (f.asistio) {
      return { ...f, asistio: false, goles: 0, asistencias: 0, amarillas: 0, rojas: 0, mvp: false };
    }
    return { ...f, asistio: true };
  });
}

/** Un MVP por partido: marcar a uno desmarca al anterior; tocarlo otra vez lo quita. */
export function alternarMvp(filas, userId) {
  const objetivo = filas.find((f) => f.userId === userId);
  if (!objetivo || !objetivo.asistio) return filas;
  const quitar = objetivo.mvp;
  return filas.map((f) => {
    if (f.userId === userId) return { ...f, mvp: !quitar };
    return f.mvp ? { ...f, mvp: false } : f;
  });
}

/** Lo que se le manda a `guardar_nomina_final()`. */
export function filasParaGuardar(filas) {
  return filas.map((f) => ({
    user_id: f.userId,
    asistio: f.asistio,
    goles: f.asistio ? f.goles : 0,
    asistencias: f.asistio ? f.asistencias : 0,
    amarillas: f.asistio ? f.amarillas : 0,
    rojas: f.asistio ? f.rojas : 0,
    mvp: f.asistio && f.mvp,
  }));
}

/**
 * Errores que el servidor rechazaría, dichos como los leería el capitán.
 * Devuelve `null` si la nómina se puede mandar.
 */
export function validarNomina(filas) {
  if (!filas.length) return 'No hay jugadores en la nómina.';
  if (!filas.some((f) => f.asistio)) return 'Marca al menos a un jugador que asistió.';
  if (filas.filter((f) => f.mvp).length > 1) return 'Sólo puede haber un MVP por partido.';
  if (filas.some((f) => f.mvp && !f.asistio)) return 'El MVP tiene que haber asistido.';
  return null;
}

/** «12 asistieron · 7 goles · MVP: pedro» para el pie de la nómina. */
export function resumenNomina(filas) {
  const asistieron = filas.filter((f) => f.asistio).length;
  const goles = filas.reduce((s, f) => s + (f.asistio ? f.goles : 0), 0);
  const mvp = filas.find((f) => f.mvp);
  const partes = [
    `${asistieron} ${asistieron === 1 ? 'asistió' : 'asistieron'}`,
    `${goles} ${goles === 1 ? 'gol' : 'goles'}`,
  ];
  if (mvp) partes.push(`MVP: ${mvp.username}`);
  return partes.join(' · ');
}

// ── Estadísticas ─────────────────────────────────────────────────────

/** La respuesta de `estadisticas_club_premium()` lista para dibujar. */
export function normalizarEstadisticas(respuesta) {
  if (!respuesta || respuesta.premium !== true) {
    return { premium: false, puedeEditar: respuesta?.puede_editar === true, jugadores: [], partidos: [] };
  }
  return {
    premium: true,
    puedeEditar: respuesta.puede_editar === true,
    jugadores: (respuesta.jugadores || []).map((j) => ({
      userId: j.user_id,
      username: j.username || 'Jugador',
      fotoUrl: j.foto_url || null,
      partidos: entero(j.partidos),
      convocados: entero(j.convocados),
      goles: entero(j.goles),
      asistencias: entero(j.asistencias),
      amarillas: entero(j.amarillas),
      rojas: entero(j.rojas),
      mvps: entero(j.mvps),
    })),
    partidos: (respuesta.partidos || []).map((p) => ({
      matchId: p.match_id,
      hora: p.hora || null,
      rivalNombre: p.rival_nombre || 'Rival',
      golesAFavor: p.goles_a_favor ?? null,
      golesEnContra: p.goles_en_contra ?? null,
      nomina: p.nomina || 'pendiente',
    })),
  };
}

/**
 * Los líderes del club: goleador, asistidor, más MVP y más presente. Un
 * empate en el primer lugar se muestra como empate, no se elige a uno al
 * azar; y con todos en cero no hay líder.
 */
export function lideresDelClub(jugadores) {
  const lider = (campo) => {
    const maximo = Math.max(0, ...jugadores.map((j) => j[campo]));
    if (maximo === 0) return null;
    const empatados = jugadores.filter((j) => j[campo] === maximo);
    return { valor: maximo, nombres: empatados.map((j) => j.username) };
  };
  return {
    goleador: lider('goles'),
    asistidor: lider('asistencias'),
    mvp: lider('mvps'),
    presente: lider('partidos'),
  };
}

/** «pedro» o «pedro y juan» o «pedro, juan y 2 más». */
export function nombresDeLider(lider) {
  if (!lider) return '';
  const n = lider.nombres;
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} y ${n[1]}`;
  return `${n[0]}, ${n[1]} y ${n.length - 2} más`;
}

/** Ranking por un campo, sin los que están en cero. */
export function rankingPor(jugadores, campo) {
  return jugadores
    .filter((j) => j[campo] > 0)
    .sort((a, b) => b[campo] - a[campo] || a.username.localeCompare(b.username, 'es'));
}

/** Rótulo y tono del estado de la nómina de un partido. */
export function estadoNomina(nomina) {
  if (nomina === 'cerrada') return { label: 'Nómina cerrada', tono: 'ok' };
  if (nomina === 'borrador') return { label: 'Nómina sin cerrar', tono: 'aviso' };
  return { label: 'Sin nómina', tono: 'pendiente' };
}

/** «Ganamos 5-3», «Empatamos 2-2», «Perdimos 1-4» o `null` sin marcador. */
export function textoMarcador(golesAFavor, golesEnContra) {
  if (golesAFavor == null || golesEnContra == null) return null;
  const verbo =
    golesAFavor > golesEnContra ? 'Ganamos' : golesAFavor < golesEnContra ? 'Perdimos' : 'Empatamos';
  return `${verbo} ${golesAFavor}-${golesEnContra}`;
}

/**
 * «sáb 29 nov» con la hora del dispositivo, como `formatHora()` del
 * historial. `null` si la fecha no sirve.
 */
export function fechaPartido(hora) {
  if (!hora) return null;
  const d = new Date(hora);
  if (Number.isNaN(d.getTime())) return null;
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  return `${dias[d.getDay()]} ${d.getDate()} ${meses[d.getMonth()]}`;
}

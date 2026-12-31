/**
 * Partidos fuera de la app (Premium, migración 218).
 *
 * Lógica pura para `ClubPartidoExternoScreen`, `ClubEstadisticasScreen` y el
 * acceso rápido de la ficha del club: no importa red ni React, así que se
 * prueba con `node --test`.
 *
 * El servidor manda: `guardar_partido_externo()` valida lo mismo que
 * `validarPartidoExterno()` y además quién puede, el plan y el tope de la
 * semana. Esto es para avisar antes de mandar, no para autorizar.
 *
 * La nómina reutiliza las filas de `nominaFinal.js`: `asistio` es «jugó».
 * Así `ajustarCampo`, `alternarAsistencia` y `alternarMvp` sirven igual.
 */

import { normalizarFila, TOPES_NOMINA } from './nominaFinal.js';

/** Los mismos límites que la 218. */
export const LIMITES_EXTERNO = Object.freeze({
  rivalMin: 2,
  rivalMax: 60,
  lugarMax: 80,
  golesMax: 30,
  diasAtras: 180,
  topeSemanal: 3,
  jugadoresMax: 30,
});

const DIA_MS = 86400000;
const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

function entero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

function deIso(iso) {
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

function aIso(fecha) {
  return fecha.toISOString().slice(0, 10);
}

/** 'AAAA-MM-DD' de hoy en Chile, que es como cuenta el servidor. */
export function hoyEnChile(ahora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);
  return partes.slice(0, 10);
}

/** Suma (o resta) días a una fecha 'AAAA-MM-DD'. */
export function moverDia(iso, dias) {
  return aIso(new Date(deIso(iso).getTime() + dias * DIA_MS));
}

/** ¿Se puede mover la fecha un día más en esa dirección? */
export function puedeMoverDia(iso, dias, hoyISO, diasAtras = LIMITES_EXTERNO.diasAtras) {
  const destino = moverDia(iso, dias);
  return destino <= hoyISO && destino >= moverDia(hoyISO, -diasAtras);
}

/** «Hoy», «Ayer» o «Mié 3 dic». */
export function etiquetaFecha(iso, hoyISO) {
  if (!iso) return '';
  if (iso === hoyISO) return 'Hoy';
  if (hoyISO && iso === moverDia(hoyISO, -1)) return 'Ayer';
  const d = deIso(iso);
  return `${DIAS_CORTOS[d.getUTCDay()]} ${d.getUTCDate()} ${MESES_CORTOS[d.getUTCMonth()]}`;
}

/**
 * La respuesta de `partido_externo_club()` lista para el formulario. Las
 * filas son todos los integrantes que no están en pausa; los que jugaron
 * (o, al editar, los que ya estaban guardados) parten marcados.
 */
export function normalizarFormularioExterno(respuesta, ahora = new Date()) {
  if (!respuesta || respuesta.premium !== true) {
    return { premium: false, puedeEditar: respuesta?.puede_editar === true, filas: [] };
  }
  const hoy = respuesta.hoy || hoyEnChile(ahora);
  const partido = respuesta.partido || null;
  const guardadas = new Map((partido?.filas || []).map((f) => [f.user_id, f]));

  // Quien jugó y ya salió del club sigue en el partido: sin su fila, corregir
  // el lugar borraba sus goles.
  const delClub = new Set((respuesta.integrantes || []).map((i) => i.user_id));
  const salieron = (partido?.filas || [])
    .filter((f) => !delClub.has(f.user_id))
    .map((f) => ({ user_id: f.user_id, username: `${f.username || 'Jugador'} (ya no está)`, foto_url: f.foto_url }));

  const filas = [...(respuesta.integrantes || []), ...salieron]
    .filter((i) => !i.en_pausa || guardadas.has(i.user_id))
    .map((i) => {
      const g = guardadas.get(i.user_id);
      return normalizarFila({
        user_id: i.user_id,
        username: i.username,
        foto_url: i.foto_url,
        asistio: Boolean(g),
        goles: g?.goles,
        asistencias: g?.asistencias,
        amarillas: g?.amarillas,
        rojas: g?.rojas,
        mvp: g?.mvp === true,
      });
    });

  return {
    premium: true,
    puedeEditar: respuesta.puede_editar === true,
    hoy,
    diasAtras: entero(respuesta.dias_atras) || LIMITES_EXTERNO.diasAtras,
    topeSemanal: entero(respuesta.tope_semanal) || LIMITES_EXTERNO.topeSemanal,
    creadosSemana: entero(respuesta.creados_semana),
    partidoId: partido?.id || null,
    datos: {
      rivalNombre: partido?.rival_nombre || '',
      jugadoEl: partido?.jugado_el ? String(partido.jugado_el).slice(0, 10) : hoy,
      golesAFavor: entero(partido?.goles_a_favor),
      golesEnContra: entero(partido?.goles_en_contra),
      lugar: partido?.lugar || '',
    },
    creadoPor: partido?.creado_por_username || null,
    editadoPor: partido?.editado_por_username || null,
    filas,
  };
}

/** Sube o baja el marcador dentro de 0–30. */
export function ajustarMarcador(datos, campo, delta) {
  if (campo !== 'golesAFavor' && campo !== 'golesEnContra') return datos;
  const valor = Math.min(LIMITES_EXTERNO.golesMax, Math.max(0, entero(datos[campo]) + delta));
  return valor === datos[campo] ? datos : { ...datos, [campo]: valor };
}

/** Cuánto suman los jugadores marcados. */
export function sumasDeNomina(filas) {
  return filas.reduce(
    (s, f) =>
      f.asistio
        ? { jugaron: s.jugaron + 1, goles: s.goles + f.goles, asistencias: s.asistencias + f.asistencias }
        : s,
    { jugaron: 0, goles: 0, asistencias: 0 }
  );
}

/**
 * El primer problema que el servidor rechazaría, o `null`. Mismos textos
 * que la 218 para que la persona lea lo mismo venga de donde venga.
 */
export function validarPartidoExterno(datos, filas, { hoy, diasAtras = LIMITES_EXTERNO.diasAtras, fechaGuardada = null } = {}) {
  const rival = String(datos?.rivalNombre || '').trim();
  if (rival.length < LIMITES_EXTERNO.rivalMin || rival.length > LIMITES_EXTERNO.rivalMax) {
    return 'Escribe contra quién jugaron (entre 2 y 60 letras)';
  }
  if (!datos.jugadoEl || (hoy && datos.jugadoEl > hoy)) {
    return 'El partido tiene que haberse jugado ya';
  }
  // Un partido viejo se corrige; lo que no se puede es elegir esa fecha.
  if (hoy && datos.jugadoEl !== fechaGuardada && datos.jugadoEl < moverDia(hoy, -diasAtras)) {
    return 'Sólo se registran partidos de los últimos 180 días';
  }
  if (String(datos.lugar || '').trim().length > LIMITES_EXTERNO.lugarMax) {
    return 'El lugar puede tener hasta 80 letras';
  }
  const jugaron = filas.filter((f) => f.asistio);
  if (jugaron.length === 0) return 'Marca al menos a un jugador que haya jugado';
  if (jugaron.length > LIMITES_EXTERNO.jugadoresMax) return 'La nómina puede tener hasta 30 jugadores';
  if (jugaron.filter((f) => f.mvp).length > 1) return 'Sólo puede haber un MVP por partido';
  for (const f of jugaron) {
    for (const [campo, tope] of Object.entries(TOPES_NOMINA)) {
      if (f[campo] < 0 || f[campo] > tope) return 'Hay un número fuera de rango en la nómina';
    }
  }
  const { goles, asistencias } = sumasDeNomina(filas);
  if (goles > datos.golesAFavor) return 'Los goles de los jugadores suman más que los goles a favor';
  if (asistencias > datos.golesAFavor) return 'Hay más asistencias que goles a favor';
  return null;
}

/** Lo que recibe `guardar_partido_externo`: sólo quienes jugaron. */
export function partidoExternoParaGuardar(datos, filas) {
  return {
    datos: {
      rival_nombre: String(datos.rivalNombre || '').trim(),
      jugado_el: datos.jugadoEl,
      goles_a_favor: entero(datos.golesAFavor),
      goles_en_contra: entero(datos.golesEnContra),
      lugar: String(datos.lugar || '').trim() || null,
    },
    filas: filas
      .filter((f) => f.asistio)
      .map((f) => ({
        user_id: f.userId,
        goles: f.goles,
        asistencias: f.asistencias,
        amarillas: f.amarillas,
        rojas: f.rojas,
        mvp: f.mvp === true,
      })),
  };
}

/** «Quedan 2 de 3 esta semana» o el aviso de que se llegó al tope. */
export function textoCupoSemanal(creados, tope = LIMITES_EXTERNO.topeSemanal) {
  const quedan = Math.max(0, tope - entero(creados));
  if (quedan === 0) return `El club ya registró ${tope} partidos fuera de la app esta semana`;
  return `${quedan === 1 ? 'Queda' : 'Quedan'} ${quedan} de ${tope} esta semana`;
}

// ── Estadísticas: «Todo», «En la app», «Fuera de la app» ─────────────

export const VISTAS_ESTADISTICAS = Object.freeze([
  { clave: 'todo', label: 'Todo' },
  { clave: 'app', label: 'En la app' },
  { clave: 'fuera', label: 'Fuera de la app' },
]);

const CAMPOS_TABLA = ['partidos', 'goles', 'asistencias', 'amarillas', 'rojas', 'mvps'];

const SIN_EXTERNOS = Object.freeze({ partidos: 0, goles: 0, asistencias: 0, amarillas: 0, rojas: 0, mvps: 0 });

/**
 * Los jugadores con los números de la vista elegida, ordenados por goles y
 * después asistencias. `jugador.externos` viene de `normalizarEstadisticas`
 * (`nominaFinal.js`).
 */
export function jugadoresSegunVista(jugadores, vista = 'todo') {
  const filas = (jugadores || []).map((j) => {
    const ext = j.externos || SIN_EXTERNOS;
    const valores = {};
    for (const c of CAMPOS_TABLA) {
      const app = entero(j[c]);
      valores[c] = vista === 'app' ? app : vista === 'fuera' ? ext[c] : app + ext[c];
    }
    return { ...j, ...valores };
  });
  return filas.sort(
    (a, b) =>
      b.goles - a.goles ||
      b.asistencias - a.asistencias ||
      String(a.username).localeCompare(String(b.username), 'es')
  );
}

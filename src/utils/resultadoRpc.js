/**
 * Resultado del encuentro y asistencia real (migraciones 48 y 48b).
 *
 * ES UN ESPEJO, NO LA AUTORIDAD, igual que `cambioRpc.js` y
 * `revisionSancion.js`. `proponer_resultado()` y `confirmar_resultado()`
 * vuelven a comprobar la membresía, el estado del desafío y quién propuso
 * cada vez; lo de acá existe para no ofrecer un botón que el servidor va a
 * rechazar, nunca para decidir por él.
 *
 * Vive fuera de `services/clubResults.js` por la misma razón que
 * `cambioRpc.js` vive fuera de `clubMatchChanges.js`: el servicio importa el
 * cliente de Supabase y no se puede cargar en una prueba, mientras que ESTO
 * —los nombres de los argumentos, la traducción de la respuesta y qué botón
 * corresponde— es exactamente lo que se rompe en silencio.
 */

import { esFaltaDeEsquema } from './cambioRpc.js';
import { sujetoDelEvento } from './cambioPartido.js';

export { esFaltaDeEsquema };

export const FALTA_MIGRACION_RESULTADO = {
  message:
    'Registrar o confirmar el resultado necesita una migración que todavía no está en Supabase. Avisa al equipo antes de volver a intentarlo.',
};

/**
 * Único estado del desafío en el que se puede proponer un resultado nuevo.
 *
 * `resultado_en_disputa` NO entra acá (corrección de la migración 48b): es
 * terminal desde el lado del club — ni el proponente ni el contrario pueden
 * reabrirlo con una propuesta nueva, sólo la moderación, igual que
 * `bloqueado_sancion` sólo lo desbloquea una revisión resuelta.
 */
export const ESTADOS_CON_RESULTADO = ['esperando_resultado'];

/**
 * Argumentos de `proponer_resultado(p_challenge_id, p_goles_local, p_goles_visitante, p_asistencia)`.
 *
 * `p_asistencia` es la lista de ids de jugadores que SÍ llegaron; el resto de
 * los inscritos queda `no_asistio`. Ausente o no-arreglo viaja como `null`
 * («no toques la asistencia»); un arreglo vacío se conserva tal cual («nadie
 * de los inscritos llegó»), porque son dos respuestas distintas del lado del
 * servidor.
 */
export function argumentosProponerResultado(challengeId, golesLocal, golesVisitante, asistencia) {
  return {
    p_challenge_id: challengeId,
    p_goles_local: Number(golesLocal),
    p_goles_visitante: Number(golesVisitante),
    p_asistencia: Array.isArray(asistencia) ? asistencia : null,
  };
}

/**
 * Argumentos de `confirmar_resultado(p_result_id, p_aceptar)`.
 *
 * `p_aceptar` se fuerza a booleano: la firma lo declara `boolean` y mandar 1
 * o la cadena 'false' es un error de casteo del lado del servidor.
 */
export function argumentosConfirmarResultado(resultId, aceptar) {
  return {
    p_result_id: resultId,
    p_aceptar: !!aceptar,
  };
}

/**
 * Convierte la respuesta de las RPC al `{ data, error }` del resto de los
 * servicios.
 *
 * Las dos devuelven `{ ok, reason }` en vez de lanzar: no ser el club
 * contrario o llegar con el desafío en el estado equivocado no son errores
 * del sistema, son respuestas, y la pantalla las muestra tal cual.
 */
export function comoResultadoResultado(data, error, etiqueta = 'resultado') {
  if (error) {
    console.error(`[FutFinder] ${etiqueta}:`, error);
    if (esFaltaDeEsquema(error)) return { data: null, error: FALTA_MIGRACION_RESULTADO };
    return { data: null, error: { message: error.message || 'No se pudo completar la acción.' } };
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.ok === false) {
    return { data: null, error: { message: row.reason || 'No se pudo completar la acción.' } };
  }
  return { data: row || null, error: null };
}

/**
 * LAS TRES FRASES DE LOS EVENTOS DEL RESULTADO.
 *
 * Se arman acá y no en la base, igual que las de los cambios (46), la
 * cancelación (47) y las revisiones (47c): la fila de
 * `club_challenge_events` guarda `tipo` y `payload` —datos—, nunca una frase,
 * así que la redacción se corrige sin migrar nada.
 *
 * POR QUÉ EXISTEN. Hasta la Tarea 6.3 las tres burbujas del resultado eran las
 * únicas del hilo que TIRABAN SU PAYLOAD A LA BASURA: decían «Se registró un
 * resultado, a la espera de confirmación» sin el marcador ni el club, mientras
 * el aviso push del MISMO evento sí decía «chatgpt2 propuso 3-1». El hilo al
 * que ese push manda contaba menos que el push.
 *
 * EL MARCADOR VA SIEMPRE ANCLADO: «3-1 (local-visitante)». El payload trae
 * `goles_local` y `goles_visitante` pero no dice qué club fue local, y en un
 * hilo donde están los dos clubes un «3-1» suelto se lee al revés la mitad de
 * las veces. La perspectiva de cada club es cosa del historial
 * (`utils/historialClub.js`), no del hilo del encuentro.
 */

/** '3-1 (local-visitante)', o `null` si el evento no trae marcador. */
function marcadorDelEvento(payload) {
  const gl = Number(payload?.goles_local);
  const gv = Number(payload?.goles_visitante);
  if (payload?.goles_local === null || payload?.goles_local === undefined) return null;
  if (payload?.goles_visitante === null || payload?.goles_visitante === undefined) return null;
  if (!Number.isFinite(gl) || !Number.isFinite(gv)) return null;
  return `${gl}-${gv} (local-visitante)`;
}

/** «Club A (@vicente) registró el resultado: 3-1 (local-visitante).» */
export function textoResultadoPropuesto(payload) {
  const sujeto = sujetoDelEvento(payload?.club_proponente_nombre, payload?.actor_username);
  const marcador = marcadorDelEvento(payload);
  const base = marcador
    ? `${sujeto} registró el resultado: ${marcador}.`
    : `${sujeto} registró el resultado del partido.`;
  return `${base} Falta que lo confirme el club contrario.`;
}

/** «Club B (@juan) confirmó el resultado: 3-1 (local-visitante).» */
export function textoResultadoConfirmado(payload) {
  const sujeto = sujetoDelEvento(payload?.club_confirma_nombre, payload?.actor_username);
  const marcador = marcadorDelEvento(payload);
  const base = marcador
    ? `${sujeto} confirmó el resultado: ${marcador}.`
    : `${sujeto} confirmó el resultado.`;
  return `${base} Quedó en el historial de los dos clubes.`;
}

/**
 * «Club B (@juan) rechazó el marcador 3-1 (local-visitante).»
 *
 * Y dice lo que pasa después, que desde la 48b NO es «propongan otro»: el
 * encuentro se queda en disputa hasta que la moderación lo revise. El servidor
 * dice lo mismo desde la migración 50, en el aviso y en el motivo de error.
 */
export function textoResultadoDisputado(payload) {
  const sujeto = sujetoDelEvento(payload?.club_responde_nombre, payload?.actor_username);
  const marcador = marcadorDelEvento(payload);
  const base = marcador
    ? `${sujeto} rechazó el marcador ${marcador}.`
    : `${sujeto} rechazó el resultado propuesto.`;
  return `${base} El encuentro queda en disputa: sólo la moderación puede reabrirlo.`;
}

/**
 * Los inscritos separados por club, el local primero. Los diez iban en una
 * sola lista: para marcar quién no llegó había que saberse el plantel rival.
 */
export function nominaPorClub(inscritos, clubes) {
  const filas = inscritos || [];
  const grupos = [clubes?.local, clubes?.visitante]
    .filter((c) => c?.id)
    .map((c) => ({ id: c.id, nombre: c.nombre, filas: filas.filter((a) => a.club_id === c.id) }));
  const conocidos = new Set(grupos.map((g) => g.id));
  const sueltos = filas.filter((a) => !conocidos.has(a.club_id));
  if (sueltos.length) grupos.push({ id: 'otros', nombre: grupos.length ? 'Otros' : '', filas: sueltos });
  return grupos.filter((g) => g.filas.length);
}

/** Los clubes del desafío donde soy administrador. */
function misClubesDelDesafio(challenge, clubesAdmin) {
  const delDesafio = [challenge?.club_retador_id, challenge?.club_retado_id].filter(Boolean);
  const admin = (Array.isArray(clubesAdmin) ? clubesAdmin : [])
    .filter((id) => id && delDesafio.includes(id));
  return { delDesafio, admin };
}

/**
 * Si «Proponer resultado» y «Confirmar resultado» corresponden, y por qué no.
 *
 * PROPONE UNO DE LOS DOS CLUBES, NUNCA EL QUE ADMINISTRA LOS DOS: después
 * sería quien confirma su propia propuesta por la otra puerta (mismo
 * conflicto que 43d/46/47).
 *
 * CONFIRMA EL CLUB CONTRARIO, NUNCA EL PROPONENTE: ni la persona que propuso
 * (aunque el desafío tenga otro administrador), ni un administrador que
 * también pertenece al club proponente.
 */
export function accionesDeResultado({
  challenge = null,
  clubesAdmin = [],
  resultadoActivo = null,
  miUserId = null,
} = {}) {
  const c = challenge || {};
  const { delDesafio, admin } = misClubesDelDesafio(c, clubesAdmin);

  const esDeClubes = delDesafio.length === 2;
  const administroLosDos = admin.length > 1;
  const miClubId = admin.length === 1 ? admin[0] : null;

  const salida = {
    esDeClubes,
    soyAdmin: admin.length > 0,
    administroLosDos,
    miClubId,
    puedeProponer: false,
    puedeConfirmar: false,
    bloqueoProponer: null,
    bloqueoConfirmar: null,
  };

  if (!esDeClubes) return salida;

  const enEstadoDeResultado = ESTADOS_CON_RESULTADO.includes(c.estado);

  // ── proponer ──────────────────────────────────────────────────
  if (!salida.soyAdmin) {
    salida.bloqueoProponer =
      'Solo un administrador de alguno de los dos clubes puede proponer el resultado.';
  } else if (administroLosDos) {
    salida.bloqueoProponer =
      'Administras los dos clubes de este encuentro: no puedes proponer el resultado en nombre de uno solo.';
  } else if (!enEstadoDeResultado) {
    salida.bloqueoProponer = 'Este desafío no está esperando un resultado.';
  } else if (resultadoActivo?.estado === 'propuesto') {
    salida.bloqueoProponer = 'Ya hay un resultado propuesto esperando confirmación del otro club.';
  }
  salida.puedeProponer = !salida.bloqueoProponer;

  // ── confirmar ─────────────────────────────────────────────────
  if (!resultadoActivo || resultadoActivo.estado !== 'propuesto') {
    salida.bloqueoConfirmar = 'No hay ningún resultado propuesto esperando confirmación.';
  } else if (miUserId && resultadoActivo.propuesto_por === miUserId) {
    salida.bloqueoConfirmar = 'No puedes confirmar tu propio resultado: lo confirma el club contrario.';
  } else if (!salida.soyAdmin) {
    salida.bloqueoConfirmar = 'Solo un administrador del club contrario puede confirmar este resultado.';
  } else if (administroLosDos || miClubId === resultadoActivo.club_proponente_id) {
    // Administrar los dos clubes implica pertenecer también al proponente;
    // administrar sólo el proponente lo dice directamente. Mismo mensaje que
    // el servidor en los dos casos.
    salida.bloqueoConfirmar = administroLosDos
      ? 'No puedes confirmar un resultado propuesto por un club al que perteneces.'
      : 'Solo un administrador del club contrario puede confirmar este resultado.';
  }
  salida.puedeConfirmar = !salida.bloqueoConfirmar;

  return salida;
}

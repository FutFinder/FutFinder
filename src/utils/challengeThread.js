/**
 * El hilo de negociación de un desafío entre clubes.
 *
 * Es un TIPO DE HILO NUEVO (`challenge:<id>`), no un DM ampliado: el chat
 * de negociación lo comparten TODOS los administradores de ambos clubes y
 * tiene que poder existir en paralelo al mensaje privado que dos de esos
 * administradores puedan tener entre ellos. Son dos conversaciones
 * distintas y ninguna pisa a la otra.
 *
 * Puro a propósito — sin React, sin Supabase y sin colores literales: las
 * funciones devuelven el NOMBRE del acento, y el componente decide con qué
 * token lo pinta. Ese es el punto donde más adelante entrará el color
 * temático de cada club sin tocar este archivo.
 *
 * La autoridad sobre quién ve el hilo es la RLS (migración 42,
 * `chat_puede_ver_desafio` / `chat_puede_escribir_desafio`), nunca esto.
 */

// La extensión explícita es a propósito: estas funciones se prueban con
// `node --test`, que resuelve ESM sin las extensiones implícitas de Metro.
import { estadoLabel, esEstadoCerrado, plazoRestante } from '../services/clubChallengeRules.js';

/** Prefijo del hilo. Hermano de 'dm:', 'match:' y 'club:'. */
export const CHALLENGE_THREAD_PREFIX = 'challenge:';

/**
 * `chat_reads.thread_key` tiene `check (length between 3 and 120)`. Con el
 * prefijo y un uuid son 46 caracteres, pero la comprobación se deja
 * explícita para que un cambio de formato no rompa la lectura en silencio.
 */
export const THREAD_KEY_MIN = 3;
export const THREAD_KEY_MAX = 120;

/** 'challenge:<uuid>' a partir del id del desafío. */
export function challengeThreadKey(challengeId) {
  if (!challengeId) return null;
  const key = `${CHALLENGE_THREAD_PREFIX}${challengeId}`;
  if (key.length < THREAD_KEY_MIN || key.length > THREAD_KEY_MAX) return null;
  return key;
}

/** ¿Esta clave de hilo es la de un desafío? */
export function isChallengeThreadKey(key) {
  return typeof key === 'string' && key.startsWith(CHALLENGE_THREAD_PREFIX);
}

/**
 * Devuelve `{ challengeId }` o null. Se valida que quede algo después del
 * prefijo: 'challenge:' a secas no es un hilo.
 */
export function parseChallengeThread(key) {
  if (!isChallengeThreadKey(key)) return null;
  const challengeId = key.slice(CHALLENGE_THREAD_PREFIX.length);
  if (!challengeId) return null;
  return { challengeId };
}

/**
 * «Club Retante vs Club Retado» — siempre en ese orden, sin importar desde
 * qué club se mire. Que el título no dependa del lector es lo que hace que
 * los dos administradores estén hablando del mismo desafío.
 */
export function challengeThreadTitle(thread) {
  const retador = thread?.club_retador?.nombre;
  const retado = thread?.club_retado?.nombre;
  if (retador && retado) return `${retador} vs ${retado}`;
  return 'Desafío entre clubes';
}

/** Subtítulo de la bandeja: el estado del ciclo, en español. */
export function challengeThreadSubtitle(thread) {
  return estadoLabel(thread?.estado);
}

/**
 * Cuenta atrás de la negociación.
 *
 * `ahora` se recibe como argumento y `vence_at` viene del servidor: el
 * reloj del teléfono no puede regalar ni quitar horas de negociación.
 * Devuelve null fuera de `negociacion`: `procesar_vencimiento_desafio()` sólo
 * hace vencer ese estado, y la fila conserva `negociacion_vence_at` para
 * siempre. Con sólo mirar si estaba cerrado, un partido ya publicado seguía
 * diciendo «Quedan 2 días» para algo que nadie estaba esperando.
 */
export function challengeCountdown(thread, ahora = new Date()) {
  if (!thread?.vence_at || thread?.estado !== 'negociacion') return null;
  const plazo = plazoRestante(thread.vence_at, ahora);
  if (plazo.vencido) {
    return { vencido: true, label: 'Plazo vencido', prorroga: !!thread.prorroga_abierta };
  }
  return {
    vencido: false,
    label: `${/^1 /.test(plazo.label) ? 'Queda' : 'Quedan'} ${plazo.label}`,
    prorroga: !!thread.prorroga_abierta,
  };
}

/**
 * Arma el contexto que espera `getChallengeCta`.
 *
 * Existe como función pura por una razón concreta: la pantalla lo armaba
 * a mano y nombraba la variable local en español (`miClubId`) mientras que
 * el contrato de `getChallengeCta` usa la clave en inglés (`myClubId`).
 * Con la forma abreviada de objeto, ese desajuste no producía una clave
 * mal puesta —que sería un fallo silencioso— sino una referencia a un
 * identificador inexistente, y el hilo reventaba en cada render.
 *
 * Acá la traducción entre el nombre local y la clave del contrato ocurre
 * en un solo lugar, cubierto por pruebas que fijan el nombre de la clave.
 *
 * `misClubIds` son los clubes donde el usuario es administrador vigente.
 *
 * `propuesta` y `respuestasProrroga` llegan desde el servidor: la primera
 * decide si el usuario revisa la propuesta o espera al rival, y de la segunda
 * sale `miRespuestaProrroga`, que es lo que distingue «responde tu club» de
 * «ya respondiste, falta el otro». Se resuelve acá y no en la pantalla por lo
 * mismo de siempre: es una traducción de nombres, y esas se hacen en un solo
 * lugar con pruebas encima.
 */
export function challengeCtaContext({
  challenge = null,
  misClubIds = [],
  // TODAS mis membresías en los clubes del desafío, con cualquier rol. Es
  // distinto de `misClubIds`, que son solo aquellas donde soy administrador.
  // La diferencia importa: `aprobar_propuesta` y `rechazar_propuesta` exigen
  // NO pertenecer al club proponente ni siquiera como jugador, así que sin
  // este dato la interfaz ofrecería un botón que el servidor va a rechazar.
  misClubIdsTodos = null,
  // Los clubes del desafío donde tengo el permiso `results`, sea por ser
  // administrador o porque me lo delegaron (migración 119). Registrar y
  // confirmar el resultado los autoriza ESE permiso en el servidor, no el
  // rol: sin este dato el hilo le decía «Solo lectura» a quien sí podía.
  misClubIdsResultados = null,
  // Lo mismo con `answerChallenge`. Se filtra contra el club RETADO y no
  // contra los dos: `aceptar_desafio()` exige el permiso en ese club en
  // concreto (119:666), así que tenerlo en el club que retó no habilita
  // nada — ofrecer el botón ahí sería mandar al usuario contra un 42501.
  misClubIdsResponder = null,
  online = true,
  sancion = null,
  propuesta = null,
  respuestasProrroga = [],
  resultado = null,
} = {}) {
  const clubes = Array.isArray(misClubIds) ? misClubIds.filter(Boolean) : [];
  const delDesafio = [challenge?.club_retador_id, challenge?.club_retado_id].filter(Boolean);
  const conResultados = (Array.isArray(misClubIdsResultados) ? misClubIdsResultados : [])
    .filter(Boolean)
    .filter((id) => delDesafio.includes(id));
  const conRespuesta = (Array.isArray(misClubIdsResponder) ? misClubIdsResponder : [])
    .filter(Boolean)
    .filter((id) => id === challenge?.club_retado_id);
  // Mi club en este desafío es mi club, lo administre o no: si no, el delegado
  // de resultados no podría distinguir «esperando al rival» de «te toca
  // confirmar», que es exactamente lo que diferencia esos dos estados. Por lo
  // mismo entra el delegado de respuestas: sin club propio resuelto,
  // `soyRetador` sería falso por omisión y no por haber mirado el desafío.
  const myClubId =
    clubes.find((id) => delDesafio.includes(id)) ||
    conResultados[0] ||
    conRespuesta[0] ||
    null;

  // Unión y no reemplazo: ser administrador implica ser integrante, así que
  // omitir `misClubIdsTodos` nunca puede dar menos pertenencias de las que ya
  // se conocían.
  const todos = [
    ...new Set([...clubes, ...(Array.isArray(misClubIdsTodos) ? misClubIdsTodos.filter(Boolean) : [])]),
  ];
  const proponente = propuesta?.club_proponente_id || null;

  const respuestas = Array.isArray(respuestasProrroga) ? respuestasProrroga : [];
  const mia = myClubId ? respuestas.find((r) => r?.club_id === myClubId) : null;

  return {
    challenge: challenge || {},
    myClubId,
    soyAdmin: clubes.length > 0,
    puedeResultados: conResultados.length > 0,
    puedeResponderDesafio: conRespuesta.length > 0,
    pertenezcoAlProponente: !!proponente && todos.includes(proponente),
    online,
    sancion,
    propuesta,
    // `null` significa «mi club todavía no responde»; el booleano, lo que
    // respondió. Un `undefined` acá haría que la interfaz volviera a pedir
    // una respuesta que el club ya dio.
    miRespuestaProrroga: mia ? !!mia.respuesta : null,
    resultado,
  };
}

/**
 * Qué acento lleva la tarjeta de la bandeja.
 *
 * Devuelve el NOMBRE del acento, no un color: el componente lo traduce a
 * tokens. Los valores posibles son 'important', 'neon', 'challenge',
 * 'club' y null.
 *
 * El rojo neón ('neon') marca un desafío recién aceptado y se apaga POR
 * ADMINISTRADOR: `abierto_alguna_vez` sale de `chat_reads`, que es por
 * usuario, así que a un administrador se le apaga sin apagárselo al resto.
 */
export function resolveThreadAccent(thread) {
  if (!thread) return null;

  // El aviso /importante manda sobre todo lo demás: es el único mensaje
  // que atraviesa el silencio. Hoy solo existe en el chat de club.
  if (thread.has_important) return 'important';

  if (thread.type === 'challenge') {
    return thread.abierto_alguna_vez ? 'challenge' : 'neon';
  }

  if (thread.type === 'club') return 'club';

  return null;
}

/**
 * Texto de la píldora inferior de la tarjeta de desafío.
 *
 * Mientras no se haya abierto dice que hay un desafío nuevo; después baja
 * el tono a una etiqueta discreta con el estado real del ciclo, que es lo
 * que de verdad importa a partir del segundo vistazo.
 */
export function challengeCardLabel(thread) {
  if (!thread?.abierto_alguna_vez) return 'Nuevo desafío aceptado';
  if (esEstadoCerrado(thread?.estado)) return estadoLabel(thread.estado);
  if (thread?.estado === 'negociacion') return 'Negociación activa';
  return estadoLabel(thread?.estado);
}

/**
 * Cuál de los dos clubes del desafío es el mío, o `null`.
 *
 * DE ACÁ SALE EL ACENTO DEL HILO. `ChallengeHeader`, `CambioPartidoCard` y la
 * barra «Ver / Crear partido de club» se pintan con `temaDeClub()` del club
 * que devuelve esta función. Pintar con el del rival sería exactamente el
 * error que el rediseño de Clubes existe para borrar: el color es identidad,
 * y en un desafío hay dos identidades enfrentadas.
 *
 * `club_challenges` no trae los clubes embebidos, así que la decisión se toma
 * con las membresías ya cargadas y la fila se trae aparte.
 *
 * `misClubIds` es CUALQUIER membresía, de jugador o de admin: un jugador sin
 * cargo también ve el hilo con el color de su club aunque no pueda responder
 * nada.
 *
 * Pertenecer a los dos clubes pasa —cuentas de staff, pruebas— y gana el
 * retador. No es un desempate al azar: es fijo para que el hilo no cambie de
 * color entre dos aperturas.
 *
 * Sin desafío cargado o sin membresía reconocible devuelve `null`, y
 * `temaDeClub(null)` cae sola al verde de siempre: nunca se queda sin color.
 */
export function clubPropioDelDesafio(desafio, misClubIds) {
  if (!desafio) return null;
  const mios = Array.isArray(misClubIds) ? misClubIds : [];
  if (mios.includes(desafio.club_retador_id)) return desafio.club_retador_id;
  if (mios.includes(desafio.club_retado_id)) return desafio.club_retado_id;
  return null;
}

/**
 * Lo que dice la barra cuando no hay botón que ofrecer.
 *
 * El estado ya está escrito al lado, así que repetirlo («Finalizado» sobre
 * «Finalizado») no informa. Y sin `hint` se usa el rótulo de la acción, que
 * es el que dice a quién se espera: antes no se dibujaba nada.
 */
export function textoDeLaBarra(cta, estado) {
  const texto = cta?.hint || cta?.label || null;
  return texto && texto !== estadoLabel(estado) ? texto : null;
}

/**
 * El desafío mismo como primera burbuja del hilo.
 *
 * La fecha, la zona y el mensaje que escribió quien desafió viajan en
 * `club_challenges` y no se mostraban en ninguna parte: el club retado
 * aceptaba sin saber qué le estaban proponiendo. No es una fila de la
 * bitácora; se arma acá con la fila del desafío. Sin los nombres todavía
 * cargados devuelve null, para no decir «Un club desafió a otro club».
 */
export function eventoDeApertura(desafio, clubes = {}) {
  const retador = clubes[desafio?.club_retador_id]?.nombre;
  const retado = clubes[desafio?.club_retado_id]?.nombre;
  if (!desafio?.created_at || !retador || !retado) return null;
  return {
    id: 'apertura',
    tipo: 'desafio_enviado',
    created_at: desafio.created_at,
    payload: {
      retador,
      retado,
      fecha: desafio.fecha_propuesta || null,
      zona: desafio.zona || null,
      mensaje: desafio.mensaje || null,
      modalidad: desafio.modalidad || null,
    },
  };
}

/** «Club A desafió a Club B. Propone: sábado 26 de diciembre, 20:00 · Ñuñoa. «…»» */
export function textoDeApertura(p = {}) {
  const formato = { futbol5: ' a fútbol 5', futbol7: ' a fútbol 7', futbol11: ' a fútbol 11' }[p.modalidad] || '';
  const partes = [`${p.retador || 'Un club'} desafió a ${p.retado || 'otro club'}${formato}.`];
  const d = p.fecha ? new Date(p.fecha) : null;
  const cuando =
    d && !Number.isNaN(d.getTime())
      ? `${d
          .toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
          .replace(',', '')}, ${d.toLocaleTimeString('es-CL', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })}`
      : null;
  const donde = String(p.zona || '').trim() || null;
  const propone = [cuando, donde].filter(Boolean).join(' · ');
  if (propone) partes.push(`Propone: ${propone}.`);
  const mensaje = String(p.mensaje || '').trim();
  if (mensaje) partes.push(`«${mensaje}»`);
  return partes.join(' ');
}

const ACEPTACION_AUTOMATICA = /^⚔️ Desafío aceptado\. Tienen \d+ horas para acordar/;

/**
 * Los mensajes sin el aviso automático de aceptación cuando la bitácora ya lo
 * cuenta. `aceptar_desafio()` escribe las dos cosas, y el mensaje sale además
 * como si lo hubiera tecleado quien aceptó. El mensaje se queda en la base:
 * es el que da vista previa y no leídos en la bandeja.
 */
export function sinAceptacionRepetida(mensajes = [], eventos = []) {
  if (!eventos.some((e) => e?.tipo === 'aceptado')) return mensajes;
  return mensajes.filter((m) => !ACEPTACION_AUTOMATICA.test(m?.content || ''));
}

/**
 * Mensajes y eventos en orden, marcando cuál abre cada día.
 *
 * El separador lo calculaba `decorateMessages` mirando sólo mensajes, así que
 * los eventos anteriores al primer mensaje del día quedaban sin fecha.
 */
export function ordenarHilo(items = []) {
  const orden = [...items].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return orden.map((x, i) => ({
    ...x,
    abreDia: i === 0 || new Date(orden[i - 1].at).toDateString() !== new Date(x.at).toDateString(),
  }));
}

/**
 * TrueScore del lado de la app: sólo PRESENTA lo que calcula el servidor.
 *
 * Nada acá suma ni resta puntos. Los umbrales de los niveles, el costo de
 * salirse y cada evento del historial llegan de Postgres (`truescore_ajustes`,
 * `truescore_costo_salida`, `truescore_eventos`, migración 134). Si un número
 * cambia en `truescore_config`, la app lo muestra sin tocar este archivo.
 *
 * Vive en `utils/` y sin importar nada de React ni de Supabase para poder
 * probarlo con `node --test`.
 */

/*
 * CÓMO SE LLAMA EL PUNTAJE, EN UN SOLO SITIO.
 *
 * La app mantiene los dos mundos: con `truescore_fase1` encendido el puntaje
 * se llama TrueScore, y con el flag apagado sigue siendo el Trust Score de
 * antes. El nombre estaba escrito a mano en una treintena de rótulos, así que
 * con la fase activa el jugador leía «TrueScore» en Perfil y «Trust Score
 * mínimo» dos pantallas más allá, para el mismo número.
 *
 * Quién lo fija: `getTrueScoreAjustes()` llama a `fijarNombrePuntaje()` en
 * cuanto el servidor responde. Esto NO decide nada, sólo recuerda la última
 * respuesta —igual que el caché de ajustes del servicio—, y así las funciones
 * puras de `matchRules.js` y `matches.js` pueden escribir el nombre correcto
 * sin importar React ni Supabase y sin cambiar sus firmas.
 *
 * Antes de la primera respuesta vale «TrueScore», que es el de producción: una
 * pantalla que se dibuja antes y no vuelve a pintarse (los detalles del chat
 * abiertos por su dirección) se quedaba con el nombre antiguo.
 */
const NOMBRE_ANTIGUO = 'Trust Score';
const NOMBRE_NUEVO = 'TrueScore';
let nombreActivo = NOMBRE_NUEVO;

/** Lo llama el servicio con la respuesta de `truescore_ajustes`. */
export function fijarNombrePuntaje(fase1) {
  nombreActivo = fase1 ? NOMBRE_NUEVO : NOMBRE_ANTIGUO;
}

/**
 * El nombre para un flag que ya se tiene a mano.
 *
 * Es la que usan los componentes, con el `fase1` del hook: así el rótulo se
 * vuelve a pintar cuando llegan los ajustes. `nombrePuntaje()` lee el valor
 * recordado y no avisa a nadie de que cambió, así que sólo sirve fuera de
 * React —en las reglas puras— donde no hay render que rehacer.
 */
export function nombrePuntajeDe(fase1) {
  return fase1 ? NOMBRE_NUEVO : NOMBRE_ANTIGUO;
}

/** «TrueScore» o «Trust Score», según la última respuesta del servidor. */
export function nombrePuntaje() {
  return nombreActivo;
}

/**
 * El nivel de un puntaje según la tabla que manda el servidor
 * (`niveles`, de mayor a menor). Devuelve null si no hay tabla: sin TrueScore
 * activo la app no pinta niveles.
 */
export function nivelTrueScore(puntaje, niveles) {
  if (!Array.isArray(niveles) || niveles.length === 0) return null;
  const n = Number(puntaje);
  if (!Number.isFinite(n)) return null;
  const ordenados = [...niveles].sort((a, b) => Number(b.desde) - Number(a.desde));
  return ordenados.find((nv) => n >= Number(nv.desde)) || ordenados[ordenados.length - 1];
}

/**
 * Qué hace de verdad confirmar con GPS, en una frase.
 *
 * Con fase 1 el GPS sólo deja constancia de que llegaste: los puntos los
 * aplica el organizador cuando confirma la asistencia (`confirmar_asistencia`,
 * migración 134). Prometer «suma a tu Trust Score» era describir el flujo
 * antiguo, que sigue vivo con el flag apagado.
 */
export function textoEfectoGps(fase1) {
  return fase1
    ? 'Deja registrado que llegaste a la cancha. Los puntos de TrueScore los aplica el organizador cuando confirma la asistencia.'
    : 'Confirmar suma a tu Trust Score.';
}

/** Cómo se sube el puntaje, para la tarjeta de «no puedes unirte». */
export function textoComoSubir(fase1) {
  return fase1
    ? 'Tu TrueScore sube cuando asistes a tiempo y el organizador lo confirma, y más aún con cada partido seguido.'
    : 'Sube tu Trust Score jugando partidos y confirmando asistencia con GPS.';
}

// ------------------------------------------------- el costo antes de salir

/**
 * En qué estado quedó la consulta de `truescore_costo_salida`.
 *
 * Tres respuestas distintas que la pantalla mezclaba en una sola: mientras la
 * RPC no contestaba, y también si fallaba, el botón decía «Salir del partido»
 * sin costo y se dejaba pulsar. El jugador confirmaba a ciegas una acción que
 * le resta puntos.
 *
 *   `undefined` → todavía no contesta          → 'cargando'
 *   `null`      → la RPC falló (lo que devuelve el servicio ante un error)
 *                 o el servidor no dio un costo usable  → 'error'
 *   `{ ok: true, puntos }` → 'listo'; `puntos` puede ser 0, y cero es un
 *                 costo válido que hay que mostrar, no un hueco.
 */
export function estadoCostoSalida(respuesta) {
  if (respuesta === undefined) {
    return { estado: 'cargando', costo: null, error: null };
  }
  if (respuesta === null) {
    return {
      estado: 'error',
      costo: null,
      error: 'No pudimos calcular cuánto te cuesta. Revisa tu conexión e inténtalo de nuevo.',
    };
  }
  if (!respuesta.ok) {
    return { estado: 'error', costo: null, error: respuesta.reason || 'No pudimos calcular cuánto te cuesta.' };
  }
  // `Number(null)` es 0, así que un `puntos: null` habría pasado por un cero
  // válido y habilitado el botón con un costo que el servidor nunca dio.
  if (respuesta.puntos === null || respuesta.puntos === undefined
      || !Number.isFinite(Number(respuesta.puntos))) {
    return { estado: 'error', costo: null, error: 'El servidor no devolvió un costo válido.' };
  }
  return { estado: 'listo', costo: respuesta, error: null };
}

/** «−7 pts» / «sin costo» para el botón que confirma la salida. */
export function sufijoCosto(costo) {
  const n = Number(costo?.puntos);
  if (!Number.isFinite(n)) return '';
  return n > 0 ? ` (−${n} pts)` : ' (sin costo)';
}

// ----------------------------------------------------------------- teléfono

/**
 * En qué estado quedó la consulta de `mi_telefono` (migración 138).
 *
 * El mismo error que el costo de salida, en otra pantalla: «no pudimos
 * consultarlo» se convertía en «no tiene teléfono». Una caída de red le
 * mostraba el formulario de registro a alguien que ya tenía su número
 * guardado, y guardar desde ahí escribía sobre un estado desconocido.
 *
 *   `undefined`        → todavía no contesta            → 'cargando'
 *   `{ ok: false }`    → no se pudo consultar           → 'error'
 *   `{ ok: true, … }`  → la respuesta real del servidor → 'listo'
 *
 * `puedeGuardar` es la respuesta a la única pregunta que importa antes de
 * escribir: ¿sabemos qué hay guardado? Sólo el tercer caso dice que sí.
 */
export function estadoTelefono(respuesta) {
  if (respuesta === undefined) {
    return { estado: 'cargando', datos: null, error: null, puedeGuardar: false };
  }
  if (!respuesta || respuesta.ok !== true) {
    return {
      estado: 'error',
      datos: null,
      error: respuesta?.reason || 'No pudimos consultar tu teléfono. Inténtalo de nuevo.',
      puedeGuardar: false,
    };
  }
  return { estado: 'listo', datos: respuesta, error: null, puedeGuardar: true };
}

// --------------------------------------------------------- historial largo

/**
 * Pega una página nueva al historial ya cargado sin repetir ni perder filas.
 *
 * Dos razones para que exista y no sea un `concat`:
 *
 *   · El historial antiguo pagina con `lte` sobre `created_at` para no
 *     perder los empates de segundo, así que devuelve a propósito las filas
 *     del borde otra vez. Acá se descartan por `id`.
 *   · Mientras el jugador baja pueden entrar eventos nuevos. Son más nuevos
 *     que todo lo cargado, así que no entran por el final: se ignoran hasta
 *     que la pantalla recargue desde arriba, y ninguna fila vieja se duplica
 *     ni se salta por el desplazamiento.
 *
 * El orden de lo ya cargado se respeta tal cual: sólo se agrega al final.
 */
export function fusionarHistorial(actual = [], nuevas = []) {
  const vistos = new Set(actual.map((f) => String(f.id)));
  const agregadas = [];
  for (const fila of nuevas) {
    const clave = String(fila?.id);
    if (!fila || vistos.has(clave)) continue;
    vistos.add(clave);
    agregadas.push(fila);
  }
  return { filas: [...actual, ...agregadas], agregadas: agregadas.length };
}

/** Marcas que acepta el organizador, en el orden en que se muestran. */
export const MARCAS_ASISTENCIA = ['asistio', 'tarde', 'no_fue'];

/**
 * ¿Marcó a todos los de la nómina? La confirmación es de una sola vez y el
 * servidor la rechaza incompleta; la pantalla lo dice antes de intentarlo.
 */
export function marcasCompletas(nomina = [], marcas = {}) {
  const faltan = nomina.filter((j) => !MARCAS_ASISTENCIA.includes(marcas[j.user_id]));
  return { completas: faltan.length === 0 && nomina.length > 0, faltan: faltan.length };
}

/**
 * ¿Sigue abierto el plazo para confirmar la asistencia? Desde el fin del
 * partido hasta `horas` después. El servidor vuelve a comprobarlo con su reloj.
 */
export function plazoAsistenciaAbierto(match, horas, ahora = Date.now()) {
  if (!match?.hora) return false;
  if (match.asistencia_confirmada_at || match.asistencia_vencida_at) return false;
  const fin = new Date(match.hora).getTime() + (Number(match.duracion_min) || 90) * 60000;
  return ahora >= fin && ahora <= fin + Number(horas) * 3600000;
}

function puntos(n) {
  return `${n} ${n === 1 ? 'punto' : 'puntos'}`;
}

/**
 * La regla de salida en una frase, sin números: los puntos exactos los dice
 * el servidor al abrir la confirmación (`truescore_costo_salida`).
 */
export const TEXTO_REGLA_SALIDA_TS =
  'Salirte de un cupo que tomaste te resta puntos, y mientras antes avises, menos: la penalización baja a medida que falta más para el partido.';

/** Qué decirle a un jugador antes de salirse, con el costo del servidor. */
export function textoCostoSalida(costo) {
  if (!costo?.ok) return null;
  const n = Number(costo.puntos) || 0;
  if (n === 0) {
    return `Salirte ahora no te resta puntos de TrueScore.${costo.rompe_racha ? ' Eso sí, pierdes tu racha de asistencias.' : ' Otro jugador podrá tomar tu cupo.'}`;
  }
  const base = `Salirte ahora te resta ${puntos(n)} de TrueScore.`;
  const extra = costo.rompe_racha
    ? ' Además pierdes tu racha de asistencias.'
    : ' Otro jugador puede tomar tu cupo, pero la penalización se aplica igual.';
  return base + extra;
}

/** Qué decirle al organizador antes de cancelar, con el costo del servidor. */
export function textoCostoCancelacion(costo, tipo) {
  if (!costo?.ok) return null;
  if (tipo === 'lluvia' || tipo === 'cierre_cancha') {
    return 'Por lluvia o cierre de cancha no pierdes puntos, y el partido queda neutro para todos.';
  }
  const n = Number(costo.puntos) || 0;
  if (n === 0) {
    return `Cancelas con ${costo.horas_sin_costo} h o más de aviso: no pierdes puntos. Para los jugadores el partido queda neutro.`;
  }
  return `Tu TrueScore baja ${puntos(n)} porque cancelas con menos de ${costo.horas_sin_costo} h de aviso. Para los jugadores el partido queda neutro.`;
}

const TITULOS_EVENTO = {
  inicio: 'Inicio de TrueScore',
  asistio: 'Asististe a tiempo',
  tarde: 'Llegaste tarde',
  planton: 'No fuiste y no avisaste',
  salida: 'Te saliste del partido',
  neutro: 'Sin cambios',
  cancelacion_organizador: 'Cancelaste un partido',
  sin_confirmar_organizador: 'No confirmaste la asistencia',
  reversion: 'Reclamo aceptado',
  reclamo_organizador: 'Un reclamo probó una marca errónea',
  bono_organizador: 'Confirmaste la asistencia a tiempo',
  inactividad: 'Tiempo sin jugar',
};

/** Tipos que un jugador puede reclamar (fase 2): lo marcaron tarde o ausente. */
const RECLAMABLES = ['tarde', 'planton'];

/**
 * ¿Se puede reclamar este evento? Sólo tardanzas y ausencias marcadas en un
 * partido, dentro del plazo que manda el servidor, y si todavía no hay un
 * reclamo por él. El servidor vuelve a comprobarlo todo.
 */
export function puedeReclamar(evento, { fase2, plazoHoras, reclamo, companeros, necesarias, ahora = Date.now() } = {}) {
  if (!fase2 || !evento || !evento.match_id) return false;
  if (!RECLAMABLES.includes(evento.tipo)) return false;
  if (reclamo) return false;
  // El servidor exige compañeros que hayan asistido; si se sabe que no
  // alcanzan, el botón sólo llevaría a un error.
  if (Number.isFinite(companeros) && companeros < (Number(necesarias) || 2)) return false;
  const creado = new Date(evento.created_at).getTime();
  if (!Number.isFinite(creado)) return false;
  return ahora <= creado + Number(plazoHoras) * 3600000;
}

/**
 * Qué reclama un compañero: ¿lo marcaron atrasado o ausente? El servidor no lo
 * manda con el reclamo, así que sale de su marca en la nómina. Sin la marca
 * (o si ya se corrigió) no se afirma ninguna de las dos.
 */
export function textosDelReclamo(reclamo, attendees = []) {
  const marca = (attendees || []).find((a) => a?.username && a.username === reclamo?.usuario)?.asistencia;
  const quien = `@${reclamo?.usuario || 'jugador'}`;
  if (marca === 'tarde') return { titulo: `${quien} dice que llegó a tiempo`, boton: 'Sí, llegó a tiempo' };
  if (marca === 'no_fue') return { titulo: `${quien} dice que sí fue al partido`, boton: 'Sí, fue al partido' };
  return { titulo: `${quien} reclama su marca de asistencia`, boton: 'Sí, tiene razón' };
}

/** El estado de un reclamo dicho en una frase. */
export function textoEstadoReclamo(reclamo) {
  if (!reclamo) return null;
  if (reclamo.estado === 'aceptado') return 'Reclamo aceptado: se corrigió tu marca.';
  if (reclamo.estado === 'vencido') return 'Tu reclamo se cerró sin las confirmaciones necesarias.';
  const n = Number(reclamo.confirmaciones) || 0;
  const total = Number(reclamo.necesarias) || 0;
  return `Reclamo abierto: ${n} de ${total} compañeros confirmaron.`;
}

/** Una fila de `truescore_eventos` lista para el historial. */
export function describirEvento(e) {
  if (!e) return null;
  const aplicados = Number(e.puntos_aplicados) || 0;
  const esInicio = e.tipo === 'inicio';
  const titulo = TITULOS_EVENTO[e.tipo] || 'Movimiento';
  return {
    id: e.id,
    titulo,
    // El motivo que repite el título se veía dos veces en la misma fila.
    detalle: e.motivo && e.motivo !== titulo ? e.motivo : '',
    // El inicio fija el puntaje: se muestra el valor, no la diferencia.
    cambio: esInicio ? `${e.puntaje_despues}` : aplicados > 0 ? `+${aplicados}` : `${aplicados}`,
    tono: esInicio || aplicados === 0 ? 'neutro' : aplicados > 0 ? 'positivo' : 'negativo',
    puntaje: e.puntaje_despues,
    racha: e.racha_despues,
    fecha: e.created_at,
  };
}

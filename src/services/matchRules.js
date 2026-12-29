/**
 * Reglas centralizadas del módulo Partidos.
 *
 * Toda la UI (listado, detalle, wizard, gestión, asistencia) lee de aquí:
 * ningún componente vuelve a escribir un umbral de tiempo, una penalización
 * ni un límite de cupos por su cuenta.
 *
 * IMPORTANTE — estos valores reflejan las reglas REALES del backend, no la
 * maqueta:
 *   · La maqueta dice «sin sanción hasta 1 h 30 antes». El backend usa una
 *     ventana de 2 horas (`leave_match_penalized` / `cancel_match`), así que
 *     mandamos 2 h y lo escribimos así en los textos.
 *   · La maqueta dice «las cuentas nuevas parten en 50». En este backend
 *     `profiles.trust_score` nace en 100 (ver `supabase/schema.sql`).
 * Si alguna de las dos reglas cambia en Postgres, se cambia acá y la app
 * completa queda alineada.
 */

import { nombrePuntaje } from '../utils/trueScore.js';
import { esPartidoDeClubes } from './clubMatchRules.js';

/**
 * Umbral de anticipación y castigos de Trust Score.
 *
 * `freeHours` NO significa que salirse sea gratis: es la frontera entre la
 * sanción leve y la grave, y así lo cobra `leave_match_penalized` en Postgres
 * (3 puntos con más de 2 h de anticipación, 20 después). El texto del CTA
 * prometía «sin sanción» y después se descontaban 3: prometer de menos y
 * cobrar es peor que advertir de más.
 */
export const PENALTY = {
  /** Horas antes del partido que separan la sanción leve de la grave. */
  freeHours: 2,
  /** Puntos que pierde un jugador al salirse. */
  leaveEarly: 3,
  leaveLate: 20,
  /** Puntos que pierde el organizador al cancelar. */
  cancelEarly: 15,
  cancelLate: 25,
};

/** Límites de cupos que acepta la tabla `matches`. */
export const CUPOS = { min: 1, max: 30 };

/** Duraciones ofrecidas al publicar (minutos). */
export const DURACIONES = [60, 90, 120];

/**
 * Niveles del partido, de menor a mayor: los cinco que acepta
 * `matches_nivel_check` desde la migración 217. Son los mismos valores que
 * `clubs.nivel` (199), para que «nivel» signifique lo mismo en toda la app.
 * Los desafíos entre clubes siguen con tres (`club_challenge_proposals`, 156).
 */
export const NIVELES = [
  { value: 'recreativo', label: 'Recreativo', desc: 'Se juega para pasarlo bien' },
  { value: 'amateur', label: 'Amateur', desc: 'Se juega seguido y con ganas de mejorar' },
  { value: 'intermedio', label: 'Intermedio', desc: 'Experiencia habitual jugando' },
  { value: 'competitivo', label: 'Competitivo', desc: 'Exigencia alta, ritmo sostenido' },
  { value: 'elite', label: 'Élite', desc: 'Máxima exigencia, jugadores de nivel alto' },
];

/**
 * Niveles de un DESAFÍO entre clubes: `club_challenge_proposals_nivel_check`
 * (156) sigue en tres. Ofrecer los cinco ahí haría fallar la propuesta con
 * un 23514 sin texto en español.
 */
export const NIVELES_DESAFIO = NIVELES.filter((n) =>
  ['recreativo', 'intermedio', 'competitivo'].includes(n.value),
);

/**
 * Modalidades de un partido normal (`matches_modalidad_check`, migración 183).
 * `total` es el número de jugadores con que se suele jugar: lo usa el
 * formulario para sugerir el total, nunca para imponerlo.
 * Los desafíos entre clubes siguen sólo en 7 y 11 (ver `ClubChallengesScreen`).
 */
/**
 * Categoría del partido o del club (migración 232). `null` = sin definir: lo
 * publicado antes no se etiqueta a ciegas.
 */
export const CATEGORIAS = [
  { value: 'masculino', label: 'Masculino' },
  { value: 'mixto', label: 'Mixto' },
  { value: 'femenino', label: 'Femenino' },
];

export function categoriaLabel(valor) {
  return CATEGORIAS.find((c) => c.value === valor)?.label || null;
}

export function esCategoriaValida(valor) {
  return CATEGORIAS.some((c) => c.value === valor);
}

export const MODALIDADES = [
  { value: 'futbol5', label: 'Fútbol 5', total: 10 },
  { value: 'futbol7', label: 'Fútbol 7', total: 14 },
  { value: 'futbol11', label: 'Fútbol 11', total: 22 },
];

/**
 * El total al elegir modalidad en publicar: el típico de esa modalidad
 * (5→10, 7→14, 11→22), salvo que el total actual sea un número que alguien
 * puso a propósito (uno que no es típico de ninguna). Antes la modalidad
 * venía después del total y había que aceptar una sugerencia para
 * arreglarlo (revisión como jugador, 2026-11-30).
 */
export function totalAlElegirModalidad(modalidad, total) {
  const elegida = MODALIDADES.find((m) => m.value === modalidad);
  if (!elegida) return total;
  const esTipico = MODALIDADES.some((m) => m.total === Number(total));
  return esTipico ? elegida.total : total;
}

/**
 * El título con que se publica: el que se escribió, o uno armado con la
 * modalidad y la comuna («Fútbol 7 en Ñuñoa»). El título dejó de ser
 * obligatorio el 2026-11-30.
 */
export function tituloDelPartido(draft) {
  const propio = (draft?.titulo || '').trim();
  if (propio) return propio;
  const modalidad = MODALIDADES.find((m) => m.value === draft?.modalidad)?.label || 'Partido';
  const comuna = (draft?.comuna || '').trim();
  return comuna ? `${modalidad} en ${comuna}` : modalidad;
}

/**
 * Al editar, el título armado por la app sigue a la modalidad y a la comuna:
 * un «Fútbol 5 en Ñuñoa» que pasaba a Fútbol 7 seguía llamándose Fútbol 5.
 * Un título escrito a mano no se toca.
 */
export function conTituloAlDia(antes, despues) {
  const titulo = (antes?.titulo || '').trim();
  if (!titulo || despues?.titulo !== antes.titulo) return despues;
  if (titulo !== tituloDelPartido({ ...antes, titulo: '' })) return despues;
  return { ...despues, titulo: tituloDelPartido({ ...despues, titulo: '' }) };
}

/**
 * Cuántos inscritos hay sin contar a quien organiza. «1 confirmado» en Editar
 * contra «4/10 confirmados» en Gestionar parecían números que no cuadraban.
 */
export function otrosInscritos(n, { esOrganizador = true } = {}) {
  const base = `${n} ${n === 1 ? 'jugador inscrito' : 'jugadores inscritos'}`;
  if (!esOrganizador) return base;
  return n > 0 ? `${base} además de ti` : 'Todavía no se inscribe nadie más';
}

/** La modalidad con que abre el formulario de publicar. */
export const MODALIDAD_INICIAL = 'futbol7';

/**
 * Si conviene sugerir otro total al elegir la modalidad. Devuelve
 * `{ total, texto }` o `null`.
 *
 * Sólo sugiere cuando el total todavía es el típico de OTRA modalidad (por
 * ejemplo, los 14 con que abre el formulario y se eligió Fútbol 5). Si el
 * usuario escribió su propio total —16, con cambios—, no se le insiste.
 */
export function sugerenciaDeTotal(modalidad, total) {
  const elegida = MODALIDADES.find((m) => m.value === modalidad);
  if (!elegida || Number(total) === elegida.total) return null;
  const esTipico = MODALIDADES.some((m) => m.total === Number(total));
  if (!esTipico) return null;
  return {
    total: elegida.total,
    texto: `${elegida.label} se suele jugar con ${elegida.total} jugadores y tu partido tiene ${total}.`,
  };
}

/**
 * Opciones de puntaje mínimo: respaldo para cuando todavía no llega la tabla
 * de niveles del servidor. Cortan donde corta `truescore_config.niveles`
 * (migración 134): 50 «En observación», 75 «Confiable», 90 «Muy confiable».
 * Antes ofrecía 70 y 85, que no son ningún nivel: «70 o más» dejaba entrar a
 * gente que el resto de la app rotula «En observación».
 */
export const TRUST_OPTS = [
  { value: 0, label: 'Sin mínimo', desc: 'Cualquier jugador puede unirse' },
  { value: 50, label: '50 o más', desc: 'Deja fuera a los «Poco confiable»' },
  { value: 75, label: '75 o más', desc: 'Sólo «Confiable» o «Muy confiable»' },
  { value: 90, label: '90 o más', desc: 'Sólo «Muy confiable»: pocos jugadores calificarán' },
];

/**
 * Las opciones de mínimo según la tabla de niveles del servidor
 * (`useTrueScoreAjustes().niveles`): un corte por nivel, con su nombre. Sin
 * tabla, el respaldo `TRUST_OPTS`. Si el partido ya tenía un mínimo que no
 * es un corte (los viejos 70 u 85), se agrega para que se vea al editarlo.
 */
export function opcionesDeTrustMinimo(niveles = [], actual = null) {
  const validos = (Array.isArray(niveles) ? niveles : [])
    .filter((n) => Number.isInteger(Number(n?.desde)) && Number(n.desde) > 0 && n?.nombre)
    .sort((a, b) => Number(a.desde) - Number(b.desde));

  let opciones = TRUST_OPTS;
  if (validos.length > 0) {
    opciones = [
      TRUST_OPTS[0],
      ...validos.map((n, i) => {
        const mejores = validos.slice(i).map((x) => `«${x.nombre}»`);
        const desc =
          mejores.length === 1
            ? `Sólo ${mejores[0]}: pocos jugadores calificarán`
            : `Sólo ${mejores.slice(0, -1).join(', ')} o ${mejores[mejores.length - 1]}`;
        return { value: Number(n.desde), label: `${Number(n.desde)} o más`, desc };
      }),
    ];
  }

  const v = Number(actual);
  if (Number.isInteger(v) && v > 0 && v <= 100 && !opciones.some((o) => o.value === v)) {
    opciones = [
      ...opciones,
      { value: v, label: `${v} o más`, desc: 'El mínimo que ya tenía este partido' },
    ].sort((a, b) => a.value - b.value);
  }
  return opciones;
}

/** Presets de rango de edad. `null` = sin restricción. */
export const EDAD_PRESETS = [
  { label: 'Sin restricción', min: null, max: null },
  { label: '18 a 25', min: 18, max: 25 },
  { label: '18 a 35', min: 18, max: 35 },
  { label: '25 a 45', min: 25, max: 45 },
  { label: '35 o más', min: 35, max: 99 },
];

/** Distancias del filtro de ubicación. */
export const DIST_OPTS = [
  { label: '2 km', value: 2 },
  { label: '5 km', value: 5 },
  { label: '10 km', value: 10 },
  { label: 'Cualquiera', value: null },
];

/** Minutos que tiene quien está en lista de espera para confirmar su cupo. */
export const WAITLIST_CONFIRM_MINUTES = 30;

/** Radio en metros que valida `confirm_attendance_gps`. */
export const GPS_RADIUS_METERS = 200;

/**
 * La ventana en que el servidor acepta confirmar por GPS: desde 30 minutos
 * antes de la hora hasta 30 minutos después del término calculado
 * (`confirm_attendance_gps`). Las pantallas ofrecían el botón solo DURANTE el
 * partido, así que a 15 minutos del inicio —cuando la gente va llegando a la
 * cancha, que es el momento de confirmar— no había nada que tocar.
 */
export const GPS_WINDOW_MIN = { antes: 30, despues: 30 };

/** Horas después del partido en que el organizador aún puede guardar asistencia. */
export const ATTENDANCE_WINDOW_HOURS = 72;

/** Largo máximo de la descripción. */
export const DESC_MAX = 500;

/** Estados de partido que ya no aceptan inscripciones. */
export const CLOSED_STATES = ['en_curso', 'finalizado', 'cancelado'];

// ---------------------------------------------------------------- helpers

/**
 * Qué decirle a alguien que acaba de confirmar su asistencia por GPS.
 *
 * EL FALLO: las pantallas prometían el punto SIEMPRE. El hilo del chat decía
 * «+1 a tu Trust Score» y el detalle del partido «Suma a tu Trust Score»
 * mirando sólo que hubiera `distance`. Pero el servidor sube el puntaje con
 * `LEAST(trust_score + 1, 100)`, y `profiles.trust_score` NACE en 100: al
 * revisarlo, 32 de 34 perfiles estaban en el tope, así que el caso común era
 * prometer un punto que no se daba.
 *
 * Desde la migración 132 la RPC devuelve `trust_delta` —lo que de verdad
 * subió— y `already` cuando ya estaba confirmado. Acá se traduce a las tres
 * frases posibles, en un solo lugar: eran cuatro copias distintas en cuatro
 * pantallas, y cada una decía una cosa.
 *
 * Una base sin la migración 132 no manda `trust_delta`: en ese caso no se
 * inventa el punto y sólo se confirma el hecho.
 */
export function textoConfirmacionGps(res) {
  if (!res?.ok) return null;

  const metros = Number.isFinite(Number(res.distance))
    ? `Estás a ${Math.round(Number(res.distance))} m de la cancha.`
    : null;

  if (res.already) {
    return { titulo: 'Tu asistencia ya estaba confirmada', detalle: metros || '' };
  }

  // Con TrueScore el GPS ya no da puntos: la asistencia la confirma el
  // organizador después del partido. Sin esta rama el delta 0 se leía como
  // «ya estás al máximo», que con TrueScore casi nunca es verdad.
  if (res.truescore) {
    return {
      titulo: 'Llegada confirmada',
      detalle: [metros, 'Tu TrueScore se actualiza cuando el organizador confirme la asistencia.']
        .filter(Boolean)
        .join(' '),
    };
  }

  const delta = Number(res.trust_delta);
  if (Number.isFinite(delta) && delta > 0) {
    return {
      titulo: 'Asistencia confirmada',
      detalle: [metros, `+${delta} de ${nombrePuntaje()}.`].filter(Boolean).join(' '),
    };
  }
  if (Number.isFinite(delta) && delta === 0) {
    // No es un error: el puntaje ya está en el máximo.
    return {
      titulo: 'Asistencia confirmada',
      detalle: [metros, `Tu ${nombrePuntaje()} ya está al máximo.`].filter(Boolean).join(' '),
    };
  }

  return { titulo: 'Asistencia confirmada', detalle: metros || 'Quedó registrada.' };
}

/**
 * Límites de edad de un partido. `matches_edad_check` admite desde los 12,
 * pero la cuenta se crea desde los 14 (`utils/fechaNacimiento.js`).
 */
export const EDAD_LIMITS = { min: 14, max: 99 };

/**
 * Valida el rango de edad de un partido. Devuelve el mensaje de error, o
 * `null` si está bien.
 *
 * VIVE ACÁ PORQUE SE VALIDABA EN DOS SITIOS Y UNO SE QUEDÓ CORTO. Publicar
 * comprobaba los límites y que el mínimo fuera menor que el máximo;
 * `EditMatchScreen` tenía su propia copia y sólo comprobaba lo segundo, así
 * que al editar se podía mandar `edad_min = 5` y estrellarse contra
 * `matches_edad_check` con el error crudo de Postgres. La comparación es ESTRICTA porque la base exige
 * `edad_min < edad_max`.
 */
export function validarRangoEdad(edadMin, edadMax) {
  const vacio = (v) => v == null || v === '';
  const eMin = vacio(edadMin) ? null : Number(edadMin);
  const eMax = vacio(edadMax) ? null : Number(edadMax);
  const fuera = (v) => !Number.isFinite(v) || v < EDAD_LIMITS.min || v > EDAD_LIMITS.max;

  if (eMin != null && fuera(eMin)) {
    return `La edad mínima debe estar entre ${EDAD_LIMITS.min} y ${EDAD_LIMITS.max}`;
  }
  if (eMax != null && fuera(eMax)) {
    return `La edad máxima debe estar entre ${EDAD_LIMITS.min} y ${EDAD_LIMITS.max}`;
  }
  if (eMin != null && eMax != null && eMin >= eMax) {
    return 'La edad mínima debe ser menor que la máxima';
  }
  return null;
}

/** ¿Falta más que la ventana sin penalización para que empiece el partido? */
export function isPenaltyFree(hora) {
  if (!hora) return true;
  return new Date(hora).getTime() - Date.now() > PENALTY.freeHours * 3600 * 1000;
}

/** Puntos que costaría salirse ahora mismo. */
export function leavePenaltyFor(hora) {
  return isPenaltyFree(hora) ? PENALTY.leaveEarly : PENALTY.leaveLate;
}

/** Puntos que costaría cancelar ahora mismo (organizador). */
export function cancelPenaltyFor(hora) {
  return isPenaltyFree(hora) ? PENALTY.cancelEarly : PENALTY.cancelLate;
}

/**
 * La ventana del filtro «Fin de semana», desde un reloj que se puede fijar.
 *
 * EL FALLO: el cálculo buscaba siempre el PRÓXIMO sábado. Un domingo a
 * mediodía eso apuntaba al sábado de la semana siguiente, así que el partido
 * de esa misma tarde —el fin de semana en el que está parado el usuario—
 * quedaba fuera y aparecían los de dentro de seis días.
 *
 * Si hoy es sábado o domingo, el fin de semana es este: empieza AHORA (no a
 * medianoche, para no ofrecer partidos que ya empezaron) y termina el lunes a
 * las 00:00. El resto de la semana apunta al sábado que viene.
 */
export function ventanaDeFinDeSemana(ahora = new Date()) {
  const dia = ahora.getDay(); // 0 = domingo, 6 = sábado
  const medianoche = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
  const enCurso = dia === 6 || dia === 0;

  const desde = enCurso ? new Date(ahora) : new Date(medianoche);
  if (!enCurso) desde.setDate(desde.getDate() + ((6 - dia + 7) % 7));

  // El lunes a las 00:00 cierra siempre: dos días si arrancamos el sábado.
  const hasta = new Date(medianoche);
  hasta.setDate(hasta.getDate() + (dia === 0 ? 1 : (6 - dia + 7) % 7 + 2));

  return { desde, hasta };
}

/**
 * La ventana de tiempo de un filtro de fecha: `{ desde, hasta }`.
 *
 * Es la MISMA definición para la consulta y para el filtro en memoria. Cuando
 * cada uno calculaba lo suyo, «Fin de semana» significaba una cosa en la base
 * y otra en la pantalla. `hasta` es `null` cuando la ventana no cierra.
 */
export function rangoDeFecha(ventana, ahora = new Date()) {
  const medianoche = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
  const manana = new Date(medianoche);
  manana.setDate(manana.getDate() + 1);

  if (ventana === 'hoy') {
    return { desde: new Date(ahora), hasta: manana };
  }
  if (ventana === 'manana') {
    const pasado = new Date(manana);
    pasado.setDate(pasado.getDate() + 1);
    return { desde: manana, hasta: pasado };
  }
  if (ventana === 'finde') return ventanaDeFinDeSemana(ahora);
  return { desde: null, hasta: null };
}

/** Texto humano de cuánto falta: «1 h 20», «3 días», «ya empezó». */
export function timeUntilLabel(hora) {
  if (!hora) return '';
  const ms = new Date(hora).getTime() - Date.now();
  if (ms <= 0) return 'ya empezó';
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  if (h < 24) return rest ? `${h} h ${rest}` : `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 día' : `${d} días`;
}

/**
 * «Falta 1 día», «Faltan 45 min», «Ya empezó»: la frase entera.
 *
 * Pegar «Falta» delante de `timeUntilLabel` daba «Falta 3 días» y, con el
 * partido en juego, «Falta ya empezó».
 */
export function faltaLabel(hora) {
  const cuanto = timeUntilLabel(hora);
  if (!cuanto) return '';
  if (cuanto === 'ya empezó') return 'Ya empezó';
  return `${/^1 (min|h|día)$/.test(cuanto) ? 'Falta' : 'Faltan'} ${cuanto}`;
}

/** Frase reutilizable sobre la penalización por salir. */
export function leaveRuleText(hora) {
  const free = isPenaltyFree(hora);
  return free
    ? `Salir ahora resta ${PENALTY.leaveEarly} puntos de ${nombrePuntaje()}. Desde ${PENALTY.freeHours} h antes del partido son ${PENALTY.leaveLate}.`
    : `Falta menos de ${PENALTY.freeHours} h: salir ahora resta ${PENALTY.leaveLate} puntos de ${nombrePuntaje()}.`;
}

/**
 * El turno vigente de quien espera en la cola, o `null`.
 *
 * El servidor avisa al primero de la lista y le guarda el cupo por unos
 * minutos (`match_waitlist.confirmar_antes_de`, migración 105). La pantalla
 * solo mostraba «En lista de espera · N° 1» y «Salir de la lista»: el jugador
 * recibía el aviso y no tenía dónde tomar el cupo que ya era suyo.
 */
export function turnoDeLaLista(entrada, ahora = new Date()) {
  const hasta = entrada?.confirmar_antes_de;
  if (!hasta) return null;
  const restanMs = new Date(hasta).getTime() - ahora.getTime();
  if (!(restanMs > 0)) return null;
  return { hasta: new Date(hasta), minutos: Math.max(1, Math.ceil(restanMs / 60000)) };
}

/** Cuántos cupos están guardados ahora mismo para otros de la lista de espera. */
export function cuposGuardados(waitlist = [], myId = null, ahora = new Date()) {
  return (waitlist || []).filter((w) => w.user_id !== myId && turnoDeLaLista(w, ahora || new Date())).length;
}

/**
 * ¿Este partido acepta a cualquiera? (no pide Trust Score mínimo)
 *
 * Es la regla del filtro «Sin mínimo» del buscador y la del contador que
 * ofrece el detalle cuando a alguien lo deja fuera el mínimo del organizador.
 */
export function aceptaACualquiera(match) {
  return Number(match?.min_trust_score || 0) === 0;
}

/**
 * Ventana de confirmación por GPS de un partido: `{ desde, hasta }`.
 * Devuelve `null` si el partido no tiene hora.
 */
export function ventanaGps(match) {
  if (!match?.hora) return null;
  const inicio = new Date(match.hora).getTime();
  const fin = inicio + (match.duracion_min ?? 90) * 60 * 1000;
  return {
    desde: new Date(inicio - GPS_WINDOW_MIN.antes * 60 * 1000),
    hasta: new Date(fin + GPS_WINDOW_MIN.despues * 60 * 1000),
  };
}

/** ¿Estamos dentro de la ventana en que el servidor acepta el GPS? */
export function enVentanaGps(match, ahora = new Date()) {
  const v = ventanaGps(match);
  if (!v) return false;
  const t = ahora.getTime();
  return t >= v.desde.getTime() && t <= v.hasta.getTime();
}

/**
 * ¿El partido ya terminó (hora + duración)?
 *
 * `ahora` se puede fijar: las pantallas que se quedan abiertas mueven su
 * propio reloj, y así la regla se puede probar sin esperar.
 */
export function hasFinished(match, ahora = new Date()) {
  if (!match?.hora) return false;
  const end =
    new Date(match.hora).getTime() + (match.duracion_min ?? 90) * 60 * 1000;
  return ahora.getTime() >= end;
}

/** ¿El partido ya empezó? */
export function hasStarted(match, ahora = new Date()) {
  if (!match?.hora) return false;
  return ahora.getTime() >= new Date(match.hora).getTime();
}

/**
 * Estados en los que un partido no admite evaluaciones entre jugadores.
 *
 * Es uno solo, y se nombra igual para que se pueda mirar desde la pantalla de
 * detalle y desde la de evaluación sin repetir el literal.
 */
export const ESTADOS_SIN_EVALUACION = ['cancelado'];

/** ¿Este partido admite que sus jugadores se califiquen? */
export function partidoAdmiteEvaluaciones(match) {
  if (!match?.hora) return false;
  return !ESTADOS_SIN_EVALUACION.includes(match.estado);
}

/**
 * ¿Puedo calificar a mis compañeros de este partido?
 *
 * EL FALLO QUE LA TRAJO: bastaba con haber confirmado GPS y que hubiera pasado
 * la hora de término. Cancelar un partido NO borra las confirmaciones, así que
 * el detalle de un partido cancelado ofrecía «Calificar a los jugadores» a
 * quien había alcanzado a marcar antes de la cancelación, por un partido que
 * no se jugó. La misma condición la exige ahora el servidor en la política de
 * `ratings` (migración 124): esto es el espejo, no la autoridad.
 */
export function puedeCalificar(match, miAsistencia, ahora = new Date()) {
  if (miAsistencia?.estado !== 'confirmado_gps') return false;
  return evaluacionesAbiertas(match, ahora);
}

/**
 * Minutos desde el inicio antes de los cuales el servidor no acepta notas: la
 * política de `ratings` (migración 124) exige 90 fijos, dure lo que dure.
 */
export const MINUTOS_PARA_CALIFICAR = 90;

/**
 * ¿Ya se puede calificar? Cuando el partido terminó Y pasaron los 90 minutos
 * que pide el servidor. Mirar sólo el término dejaba enviar las notas de un
 * partido de 60 minutos, y el servidor las rechazaba todas.
 */
export function evaluacionesAbiertas(match, ahora = new Date()) {
  if (!partidoAdmiteEvaluaciones(match)) return false;
  const abre = new Date(match.hora).getTime() + MINUTOS_PARA_CALIFICAR * 60 * 1000;
  return hasFinished(match, ahora) && ahora.getTime() >= abre;
}

/** ¿El organizador todavía puede registrar asistencia? */
export function attendanceOpen(match) {
  if (!hasFinished(match)) return false;
  const end =
    new Date(match.hora).getTime() + (match.duracion_min ?? 90) * 60 * 1000;
  return Date.now() <= end + ATTENDANCE_WINDOW_HOURS * 3600 * 1000;
}

/**
 * En qué va el registro de asistencia, para el organizador: hecho, vencido o
 * abierto, con UN solo plazo (`horas`, el que rige hoy).
 */
export function plazoDeAsistencia(match, { horas = ATTENDANCE_WINDOW_HOURS, ahora = new Date() } = {}) {
  if (!match || !hasFinished(match, ahora)) return null;
  if (match.asistencia_confirmada_at) {
    return { estado: 'hecha', abierta: false, texto: 'Ya registraste quién asistió.' };
  }
  const fin = new Date(match.hora).getTime() + (match.duracion_min ?? 90) * 60 * 1000;
  if (match.asistencia_vencida_at || ahora.getTime() > fin + horas * 3600 * 1000) {
    return { estado: 'vencida', abierta: false, texto: 'Se venció el plazo para registrar quién asistió.' };
  }
  return {
    estado: 'abierta',
    abierta: true,
    texto: `Registra quién asistió: tienes hasta ${horas} h después del partido.`,
  };
}

/**
 * En qué pestaña abre «Gestionar partido» si nadie pidió una. Abría siempre en
 * Solicitudes, también con el partido terminado (lo que falta es la
 * asistencia) o con inscripción inmediata (ahí nunca llega ninguna).
 */
export function pestanaDeGestion(match, solicitudes = 0, ahora = new Date()) {
  if (match?.estado === 'cancelado') return 'confirmados';
  if (match?.estado === 'finalizado' || hasFinished(match, ahora)) return 'asistencia';
  if (hasStarted(match, ahora)) return 'confirmados';
  if (solicitudes > 0 || match?.aprobacion === 'manual') return 'solicitudes';
  return 'confirmados';
}

/** Etiqueta del rango de edad de un partido. */
export function edadLabel(match) {
  const min = match?.edad_min ?? null;
  const max = match?.edad_max ?? null;
  if (min == null && max == null) return 'Sin restricción';
  if (min != null && max != null) return `${min} a ${max} años`;
  if (min != null) return `${min} años o más`;
  return `Hasta ${max} años`;
}

/** Etiqueta del Trust Score mínimo. */
export function trustLabel(match) {
  const t = match?.min_trust_score ?? 0;
  return t > 0 ? `${t}+` : 'Sin mínimo';
}

/** Etiqueta de modalidad, tolerando partidos antiguos sin el campo. */
export function modalidadLabel(match) {
  const m = match?.modalidad;
  return MODALIDADES.find((x) => x.value === m)?.label || null;
}

/** Etiqueta de nivel. */
export function nivelLabel(nivel) {
  return NIVELES.find((n) => n.value === nivel)?.label || nivel || '';
}

/**
 * Tope de la cuota por jugador. Con siete cifras de campo, un cero de más se
 * publicaba tal cual ($9.999.999) y nadie lo notaba hasta que alguien se unía.
 */
export const CUOTA_MAX = 100000;

/** Qué está mal en la cuota por jugador, o `null`. Vacía es gratis. */
export function validarCuota(valor) {
  const cuota = valor === '' || valor == null ? 0 : Number(valor);
  if (!Number.isFinite(cuota) || cuota < 0) return 'La cuota no puede ser negativa. Escribe 0 si es gratis.';
  if (cuota > CUOTA_MAX) return `Revisa la cuota: el máximo por jugador es ${cuotaLabel(CUOTA_MAX)}.`;
  return null;
}

/** «Gratis» o «$5.000». */
export function cuotaLabel(precio) {
  const p = Number(precio || 0);
  return p === 0 ? 'Gratis' : `$${p.toLocaleString('es-CL')}`;
}

/**
 * Cuota de un partido ENTRE CLUBES (decisión de Vicente, 2026-11-26): es lo
 * que paga cada club por el partido, vayan los jugadores que vayan. En los
 * partidos normales la cuota sigue siendo por persona.
 *
 * El número es el mismo `matches.precio_cuota` (y `cuota_por_persona` en la
 * propuesta, que conserva su nombre por compatibilidad con las versiones ya
 * instaladas): ningún pago sale de él —se paga en la cancha— así que lo único
 * que cambia es cómo se lee.
 */
export function cuotaPorEquipoLabel(precio) {
  const p = Number(precio || 0);
  return p === 0 ? 'Sin cuota' : `$${p.toLocaleString('es-CL')} por equipo`;
}

/**
 * Etiqueta de estado del partido. `estado` sigue en «abierto» durante el
 * partido y hasta que alguien lo cierra, así que manda el reloj: un partido en
 * juego o ya jugado decía «Abierto».
 */
export function estadoLabel(match, ahora = new Date()) {
  const guardado = match?.estado;
  const estado = guardado === 'cancelado' || guardado === 'finalizado'
    ? guardado
    : hasFinished(match, ahora) ? 'finalizado'
    : hasStarted(match, ahora) ? 'en_curso'
    : guardado;
  switch (estado) {
    case 'cancelado':
      return { label: 'Cancelado', tone: 'danger' };
    case 'finalizado':
      return { label: 'Finalizado', tone: 'muted' };
    case 'en_curso':
      return { label: 'En curso', tone: 'gold' };
    case 'lleno':
      return { label: 'Completo', tone: 'muted' };
    default:
      if ((match?.cupos_disponibles ?? 0) <= 0) {
        return { label: 'Completo', tone: 'muted' };
      }
      return { label: 'Abierto', tone: 'green' };
  }
}

// ------------------------------------------------------- bloqueos y CTA

/**
 * Única fuente de verdad de por qué un jugador NO puede pedir cupo.
 *
 * Devuelve `null` si puede, o `{ code, title, detail, actions }`.
 * Nunca inventa un motivo: si falta el dato (por ejemplo la edad del perfil)
 * no bloquea, y deja que el backend responda.
 *
 * ctx:
 *   match, myId, myProfile, myAttendee, myWaitlist, conflict, online
 */
export function getBlockReason(ctx) {
  const { match, myId, myProfile, myAttendee, conflict, online, ahora } = ctx || {};
  if (!match) return null;
  const reloj = ahora || new Date();

  if (online === false) {
    return {
      code: 'offline',
      title: 'Sin conexión',
      detail:
        'Necesitas conexión para pedir un cupo. Estás viendo la última versión guardada de este partido.',
    };
  }

  if (match.estado === 'cancelado') {
    return {
      code: 'cancelado',
      title: 'Este partido fue cancelado',
      detail: match.motivo_cancelacion
        ? `${esPartidoDeClubes(match) ? 'Motivo' : 'Motivo del organizador'}: ${match.motivo_cancelacion}`
        : `${quienCancela(match)} lo canceló y ya no acepta jugadores.`,
    };
  }
  if (match.estado === 'finalizado' || hasFinished(match, reloj)) {
    return {
      code: 'finalizado',
      title: 'Este partido ya terminó',
      detail: 'Busca otro partido abierto cerca de ti.',
    };
  }
  if (match.estado === 'en_curso' || hasStarted(match, reloj)) {
    return {
      code: 'en_curso',
      title: 'Este partido ya comenzó',
      detail: 'No se aceptan jugadores una vez que empieza.',
    };
  }

  // La restricción no trae motivo: `profiles` sólo guarda `estado` y
  // `suspended_until`. Culpar al puntaje era inventarlo, y con TrueScore
  // (fase 1) `tg_auto_suspend` ni siquiera suspende por puntaje bajo.
  if (myProfile?.suspended) {
    return {
      code: 'restringido',
      title: 'Tu cuenta tiene una restricción activa',
      detail: myProfile.suspended_until
        ? `Podrás volver a unirte el ${new Date(
            myProfile.suspended_until
          ).toLocaleDateString('es-CL', { day: '2-digit', month: 'long' })}.`
        : 'Mientras esté activa no puedes unirte a partidos.',
      actions: ['verMotivo'],
    };
  }

  if (myId && match.id_organizador === myId) {
    return {
      code: 'organizador',
      title: 'Organizas este partido',
      detail: 'Desde la gestión puedes revisar solicitudes y el plantel.',
    };
  }

  if (myAttendee && myAttendee.estado !== 'pendiente' && myAttendee.estado !== 'cancelado') {
    return {
      code: 'ya_confirmado',
      title: 'Ya estás confirmado en este partido',
      detail: 'Revisa tu cupo para ver la cancha, la cuota y el chat.',
    };
  }

  if (myAttendee?.estado === 'pendiente') {
    return {
      code: 'solicitud_existente',
      title: 'Ya tienes una solicitud enviada',
      detail: 'El organizador la está revisando. Te avisamos cuando responda.',
      actions: ['verEstado'],
    };
  }

  const minTrust = match.min_trust_score ?? 0;
  const myTrust = myProfile?.trust_score;
  if (minTrust > 0 && typeof myTrust === 'number' && myTrust < minTrust) {
    return {
      code: 'trust_bajo',
      title: `No cumples el ${nombrePuntaje()} mínimo`,
      detail: `Este partido pide ${minTrust} o más y tu ${nombrePuntaje()} actual es ${myTrust}.`,
      trust: { actual: myTrust, requerido: minTrust },
      actions: ['verSinMinimo', 'publicar', 'buscarOtros'],
    };
  }

  const edad = myProfile?.edad ?? null;
  const eMin = match.edad_min ?? null;
  const eMax = match.edad_max ?? null;
  if (edad != null && ((eMin != null && edad < eMin) || (eMax != null && edad > eMax))) {
    return {
      code: 'edad',
      title: 'Tu edad está fuera del rango',
      detail: `El organizador pide jugadores de ${edadLabel(match).toLowerCase()} y tu perfil dice ${edad} años.`,
      actions: ['buscarOtros'],
    };
  }

  if (conflict?.conflict) {
    return {
      code: 'choque_horario',
      title: 'Ya tienes un partido a esta hora',
      detail: `Estás inscrito en «${conflict.titulo}». Puedes cambiarte, pero no estar en los dos.`,
      soft: true, // no bloquea el CTA: ofrece el swap
      conflict,
    };
  }

  return null;
}

/**
 * Por qué ya no se puede entrar a un partido compartido, o `null`.
 * Al empezar decía «ya terminó o se canceló», que no era cierto.
 */
export function motivoDeCierre(match, ahora = new Date()) {
  if (match?.estado === 'cancelado') return 'Este partido se canceló';
  if (match?.estado === 'finalizado' || hasFinished(match, ahora)) return 'Este partido ya terminó';
  if (match?.estado === 'en_curso' || hasStarted(match, ahora)) return 'Este partido ya empezó';
  return null;
}

/**
 * ¿Cumplo lo que pide el partido? `true`, `false` o `null` si no se sabe.
 *
 * La lista de requisitos los mostraba siempre con visto verde.
 */
export function cumpleRequisitos(match, perfil) {
  const min = Number(match?.min_trust_score) || 0;
  const ts = perfil?.trust_score;
  const { edad_min: eMin = null, edad_max: eMax = null } = match || {};
  const edad = perfil?.edad ?? null;
  return {
    trust: min <= 0 ? true : typeof ts === 'number' ? ts >= min : null,
    edad: eMin == null && eMax == null
      ? true
      : edad == null ? null : (eMin == null || edad >= eMin) && (eMax == null || edad <= eMax),
  };
}

/**
 * ¿Por qué NO se puede cambiar de partido? `null` si se puede.
 *
 * Es el espejo de los rechazos de `swap_match` y `cancel_match_and_join`: a
 * menos de 2 horas del partido anterior (`canSwap: false`), y cuando el
 * anterior es un encuentro entre clubes. Antes el botón se ofrecía igual, se
 * confirmaba, y recién ahí el servidor decía que no.
 */
export function motivoSinCambio(conflict) {
  if (!conflict?.conflict) return null;
  const otro = conflict.titulo ? `«${conflict.titulo}»` : 'tu otro partido';
  if (conflict.esDeClubes) {
    return `Juegas ${otro} a esa hora con tu club. Para entrar acá, primero date de baja en la nómina del club.`;
  }
  if (conflict.canSwap === false) {
    return `Ya juegas ${otro} a esa hora y faltan menos de 2 horas: no alcanzas a cambiarte.`;
  }
  return null;
}

/**
 * El CTA de quien llega con el link de un asiento reservado.
 *
 * El servidor sienta a los invitados sin mirar su puntaje ni su edad
 * (migración 182), así que esos dos bloqueos no aplican: la pantalla decía
 * «No puedes solicitar cupo» debajo de «Te guardaron un asiento».
 */
const BLOQUEOS_QUE_EL_ASIENTO_SALTA = ['trust_bajo', 'edad'];

export function elAsientoSaltaElBloqueo(block) {
  return BLOQUEOS_QUE_EL_ASIENTO_SALTA.includes(block?.code);
}

export function ctaDelAsiento(cta) {
  const sirve = ['unirme', 'solicitar', 'espera'].includes(cta?.kind)
    || (cta?.kind === 'bloqueado' && elAsientoSaltaElBloqueo(cta.block));
  if (!sirve) return cta;
  return {
    ...cta,
    kind: 'unirme',
    label: 'Tomar mi asiento',
    hint: 'Tu cupo queda confirmado al instante.',
    tone: 'primary',
    block: null,
    asiento: true,
  };
}

/**
 * Qué decir en «Mi solicitud», según la inscripción Y el partido.
 *
 * Mirar sólo la inscripción dejaba «El organizador revisará tu solicitud» en
 * un partido cancelado o ya jugado, y una línea de tiempo «En revisión»
 * cuando no había ninguna solicitud. `enCurso` dice si queda algo que seguir.
 */
export function estadoDeMiSolicitud(mine, match, ahora = new Date()) {
  const activa = !!mine && mine.estado !== 'cancelado';
  const pendiente = mine?.estado === 'pendiente';
  if (!activa) {
    return {
      tipo: 'ninguna',
      titulo: 'Sin solicitud activa',
      texto: 'Esta solicitud ya no existe. Puede que la hayas cancelado o que el organizador la respondiera.',
    };
  }
  if (match?.estado === 'cancelado') {
    return {
      tipo: 'cerrada',
      titulo: 'Partido cancelado',
      texto: 'El organizador canceló este partido, así que tu solicitud quedó sin efecto.',
    };
  }
  if (!pendiente) {
    return {
      tipo: 'aceptada',
      titulo: 'Solicitud aceptada',
      texto: 'El organizador te aceptó: tu cupo está confirmado y el chat quedó abierto.',
    };
  }
  if (match?.estado === 'finalizado' || hasFinished(match, ahora)) {
    return {
      tipo: 'cerrada',
      titulo: 'El partido ya terminó',
      texto: 'El organizador no alcanzó a responder tu solicitud.',
    };
  }
  if (match?.estado === 'en_curso' || hasStarted(match, ahora)) {
    return {
      tipo: 'cerrada',
      titulo: 'El partido ya empezó',
      texto: 'Tu solicitud no fue respondida a tiempo.',
    };
  }
  return {
    tipo: 'pendiente',
    titulo: 'Solicitud pendiente',
    texto: 'El organizador revisará tu solicitud. Te avisamos en cuanto responda.',
  };
}

/**
 * Quién puede leer y escribir en el chat de un partido.
 *
 * EL FALLO: la pantalla solo miraba si existía una fila en `attendees`, así
 * que un solicitante PENDIENTE —cuyo cupo no está confirmado— encontraba el
 * compositor habilitado, y en un partido cancelado, que el flujo promete en
 * solo lectura, también. La RLS protege el servidor; esto evita ofrecer lo
 * que la base va a rechazar y explica por qué.
 *
 * `inscripcion` es la fila de `attendees` de esta persona (o `null`).
 * Devuelve `{ canRead, canWrite, reason, title, message }`.
 */
export function accesoAlChatDelPartido(inscripcion, partido) {
  if (!inscripcion || inscripcion.estado === 'cancelado') {
    return {
      canRead: false,
      canWrite: false,
      reason: 'not_attendee',
      title: 'No estás inscrito en este partido',
      message: 'El chat es solo para el organizador y los jugadores inscritos.',
    };
  }
  if (inscripcion.estado === 'pendiente') {
    return {
      canRead: false,
      canWrite: false,
      reason: 'solicitud_pendiente',
      title: 'Tu solicitud todavía está pendiente',
      message: 'El chat del partido se abre cuando el organizador confirme tu cupo.',
    };
  }
  if (partido?.estado === 'cancelado') {
    return {
      canRead: true,
      canWrite: false,
      reason: 'partido_cancelado',
      title: 'El partido se canceló',
      message: 'La conversación queda en solo lectura.',
    };
  }
  return { canRead: true, canWrite: true, reason: null, title: null, message: null };
}

/**
 * ¿Esta inscripción es de alguien que está DENTRO del chat del partido?
 * Lo usa Detalles del chat para listar participantes (C13): antes contaba a
 * todos los que no estaban `cancelado`, `pendiente` incluido, y los llamaba
 * «inscritos» aunque el chat no los deje entrar. Es la misma regla que abre
 * el chat (`accesoAlChatDelPartido`), no una copia.
 */
export function participaEnElChatDelPartido(estado) {
  return accesoAlChatDelPartido({ estado }, null).canRead;
}

/**
 * Qué mostrar en «Mi cupo» (`MatchSpotScreen`), derivado del estado real.
 *
 * EL FALLO: la pantalla se abría por URL y saludaba con «Cupo confirmado»,
 * «Estás en la lista» y «Salir del partido» a cualquiera, tuviera cupo o no;
 * y en un partido cancelado mostraba el aviso de cancelación y el «Cupo
 * confirmado» al mismo tiempo. Acá el estado del partido manda sobre el del
 * jugador, y no tener cupo es un estado con nombre propio.
 *
 * Devuelve `{ code, titulo, texto, puedeSalir, puedeConfirmarGps, puedeChat }`
 * con `code`: 'sin_cupo' | 'pendiente' | 'cancelado' | 'finalizado' | 'confirmado'.
 */
export function estadoDeMiCupo({ match, mine, ahora = new Date() } = {}) {
  if (!match) return null;

  const cancelado = match.estado === 'cancelado';
  const terminado = match.estado === 'finalizado' || hasFinished(match, ahora);

  if (!mine || mine.estado === 'cancelado') {
    return {
      code: 'sin_cupo',
      titulo: 'No tienes cupo en este partido',
      texto: cancelado
        ? `Además, ${quienCancela(match).toLowerCase()} lo canceló.`
        : 'Puede que hayas salido o que nunca te inscribieras. Entra al partido para pedir tu cupo.',
      puedeSalir: false,
      puedeConfirmarGps: false,
      puedeChat: false,
    };
  }

  if (mine.estado === 'pendiente') {
    return {
      code: 'pendiente',
      // Cancelado o jugado, ya no hay respuesta que esperar.
      titulo: cancelado || terminado ? 'Tu solicitud quedó sin respuesta' : 'Tu solicitud está pendiente',
      texto: cancelado
        ? `${quienCancela(match)} canceló el partido antes de responderla. No tenías cupo reservado.`
        : terminado
        ? 'El partido ya terminó. No tenías cupo reservado.'
        : 'El organizador todavía no responde. Tu cupo no está reservado.',
      puedeSalir: false,
      puedeConfirmarGps: false,
      puedeChat: false,
    };
  }

  if (cancelado) {
    return {
      code: 'cancelado',
      titulo: 'El partido se canceló',
      texto: match.motivo_cancelacion
        ? `${esPartidoDeClubes(match) ? 'Motivo' : 'Motivo del organizador'}: ${match.motivo_cancelacion}`
        : 'Ya no se juega. El chat quedó en solo lectura.',
      puedeSalir: false,
      puedeConfirmarGps: false,
      puedeChat: true,
    };
  }

  if (mine.estado === 'no_asistio') {
    return {
      code: 'ausente',
      titulo: 'Quedaste como ausente',
      texto: 'El organizador registró que no llegaste a este partido.',
      puedeSalir: false,
      puedeConfirmarGps: false,
      puedeChat: true,
    };
  }

  if (terminado) {
    return {
      code: 'finalizado',
      titulo: 'Partido jugado',
      texto: 'Este partido ya terminó. El organizador registrará la asistencia.',
      puedeSalir: false,
      // La ventana sigue abierta media hora después del término: quien llegó y
      // jugó todavía alcanza a confirmar.
      puedeConfirmarGps: mine.estado === 'inscrito' && enVentanaGps(match, ahora),
      puedeChat: true,
    };
  }

  // Desde el inicio ya no se ofrece salirse (auditoría 67): el cupo que se
  // liberara no lo puede tomar nadie y quién llegó lo resuelve la asistencia.
  const empezado = match.estado === 'en_curso' || hasStarted(match, ahora);
  // Quien organiza no se sale: cancela. Y de un partido entre clubes se sale
  // por la nómina. El servidor rechaza las dos, así que no se ofrecen.
  const organiza = !!mine.is_organizer || (!!mine.user_id && mine.user_id === match.id_organizador);

  return {
    code: 'confirmado',
    titulo: organiza ? 'Organizas este partido' : 'Cupo confirmado',
    texto: empezado
      ? organiza
        ? 'El partido ya empezó. Al terminar, registra quién asistió.'
        : 'El partido ya empezó. La asistencia la registra el organizador.'
      : match.recordatorio_1h !== false
        ? 'Estás en la lista. Te recordamos el partido una hora antes.'
        : 'Estás en la lista. Anota la hora: este partido no envía recordatorio.',
    puedeSalir: !empezado && !organiza && !match.challenge_proposal_id,
    puedeConfirmarGps: mine.estado === 'inscrito' && enVentanaGps(match, ahora),
    puedeChat: true,
  };
}

/**
 * El camino al reclamo para quien quedó como atrasado o ausente. El botón de
 * reclamar vive en el historial y ni el aviso ni el partido lo decían. Sólo se
 * ofrece reclamar si hay compañeros que puedan confirmarlo, como en el servidor.
 */
export function accesoAlReclamo(miAsistencia, attendees = [], ajustes = {}) {
  if (!ajustes?.fase1 || !['tarde', 'no_fue'].includes(miAsistencia?.asistencia)) return null;
  const testigos = (attendees || []).filter(
    (a) => a.user_id !== miAsistencia.user_id && !a.is_organizer && ['asistio', 'tarde'].includes(a.asistencia)
  ).length;
  const reclamable = !!ajustes.fase2 && testigos >= (Number(ajustes.reclamo_confirmaciones) || 2);
  return {
    titulo: 'Ver el efecto en mi TrueScore',
    detalle: reclamable
      ? `Si la marca está mal, reclámala ahí dentro de ${Number(ajustes.reclamo_plazo_horas) || 48} h`
      : 'El movimiento queda en tu historial',
  };
}

/** Qué le dice un partido terminado a quien estaba dentro. */
export function textoDeMiPartidoTerminado(miAsistencia, { abierta = false, pide = true } = {}) {
  switch (miAsistencia?.estado) {
    case 'no_asistio': return 'El organizador registró que no llegaste.';
    case 'confirmado_gps': return 'Tu asistencia quedó confirmada.';
    default:
      if (!pide) return 'Este partido no pedía confirmar la asistencia.';
      return abierta
        ? 'El organizador todavía puede registrar la asistencia.'
        : 'El organizador no registró tu asistencia.';
  }
}

/**
 * Quién canceló, para el título. Entre clubes cancela uno de los dos, no «el
 * organizador»: esa persona es sólo quien aprobó la propuesta, y a veces del
 * club que no canceló nada.
 */
export function quienCancela(match) {
  return esPartidoDeClubes(match) ? 'Uno de los clubes' : 'El organizador';
}

/** Título del aviso de cancelación. A quien lo canceló se le habla de tú. */
export function tituloDeCancelado(match, { organizo = false } = {}) {
  return organizo ? 'Cancelaste este partido' : `${quienCancela(match)} canceló este partido`;
}

/**
 * Lo mismo en un partido entre clubes. Ahí no hay organizador que registre la
 * asistencia: va junto con el resultado, que propone un club y confirma el
 * otro. Decía «Busca otro partido abierto cerca de ti» a quien venía de jugar.
 */
export function textoDePartidoDeClubTerminado(miAsistencia) {
  switch (miAsistencia?.estado) {
    case 'no_asistio': return 'Al registrar el resultado marcaron que no llegaste.';
    case 'confirmado_gps': return 'Tu asistencia quedó confirmada.';
    default: return 'Los administradores de los dos clubes registran el resultado y la asistencia.';
  }
}

/**
 * Estado del CTA sticky del detalle, derivado del estado real.
 *
 * Devuelve `{ kind, label, hint, tone }` donde `kind` es:
 *   'gestionar' | 'unirme' | 'solicitar' | 'espera' | 'en_espera'
 *   | 'tomar_cupo' | 'pendiente' | 'confirmado' | 'jugado' | 'bloqueado'
 *
 * `ctx.ahora` permite fijar el reloj: la pantalla lo va moviendo para que el
 * turno de la lista de espera se apague solo, sin recargar.
 */
export function getCtaState(ctx) {
  const { match, myId, myAttendee, myWaitlist, online, ahora } = ctx || {};
  if (!match) return { kind: 'bloqueado', label: 'Partido no disponible', tone: 'muted' };

  const isOrganizer = myId && match.id_organizador === myId;
  if (isOrganizer) {
    return {
      kind: 'gestionar',
      label: 'Gestionar partido',
      tone: 'primary',
      disabled: online === false,
    };
  }

  const block = getBlockReason(ctx);

  // Quien estuvo en el partido no busca «otro abierto cerca»: quiere volver al
  // chat y ver cómo quedó su asistencia.
  if (block?.code === 'finalizado' && myAttendee
      && !['pendiente', 'cancelado'].includes(myAttendee.estado)) {
    const ausente = myAttendee.estado === 'no_asistio';
    return {
      kind: 'jugado',
      label: ausente ? 'Quedaste como ausente' : 'Partido jugado',
      tone: 'muted',
      block,
    };
  }

  // Un partido caído o terminado manda sobre cualquier otra cosa: se mostraba
  // «Cupo confirmado» junto al aviso de cancelación, y el jugador se quedaba
  // sin saber cuál de las dos era la verdad.
  if (block && (block.code === 'cancelado' || block.code === 'finalizado')) {
    return {
      kind: 'bloqueado',
      label: block.title,
      hint: block.detail,
      tone: 'muted',
      block,
    };
  }

  if (myAttendee?.estado === 'pendiente') {
    return {
      kind: 'pendiente',
      label: 'Solicitud pendiente',
      hint: 'El organizador todavía no responde. Tu cupo no está reservado.',
      tone: 'gold',
    };
  }
  if (myAttendee && myAttendee.estado !== 'cancelado') {
    return {
      kind: 'confirmado',
      label: 'Cupo confirmado',
      hint: leaveRuleText(match.hora),
      tone: 'green',
    };
  }
  if (myWaitlist) {
    const turno = turnoDeLaLista(myWaitlist, ahora || new Date());
    if (turno) {
      const manual = match.aprobacion === 'manual';
      return {
        kind: 'tomar_cupo',
        label: manual ? 'Pedir el cupo que se liberó' : 'Tomar mi cupo',
        hint: manual
          ? `El cupo es tuyo por ${turno.minutos} ${turno.minutos === 1 ? 'minuto' : 'minutos'} más, pero este partido lo revisa el organizador: manda tu solicitud ahora.`
          : `Se liberó un cupo y es tuyo por ${turno.minutos} ${turno.minutos === 1 ? 'minuto' : 'minutos'} más. Nadie puede tomarlo hasta entonces.`,
        tone: 'primary',
        turno,
        // Qué acción dispara la pantalla: en un partido de aprobación manual
        // `join_match` rechaza a propósito (migración 103).
        via: manual ? 'solicitar' : 'unirme',
        disabled: online === false,
      };
    }
    return {
      kind: 'en_espera',
      label: `En lista de espera · N° ${myWaitlist.posicion}`,
      hint: `Si se libera un cupo te avisamos y tienes ${WAITLIST_CONFIRM_MINUTES} min para confirmar. Salir de la lista no afecta tu ${nombrePuntaje()}.`,
      tone: 'gold',
    };
  }

  if (block && !block.soft) {
    return {
      kind: 'bloqueado',
      label:
        block.code === 'finalizado' || block.code === 'cancelado' || block.code === 'en_curso'
          ? block.title
          : 'No puedes solicitar cupo',
      hint: block.detail,
      tone: 'muted',
      block,
    };
  }

  // Un cupo recién liberado se guarda unos minutos para quien venía en la
  // lista: el servidor rechaza a cualquier otro. Una solicitud (aprobación
  // manual) no ocupa cupo, así que esa sí se puede mandar.
  const libres = match.cupos_disponibles ?? 0;
  if (libres > 0 && match.aprobacion !== 'manual' && cuposGuardados(ctx?.waitlist, myId, ahora) >= libres) {
    return {
      kind: 'espera',
      guardado: true,
      label: 'Entrar a la lista de espera',
      hint: 'El cupo que se liberó está guardado unos minutos para quien venía esperando.',
      tone: 'outline',
      block,
      disabled: online === false,
    };
  }

  const full = libres <= 0;
  if (full) {
    return {
      kind: 'espera',
      label: 'Entrar a la lista de espera',
      hint: `Los ${match.cupos_totales} cupos están tomados. Salir de la lista no afecta tu ${nombrePuntaje()}.`,
      tone: 'outline',
      block,
      disabled: online === false,
    };
  }

  if (match.aprobacion === 'manual') {
    return {
      kind: 'solicitar',
      label: 'Solicitar cupo',
      hint: 'El organizador revisa cada solicitud antes de confirmar tu cupo.',
      tone: 'primary',
      block,
      disabled: online === false,
    };
  }

  return {
    kind: 'unirme',
    label: 'Unirme al partido',
    hint: `Tu cupo queda confirmado al instante · ${cuotaLabel(match.precio_cuota)} en cancha`,
    tone: 'primary',
    block,
    disabled: online === false,
  };
}

/** ¿Esa hora ('19:00') de ese día ya pasó? Sin día o sin hora, no. */
export function horaYaPaso(fecha, hora, ahora = Date.now()) {
  const dt = fecha && hora ? combineDateTime(fecha, hora) : null;
  return !!dt && dt.getTime() <= ahora;
}

/**
 * Validación campo por campo del borrador de publicación.
 * Devuelve un objeto `{ campo: mensaje }` — vacío si todo está bien.
 *
 * `step` limita la validación a los campos de ese paso (1, 2, 3) o `null`
 * para validar el borrador completo antes de publicar.
 */
export function validateDraft(draft, step = null) {
  const e = {};
  const inStep = (s) => step == null || step === s;

  if (inStep(1)) {
    const cupos = Number(draft.cupos);
    if (!Number.isFinite(cupos) || cupos < CUPOS.min) {
      e.cupos = `Necesitas al menos ${CUPOS.min} cupo para publicar`;
    } else if (cupos > CUPOS.max) {
      e.cupos = `El máximo es ${CUPOS.max} cupos`;
    }

    const errorCuota = validarCuota(draft.cuota);
    if (errorCuota) e.cuota = errorCuota;

    if (!NIVELES.some((n) => n.value === draft.nivel)) {
      e.nivel = 'Elige el nivel del partido';
    }
    // Migración 232: se pide al publicar para poder filtrar por ella.
    if (!esCategoriaValida(draft.categoria)) {
      e.categoria = 'Elige si es masculino, mixto o femenino';
    }
    if (!DURACIONES.includes(Number(draft.duracion))) {
      e.duracion = 'Elige una duración';
    }
    // Cualquier entero de 0 a 100 (lo que acepta `matches_min_trust_score_check`):
    // las opciones salen de la tabla de niveles del servidor y pueden cambiar.
    const minTrust = Number(draft.minTrust);
    if (draft.minTrust === '' || !Number.isInteger(minTrust) || minTrust < 0 || minTrust > 100) {
      e.minTrust = `Elige un ${nombrePuntaje()} mínimo válido`;
    }

    // Sólo si el rango es «Personalizado»: con una opción fija, lo que quedó
    // escrito en los campos ocultos no se publica, y bloqueaba con un error
    // que no se podía corregir.
    if (draft.edadPreset === -1 || draft.edadPreset == null) {
      const errorEdad = validarRangoEdad(draft.edadMin, draft.edadMax);
      if (errorEdad) e.edad = errorEdad;
    }

    if ((draft.descripcion || '').length > DESC_MAX) {
      e.descripcion = `La descripción no puede pasar de ${DESC_MAX} caracteres`;
    }
  }

  if (inStep(2)) {
    if (!MODALIDADES.some((m) => m.value === draft.modalidad)) {
      e.modalidad = 'Elige la modalidad';
    }
    if (!(draft.cancha || '').trim()) e.cancha = 'Falta el nombre de la cancha';
    if (!(draft.region || '').trim()) e.region = 'Elige una región';
    if (!(draft.comuna || '').trim()) e.comuna = 'Elige una comuna';

    const dt = draft.fecha && draft.hora ? combineDateTime(draft.fecha, draft.hora) : null;
    if (!draft.fecha) e.fecha = 'Elige la fecha del partido';
    else if (!dt) e.fecha = 'La fecha no es válida';
    else {
      const today = new Date();
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const day = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
      if (day < start) e.fecha = 'La fecha ya pasó. Elige hoy o un día futuro.';
    }
    if (!draft.hora) e.hora = 'Elige la hora del partido';
    else if (dt && dt.getTime() <= Date.now()) {
      e.hora = 'La hora ya pasó. Elige una hora futura.';
    }
  }

  if (inStep(3)) {
    if (draft.aprobacion !== 'inmediata' && draft.aprobacion !== 'manual') {
      e.aprobacion = 'Elige cómo entran los jugadores';
    }
  }

  return e;
}

/** Orden en que se hace scroll al primer error. */
export const FIELD_ORDER = [
  'titulo',
  'modalidad',
  'categoria',
  'cancha',
  'ubicacion',
  'region',
  'comuna',
  'fecha',
  'hora',
  'cupos',
  'cuota',
  'nivel',
  'duracion',
  'minTrust',
  'edad',
  'descripcion',
  'aprobacion',
  'asientos',
];

/**
 * Decide si abrir `PublishMatchScreen` debe partir de un borrador limpio en
 * el paso 1. Es «nueva» toda entrada salvo que traiga un `draftStep` válido
 * (1-3) de un borrador guardado explícito; la ruta antigua con `matchId`
 * redirige a edición y no pasa por el wizard, así que tampoco cuenta.
 */
export function isFreshPublishEntry(routeParams) {
  const p = routeParams || {};
  if (p.matchId) return false;
  const step = p.draftStep;
  const isSavedStep = Number.isInteger(step) && step >= 1 && step <= 3;
  return !isSavedStep;
}

/** Combina `Date` (día) + 'HH:MM' en un `Date` completo. */
export function combineDateTime(fecha, hora) {
  try {
    const d = fecha instanceof Date ? new Date(fecha) : new Date(fecha);
    if (Number.isNaN(d.getTime())) return null;
    const [hh, mi] = String(hora).split(':').map((n) => parseInt(n, 10));
    if (!Number.isFinite(hh) || !Number.isFinite(mi)) return null;
    if (hh > 23 || mi > 59) return null;
    d.setHours(hh, mi, 0, 0);
    return d;
  } catch {
    return null;
  }
}

/**
 * Cuántos hay antes en la lista de espera. No promete un puesto: con
 * TrueScore (fase 2) los «Muy confiable» pasan primero.
 */
export function textoDeEspera(cuantos, hayPrioridad) {
  const van = cuantos === 0
    ? 'Todavía no hay nadie en la lista.'
    : cuantos === 1 ? 'Hay 1 persona en la lista.' : `Hay ${cuantos} personas en la lista.`;
  return hayPrioridad ? `${van} Los jugadores «Muy confiable» tienen prioridad.` : van;
}

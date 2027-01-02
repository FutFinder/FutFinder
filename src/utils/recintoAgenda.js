/**
 * Lógica pura del lado del RECINTO (migraciones 60, 61 y 62).
 *
 * Sin React y sin Supabase. Acá viven las reglas que las RPC del recinto
 * dejaron deliberadamente al cliente, y las que ninguna pantalla debe volver a
 * derivar por su cuenta.
 *
 * TRES REGLAS QUE SE EQUIVOCAN SOLAS SI NO ESTÁN CENTRALIZADAS:
 *
 * 1. UNA RESERVA SIN CONFIRMAR NO OCUPA EL HORARIO. Es la regla central del
 *    vertical (migración 55): mientras está `armando`/`procesando`, el bloque
 *    sigue disponible para otros grupos y el primero que confirma se lo lleva.
 *    `admin_calendario_cancha` devuelve por eso `estado: 'libre'` con
 *    `grupos_en_curso > 0`, y no un estado "reservado a medias". El diseño lo
 *    contó al revés dos veces («la hora queda tomada»), así que la traducción
 *    a texto vive acá y no en cada pantalla.
 *
 * 2. SI YA SE JUGÓ SE CALCULA EN HORA LOCAL. La migración 61 no lo resuelve en
 *    Postgres a propósito: `now()` en la base es UTC y Chile está en un huso
 *    negativo, así que comparar allá corre el corte un día. Se compara acá con
 *    la hora local del dispositivo.
 *
 * 3. LA COMISIÓN NO SE RECALCULA NUNCA. Va congelada por reserva (migración
 *    62). Este archivo la lee, jamás la deriva de un porcentaje: el día que la
 *    tasa cambie, las reservas viejas tienen que seguir mostrando lo que de
 *    verdad se cobró.
 */

export const ESTADOS_EN_CURSO = ['armando', 'procesando'];

/**
 * El servidor pide el código de dos pasos: reintentar no sirve, hay que
 * ofrecer la verificación (`PuertaDosPasos`).
 */
const conDosPasos = (error, message) => (
  error.details === 'MFA_REQUERIDA' ? { message, pideDosPasos: true } : { message }
);

/**
 * Normaliza la respuesta de una RPC del recinto a `{ data, error }`.
 *
 * OJO, la diferencia con `comoResultadoResultado`: las RPC `admin_*` levantan
 * `raise exception` en vez de devolver `{ ok: false, reason }` — decisión de la
 * migración 60, porque un fallo de permisos ahí significa que la interfaz
 * ofreció un botón que no correspondía. Así que el mensaje del servidor llega
 * por `error.message` y hay que pasarlo tal cual: ya viene redactado en
 * español y pensado para mostrarse.
 */
export function comoResultadoRecinto(data, error, etiqueta = 'recinto') {
  if (error) {
    console.error(`[FutFinder] ${etiqueta}:`, error);
    return { data: null, error: conDosPasos(error, error.message || 'No se pudo completar la acción.') };
  }
  const row = Array.isArray(data) ? data[0] : data;
  // `get_disponibilidad_cancha` y `admin_calendario_cancha` sí usan el patrón
  // `{ ok: false, reason }` para los rechazos que no son de permisos.
  if (row && row.ok === false) {
    return { data: null, error: { message: row.reason || 'No se pudo completar la acción.' } };
  }
  return { data: row || null, error: null };
}

/**
 * Igual que la anterior pero para las RPC que devuelven una TABLA y no un
 * objeto — `admin_mis_complejos` es la única por ahora. Va aparte porque
 * `comoResultadoRecinto` toma `data[0]`, y aplicarla a una lista devolvería
 * silenciosamente solo el primer recinto: el error se vería como "solo
 * administro uno" en vez de como una falla.
 */
export function comoListaRecinto(data, error, etiqueta = 'recinto') {
  if (error) {
    console.error(`[FutFinder] ${etiqueta}:`, error);
    return { data: null, error: conDosPasos(error, error.message || 'No se pudo cargar la información.') };
  }
  return { data: Array.isArray(data) ? data : [], error: null };
}

/**
 * Convierte `fecha` ('YYYY-MM-DD') y una hora ('HH:MM') en un `Date` LOCAL.
 *
 * Se usa el constructor por componentes y no `new Date(cadena)` porque
 * `new Date('2027-03-01')` se interpreta como medianoche UTC —que en Chile es
 * el día anterior a las 21:00— y ese es exactamente el error que `reservasRules`
 * ya había tenido que esquivar con las fechas del selector.
 */
export function fechaHoraLocal(fecha, hora) {
  if (!fecha || !hora) return null;
  const [y, m, d] = String(fecha).split('-').map(Number);
  const [hh, mm] = String(hora).split(':').map(Number);
  if ([y, m, d, hh, mm].some((n) => !Number.isFinite(n))) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

/**
 * Momento en que TERMINA una reserva, en hora local.
 *
 * Si `hora_fin` no es posterior a `hora_inicio`, el bloque cruza la medianoche
 * y el término es del día siguiente. Pasa de verdad: un recinto abierto hasta
 * las 24:00 tiene un bloque cuyo fin Postgres devuelve como '00:00' (en
 * Postgres `time '23:00' + interval '1 hour'` da '00:00', no '24:00'). Sin este
 * ajuste, ese partido se consideraría terminado 23 horas antes de empezar.
 */
export function terminoLocal(reserva) {
  if (!reserva) return null;
  const inicio = fechaHoraLocal(reserva.fecha, reserva.hora_inicio);
  const fin = fechaHoraLocal(reserva.fecha, reserva.hora_fin);
  if (!fin) return null;
  if (inicio && fin <= inicio) {
    const siguiente = new Date(fin);
    siguiente.setDate(siguiente.getDate() + 1);
    return siguiente;
  }
  return fin;
}

/** ¿El partido de esta reserva ya terminó? Comparación en hora local. */
export function yaSeJugo(reserva, ahora = new Date()) {
  const fin = terminoLocal(reserva);
  if (!fin) return false;
  return ahora > fin;
}

/**
 * Estado operativo de una reserva para la agenda del recinto.
 *
 * `'jugada'` no es un estado de la base: es `confirmada` + partido terminado, y
 * se deriva acá con la hora local (ver la regla 2 del encabezado).
 */
export function estadoOperativo(reserva, ahora = new Date()) {
  if (!reserva) return null;
  if (reserva.estado === 'cancelada') return 'cancelada';
  if (reserva.estado === 'confirmada') return yaSeJugo(reserva, ahora) ? 'jugada' : 'confirmada';
  if (ESTADOS_EN_CURSO.includes(reserva.estado)) return 'en_curso';
  return reserva.estado;
}

/**
 * ¿Cuánto falta para que una reserva dividida quede pagada?
 *
 * Devuelve `null` cuando no aplica (pago único). El total son los cupos de la
 * reserva (`n_jugadores`, o 2 capitanes), no los invitados: entre ésos están
 * el organizador que todavía no paga y quienes rechazaron.
 *
 * `pagadas` es `null` cuando no se sabe: antes de la migración 248 el servidor
 * no manda cuántos pagaron (`participantes_aceptados` cuenta al organizador
 * aunque no haya puesto un peso). Una confirmada sí se sabe: pagaron todos.
 *
 * El texto que acompaña esto en la interfaz NO debe decir que la hora está
 * tomada: sigue disponible hasta que paguen todos (regla 1 del encabezado).
 */
export function avancePago(reserva) {
  if (!reserva || reserva.modalidad === 'completa') return null;
  const total = Number(reserva.partes_total)
    || (reserva.modalidad === 'capitanes' ? 2 : Number(reserva.n_jugadores))
    || 0;
  if (total === 0) return null;
  const pagadas = reserva.partes_pagadas != null
    ? Number(reserva.partes_pagadas)
    : (reserva.estado === 'confirmada' ? total : null);
  return {
    pagadas,
    total,
    faltan: pagadas === null ? null : Math.max(0, total - pagadas),
    completo: pagadas !== null && pagadas >= total,
  };
}

/** Cómo se paga una reserva, para el detalle que mira el recinto. */
export function textoPagoDeReserva(reserva) {
  const pago = avancePago(reserva);
  if (!pago) {
    return reserva?.medio_pago === 'tarjeta' ? 'Pago único con tarjeta.' : 'Pago único con saldo FutFinder.';
  }
  const entre = reserva.modalidad === 'capitanes'
    ? 'Pago dividido entre los dos capitanes'
    : `Pago dividido entre ${pago.total}`;
  if (pago.pagadas === null) return `${entre}: todavía lo están juntando.`;
  if (reserva.modalidad === 'capitanes') return `${entre}: ${pago.pagadas} de ${pago.total} pagaron su parte.`;
  return `${entre}: ${pago.pagadas} ya pagaron su parte con su saldo FutFinder.`;
}

/**
 * Qué decirle al recinto sobre el dinero antes de cancelar. Sólo una
 * confirmada se sabe pagada completa; en las demás puede haber pagado una
 * parte del grupo, o nadie.
 */
export function textoDevolucionAlCancelar(reserva) {
  if (reserva?.estado !== 'confirmada') return 'Lo que se haya pagado vuelve a cada uno';
  return reserva.modalidad && reserva.modalidad !== 'completa'
    ? 'Se le devuelve a cada uno todo lo que pagó'
    : 'Se le devuelve todo lo que pagó';
}

/**
 * Las reservas confirmadas del día que ningún bloque del calendario muestra:
 * el horario se acortó o se borró después de reservadas.
 */
export function reservasFueraDeHorario(slots, agenda, canchaId) {
  const enBloques = new Set((slots || []).map((s) => s?.reserva?.id).filter(Boolean));
  return (agenda?.reservas || []).filter(
    (r) => r.cancha_id === canchaId && r.estado === 'confirmada' && !enBloques.has(r.id),
  );
}

/**
 * Lee el desglose de la comisión de una reserva. NUNCA lo calcula.
 *
 * `admin_agenda_complejo` y `admin_reserva_detalle` ya devuelven los tres
 * números congelados. Una reserva cancelada no paga comisión, así que su neto
 * es el bruto completo: el recinto no se queda con esa plata (se le devolvió al
 * jugador), pero tampoco se le cobró nada, y mostrar un descuento ahí sería
 * mentira.
 */
export function desgloseComision(reserva) {
  if (!reserva) return null;
  const bruto = Number(reserva.comision_base ?? reserva.precio_total) || 0;
  const cancelada = reserva.estado === 'cancelada';
  const comision = cancelada ? 0 : Number(reserva.comision) || 0;
  // 279: el costo de la pasarela, también congelado en la reserva.
  const descuento = cancelada ? 0 : Number(reserva.descuento_pasarela) || 0;
  return { bruto, comision, descuento, neto: bruto - comision - descuento, cobrada: !cancelada && comision > 0 };
}

/**
 * Intercala reservas y bloqueos en una sola lista cronológica.
 *
 * La RPC los devuelve en dos arreglos a propósito —son cosas distintas: una la
 * pidió un jugador, la otra la marcó el recinto— y la agenda los muestra
 * juntos. El `tipo` queda en cada elemento para que la pantalla sepa qué
 * pintar.
 */
export function intercalarAgenda(reservas = [], bloqueos = []) {
  const items = [
    ...(reservas || []).map((r) => ({ tipo: 'reserva', hora: r.hora_inicio, dato: r })),
    ...(bloqueos || []).map((b) => ({ tipo: 'bloqueo', hora: b.hora_inicio, dato: b })),
  ];
  return items.sort((a, b) => {
    if (a.hora === b.hora) return a.tipo === 'reserva' ? -1 : 1;
    return String(a.hora).localeCompare(String(b.hora));
  });
}

/**
 * Traduce un bloque del calendario del recinto.
 *
 * LA REGLA QUE NO SE PUEDE PERDER: un bloque con `grupos_en_curso > 0` sigue
 * siendo LIBRE. Hay gente juntando la plata, pero cualquiera puede tomar esa
 * hora hasta que alguien confirme. Por eso `disponible` es `true` ahí, y el
 * aviso que corresponde es "hay un grupo armando, sigue disponible" y nunca
 * "reservada" ni "tomada".
 */
export function estadoDeBloque(slot) {
  if (!slot) return null;
  const grupos = Number(slot.grupos_en_curso) || 0;
  const estado = slot.estado;
  return {
    estado,
    disponible: estado === 'libre',
    gruposEnCurso: grupos,
    hayGrupoArmando: estado === 'libre' && grupos > 0,
    bloqueo: slot.bloqueo || null,
    reserva: slot.reserva || null,
  };
}

/** Contadores del panel, tal como los devuelve el `resumen` de la agenda. */
export function resumenDelPanel(resumen) {
  if (!resumen) return null;
  return {
    reservasConfirmadas: Number(resumen.reservas_confirmadas) || 0,
    reservasEnCurso: Number(resumen.reservas_en_curso) || 0,
    reservasCanceladas: Number(resumen.reservas_canceladas) || 0,
    bloqueos: Number(resumen.bloqueos) || 0,
    canchasActivas: Number(resumen.canchas_activas) || 0,
    canchasTotal: Number(resumen.canchas_total) || 0,
    bruto: Number(resumen.monto_confirmado) || 0,
    comision: Number(resumen.comision_confirmada) || 0,
    descuento: Number(resumen.descuento_confirmado) || 0,
    neto: Number(resumen.neto_confirmado) || 0,
  };
}

/* ── Tarifas por franja horaria (migración 64) ──────────────────────────── */

/** '11:00' → 660. Devuelve null si la hora no es válida. */
export function horaAMinutos(hora) {
  if (!hora) return null;
  const [hh, mm] = String(hora).split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

/** 660 → '11:00'. */
export function minutosAHora(min) {
  if (!Number.isFinite(min)) return null;
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Qué bloques concretos caen dentro de una tarifa.
 *
 * Es la vista previa que la pantalla de tarifas necesita para que el borde
 * semiabierto no sea una sorpresa: una tarifa de 11:00 a 16:00 con bloques de
 * 60 min cubre los que EMPIEZAN a las 11, 12, 13, 14 y 15 — el de las 16:00 ya
 * pertenece a la franja siguiente, aunque la tarifa "llegue" hasta las 16:00.
 *
 * POR QUÉ SE DERIVA ACÁ Y NO EN EL SERVIDOR, y cuál es el límite: el servidor
 * devuelve la tarifa como rango y precio, no como lista de bloques. Esta
 * función replica su regla para PREVISUALIZAR, nunca para cobrar. El precio que
 * se cobra sale siempre de la base (`precio_de_bloque`, y ya congelado en la
 * reserva). Si esto alguna vez divergiera del servidor, el daño es una
 * previsualización equivocada y no un cobro equivocado — que es exactamente la
 * razón por la que el cargo de servicio del jugador no podía vivir en el
 * cliente.
 *
 * Devuelve `{ dentro, elDelBorde }`: los bloques de la tarifa, y el primero que
 * queda afuera justo en el límite (el que la interfaz muestra en punteado para
 * explicar la regla). `elDelBorde` es null si la tarifa termina donde cierra la
 * cancha.
 */
export function bloquesDeTarifa({ horaDesde, horaHasta, horaApertura, horaCierre, duracionSlotMin } = {}) {
  const desde = horaAMinutos(horaDesde);
  const hasta = horaAMinutos(horaHasta);
  const abre = horaAMinutos(horaApertura);
  const cierra = horaAMinutos(horaCierre);
  const paso = Number(duracionSlotMin);

  if ([desde, hasta, abre, cierra].some((v) => v === null) || !Number.isFinite(paso) || paso <= 0) {
    return { dentro: [], elDelBorde: null };
  }

  const dentro = [];
  let elDelBorde = null;
  // El bloque existe solo si TERMINA antes del cierre: una cancha que cierra a
  // las 22:00 con bloques de una hora tiene su último bloque a las 21:00.
  for (let inicio = abre; inicio + paso <= cierra; inicio += paso) {
    if (inicio >= desde && inicio < hasta) {
      dentro.push(minutosAHora(inicio));
    } else if (inicio >= hasta && elDelBorde === null) {
      // `>=`, no `===`: una tarifa puede terminar en un minuto que no
      // coincide con el inicio de ningún bloque (`16:30` con bloques de 60
      // que empiezan en horas en punto). El primer bloque que arranca EN o
      // DESPUÉS del fin de la tarifa es el del borde, coincida o no exacto.
      elDelBorde = minutosAHora(inicio);
    }
  }
  return { dentro, elDelBorde };
}

/* ── Contacto de la reserva (migración 67) ──────────────────────────────── */

/**
 * `+56987654321` → `+56 9 8765 4321`, que es como se lee en Chile.
 *
 * El teléfono se guarda siempre normalizado, así que esta función solo lo
 * espacia. Si llega algo que no tiene esa forma, se devuelve tal cual en vez
 * de romper: mostrar un número raro es mejor que mostrar `undefined`.
 */
export function formatoTelefono(telefono) {
  if (!telefono) return null;
  const m = String(telefono).match(/^\+56(9)(\d{4})(\d{4})$/);
  if (!m) return String(telefono);
  return `+56 ${m[1]} ${m[2]} ${m[3]}`;
}

/**
 * Lo que necesita el componente de contacto: el número para mostrar, y los
 * dos enlaces con los que el recinto resuelve un problema el día del partido.
 *
 * WhatsApp va PRIMERO en la interfaz aunque acá el orden no importe: en Chile
 * un problema de cancha se resuelve por mensaje, no marcando.
 *
 * Devuelve `null` cuando no hay contacto — que es el caso normal fuera de la
 * ventana de 12 horas, no un error. La pantalla ahí muestra solo el
 * `@usuario`.
 */
export function enlacesDeContacto(reserva) {
  const tel = reserva?.contacto_telefono;
  if (!tel) return null;
  // El contacto es de las confirmadas (migración 256). Se filtra también acá
  // porque sin ella el servidor lo manda igual. Una hora ocupada por el
  // recinto no trae `estado`: ese contacto lo escribió el propio recinto.
  if (reserva.estado && reserva.estado !== 'confirmada') return null;
  const soloDigitos = String(tel).replace(/\D/g, '');
  return {
    nombre: reserva.contacto_nombre || null,
    telefono: tel,
    telefonoLegible: formatoTelefono(tel),
    llamar: `tel:${tel}`,
    whatsapp: `https://wa.me/${soloDigitos}`,
  };
}

/** «@usuario», o «Cuenta eliminada» si quien reservó ya no está en FutFinder. */
export function organizadorVisible(reserva) {
  return reserva?.organizador_username ? `@${reserva.organizador_username}` : 'Cuenta eliminada';
}

/**
 * Qué dice el detalle de una reserva cancelada (287). El motivo y el usuario
 * llegan sólo si la canceló el recinto; las de antes no traen nada.
 */
export function textoDeCancelacion(reserva) {
  const c = reserva?.cancelacion;
  if (!c) return null;
  if (!c.por_recinto) return 'La canceló quien reservó o FutFinder, no tu recinto.';
  const quien = c.usuario ? `La canceló @${c.usuario}, de tu recinto.` : 'La canceló alguien de tu recinto.';
  return c.motivo ? `${quien} Motivo: ${c.motivo}` : quien;
}

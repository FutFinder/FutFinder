/**
 * Las reservas del jugador: cómo se agrupan, cómo se nombran y qué se puede
 * hacer con cada una.
 *
 * LO QUE SE PUEDE HACER NO SE DECIDE ACÁ, SE LEE. `puede_cancelar` viene del
 * servidor (`mis_reservas`, migración 86) y no se recalcula: la ventana de 12
 * horas es una regla de plata, ya se movió de lugar una vez por un error de
 * huso (migración 70), y tener dos copias es garantizar que un día digan
 * cosas distintas. Acá solo se traduce a un botón.
 */

import { enlaceComoLlegar } from './comoLlegar.js';
import { nombreDeTipo } from './reservasJugador.js';

/** Estados en los que la reserva todavía va a pasar. */
const VIVAS = ['armando', 'procesando', 'confirmada'];

/** Una fila de `mis_reservas` con los nombres que usa la pantalla. */
export function comoReserva(fila) {
  if (!fila) return null;
  return {
    id: fila.id,
    fecha: fila.fecha,
    horaInicio: String(fila.hora_inicio || '').slice(0, 5),
    horaFin: String(fila.hora_fin || '').slice(0, 5),
    inicio: fila.inicio,
    estado: fila.estado,
    modalidad: fila.modalidad,
    medioPago: fila.medio_pago,
    precioTotal: fila.precio_total,
    cargoServicio: fila.cargo_servicio ?? 0,
    totalJugador: fila.total_jugador ?? fila.precio_total,
    cuota: fila.cuota,
    soyOrganizador: !!fila.soy_organizador,
    canchaNombre: fila.cancha_nombre,
    canchaTipo: fila.cancha_tipo ? nombreDeTipo(fila.cancha_tipo) : null,
    complejoId: fila.complejo_id,
    complejoNombre: fila.complejo_nombre,
    direccion: fila.complejo_direccion,
    comuna: fila.complejo_comuna,
    fotoUrl: fila.complejo_foto_url,
    latitud: fila.complejo_latitud,
    longitud: fila.complejo_longitud,
    pagoEstado: fila.pago_estado || null,
    cobros: fila.cobros || [],
    puedeCancelar: !!fila.puede_cancelar,
    // `puedeCancelar` = está a tiempo; `puedoCancelar` = lo puede pedir quien
    // mira (281). Sin la 281 en el servidor, sólo quien organiza.
    puedoCancelar: fila.puedo_cancelar ?? (!!fila.soy_organizador && !!fila.puede_cancelar),
    cancelacionHasta: fila.cancelacion_hasta || null,
    // El avance del grupo, para la tarjeta de una reserva dividida
    // (migración 90). `cupos` vale 1 en una reserva normal, así que la
    // tarjeta puede preguntar `cupos > 1` sin mirar la modalidad.
    nJugadores: fila.n_jugadores ?? null,
    cupos: fila.cupos ?? 1,
    listos: fila.listos ?? 0,
    miEstado: fila.mi_estado || null,
    // La cancha de un desafío no la cancela un club solo: se le pide al
    // otro (migración 55). `puedoResponder` lo calcula el servidor, porque
    // el cliente no puede leer los miembros del club ajeno.
    esDesafioClub: !!fila.es_desafio_club,
    cancelacionEstado: fila.cancelacion_estado || 'ninguna',
    puedoResponderCancelacion: !!fila.puedo_responder_cancelacion,
  };
}

/**
 * La cancha del desafío de mi club, sin ser uno de los dos capitanes. El
 * servidor se la muestra a los administradores para que puedan cancelarla o
 * responder (101), pero no pagan nada ni pueden entrar al grupo.
 */
export function soloMiraElDesafio(reserva) {
  return Boolean(reserva?.esDesafioClub) && !reserva.soyOrganizador && !reserva.miEstado;
}

/** Dije que no iba: no es mía, salvo que me toque decidir por mi club. */
function laRechace(r) {
  return r.miEstado === 'rechazado' && !r.soyOrganizador
    && !r.puedoResponderCancelacion && !r.puedoCancelar;
}

/**
 * Próximas arriba, el resto abajo. Las que rechacé no van en ninguna.
 *
 * «Próxima» es que TODAVÍA VA A PASAR: viva y con su hora por delante. Una
 * cancelada del sábado que viene no es una próxima —no hay que ir— y ponerla
 * ahí haría que alguien cuente con una cancha que no tiene.
 *
 * Las próximas van de la más cercana a la más lejana, y el historial al
 * revés: en una lista se busca «lo que viene ahora» y en la otra «lo último
 * que hice».
 */
export function separaReservas(lista = [], ahora = new Date()) {
  const t = ahora instanceof Date ? ahora.getTime() : new Date(ahora).getTime();
  const proximas = [];
  const historial = [];

  for (const r of lista) {
    if (!r || laRechace(r)) continue;
    const inicio = r.inicio ? new Date(r.inicio).getTime() : NaN;
    const viva = VIVAS.includes(r.estado);
    if (viva && Number.isFinite(inicio) && inicio > t) proximas.push(r);
    else historial.push(r);
  }

  proximas.sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
  historial.sort((a, b) => new Date(b.inicio) - new Date(a.inicio));
  return { proximas, historial };
}

const ETIQUETAS = {
  confirmada: { texto: 'Confirmada', tono: 'green' },
  procesando: { texto: 'Falta pagar', tono: 'amber' },
  armando: { texto: 'Armando el grupo', tono: 'amber' },
  cancelada: { texto: 'Cancelada', tono: 'neutral' },
  rechazada: { texto: 'No se pudo tomar', tono: 'red' },
  vencida: { texto: 'Vencida', tono: 'neutral' },
};

/**
 * La insignia de la tarjeta.
 *
 * `procesando` se muestra como «Falta pagar» y no con su nombre interno:
 * el jugador no sabe qué es «procesando», y lo que necesita saber es que la
 * hora NO es suya hasta que pague.
 */
export function etiquetaDeEstado(reserva) {
  // En una reserva dividida que se está armando, el número dice más que la
  // palabra: «1 de 3» se entiende de una, «Armando el grupo» no dice si falta
  // mucho o si ya está.
  if (reserva?.estado === 'armando' && reserva?.cupos > 1) {
    return { texto: `${reserva.listos || 0} de ${reserva.cupos}`, tono: 'amber' };
  }
  return ETIQUETAS[reserva?.estado] || { texto: reserva?.estado || '—', tono: 'neutral' };
}

/**
 * Qué ofrece la tarjeta. `null` cuando no hay nada que hacer.
 *
 * A un invitado ofrecerle cancelar sería ofrecerle cancelarle el partido a
 * otro: cancela quien organiza y, en un desafío, los admins de los dos clubes.
 */
export function accionesDeReserva(reserva) {
  if (!reserva) return [];
  const acciones = [];

  // Una reserva dividida es del grupo, no solo de quien la organizó: al
  // invitado también hay que dejarlo entrar, o no tiene por dónde poner su
  // parte. Es la única acción que no es exclusiva del organizador.
  //
  // INCLUYE LAS CONFIRMADAS. La primera versión las dejaba fuera —«ya no hay
  // nada que armar»— y era mirar el botón en vez de mirar para qué sirve:
  // después de confirmar es JUSTO cuando uno quiere ver quiénes van, y para
  // un invitado es la única forma de saber con quién juega.
  if (reserva.cupos > 1 && VIVAS.includes(reserva.estado) && !soloMiraElDesafio(reserva)) {
    acciones.push({ clave: 'grupo', label: ['aceptado', 'rechazado'].includes(reserva.miEstado) ? 'Ver el grupo' : 'Poner mi parte' });
  }

  // RETOMAR EL PAGO (2026-12-20). Desde la migración 222 todo pago pasa por el
  // saldo: una reserva «Pago yo todo» que se dejó a medias (se abrió la
  // tarjeta y se volvió atrás) queda en `armando` con `medio_pago = 'balance'`.
  // Antes esto exigía `medioPago === 'tarjeta'`, que ya no se da, y la reserva
  // quedaba huérfana con «Cancelar» como única salida. Las viejas con tarjeta
  // no se ofrecen: el servidor ya no las cobra (`iniciar_carga_saldo` las
  // rechaza), así que sólo se pueden cancelar.
  if (puedeRetomarPago(reserva)) acciones.push({ clave: 'pagar', label: 'Ir a pagar' });
  if (reserva.puedoCancelar) acciones.push({ clave: 'cancelar', label: 'Cancelar' });
  return acciones;
}

/**
 * ¿Se puede retomar el pago de esta reserva? Sólo la completa, por saldo, que
 * todavía no se confirma, y sólo quien la organiza: son las mismas condiciones
 * con que `iniciar_carga_saldo` (migración 222) acepta pagar una reserva.
 */
export function puedeRetomarPago(reserva) {
  if (!reserva || !reserva.soyOrganizador) return false;
  if (reserva.estado !== 'armando' && reserva.estado !== 'procesando') return false;
  const completa = reserva.modalidad ? reserva.modalidad === 'completa' : (Number(reserva.cupos) || 1) <= 1;
  return completa && reserva.medioPago === 'balance';
}

/**
 * Por dónde retomar el pago: con el saldo si alcanza; si no (o si no se pudo
 * leer el saldo) la tarjeta carga lo que falta y el servidor paga la reserva
 * al acreditar. Con el saldo desconocido se va por la tarjeta a propósito: el
 * servidor recalcula lo que falta y, si ya alcanzaba, lo dice
 * (`saldo_alcanza`) sin cobrar nada.
 */
export function comoRetomarPago(reserva, saldo) {
  if (!puedeRetomarPago(reserva)) return null;
  const monto = Number(reserva.totalJugador ?? reserva.precioTotal);
  if (!Number.isFinite(monto) || monto <= 0) return null;
  const s = saldo === null || saldo === undefined || saldo === '' ? NaN : Number(saldo);
  return { medio: Number.isFinite(s) && s >= monto ? 'saldo' : 'tarjeta', monto };
}

/**
 * La solicitud de cancelación de un desafío, si la hay y me toca a mí.
 *
 * ERA UN CALLEJÓN SIN SALIDA: `cancelar_reserva` le PIDE al otro club en vez
 * de cancelar, mandaba el aviso… y no existía ninguna pantalla para aceptar
 * o rechazar. Una reserva confirmada quedaba cobrada y sin forma de
 * cancelarse. La función del servidor estaba desde la migración 55 y nadie
 * la llamaba.
 *
 * Solo aparece para el club que NO la pidió: el que pidió ya dijo lo suyo.
 */
export function solicitudDeCancelacion(reserva, ahora = new Date()) {
  if (!reserva || !reserva.puedoResponderCancelacion) return null;
  // Ni jugada ni con el plazo cerrado: ahí ya no hay nada que responder.
  if (reserva.inicio && new Date(reserva.inicio) <= ahora) return null;
  if (cancelacionVencida(reserva, ahora)) return null;
  return {
    titulo: 'El otro club quiere cancelar',
    texto: reserva.estado === 'confirmada'
      ? 'Si aceptas, la cancha se libera y se les devuelve a los dos capitanes lo que pusieron.'
      : yaHayPartesPagadas(reserva)
        ? 'Si aceptas, la reserva se cancela y a cada uno le vuelve a su saldo lo que puso.'
        : 'Si aceptas, la reserva se cancela. Todavía no se le cobró nada a nadie.',
    aceptar: 'Aceptar y cancelar',
    rechazar: 'No cancelar',
  };
}

/**
 * La solicitud de cancelación de un desafío vence 12 horas antes del partido,
 * el mismo plazo que para pedirla (migración 246). Sólo en una confirmada: la
 * que todavía se está armando no tiene cobro del recinto que proteger.
 */
export function cancelacionVencida(reserva, ahora = new Date()) {
  if (!reserva || reserva.estado !== 'confirmada') return false;
  const limite = reserva.cancelacionHasta
    ? new Date(reserva.cancelacionHasta).getTime()
    : new Date(reserva.inicio).getTime() - 12 * 60 * 60 * 1000;
  return ahora.getTime() > limite;
}

/**
 * En una reserva dividida cada uno paga al unirse (214): puede estar «armando»
 * y ya haber dinero puesto.
 */
export function yaHayPartesPagadas(reserva) {
  return Boolean(reserva) && reserva.modalidad !== 'completa' && Number(reserva.listos) > 0;
}

/** Se canceló, venció o no se alcanzó a tomar: ya no hay cancha. */
export function estaCerrada(reserva) {
  return ['cancelada', 'rechazada', 'vencida'].includes(reserva?.estado);
}

/**
 * Lo que se lee al cancelar. Recibe la reserva COMO ESTABA: si había dinero
 * puesto, lo primero que alguien quiere saber es dónde quedó.
 */
export function textoTrasCancelar(reserva) {
  if (yaHayPartesPagadas(reserva)) return 'Reserva cancelada. Lo que puso cada uno ya volvió a su saldo.';
  if (reserva?.estado === 'confirmada') return 'Reserva cancelada. Lo que pagaste ya volvió a tu saldo.';
  return 'Reserva cancelada. No se cobró nada.';
}

/**
 * Qué decirle sobre la cancelación.
 *
 * Tres situaciones y tres textos distintos: todavía no paga, ya pagó y le
 * queda ventana, y ya pagó y se le cerró. El tercero es el que más importa
 * —es donde alguien reclama— así que dice la regla entera.
 */
export function textoDeCancelacion(reserva, ahora = new Date()) {
  if (!reserva) return null;
  // Lo que ya empezó no se cancela ni «le quedan menos de 12 horas»: el
  // historial entero lo decía de partidos de hace semanas.
  if (reserva.inicio && new Date(reserva.inicio) <= ahora) return null;
  // En un desafío pedido y sin responder, lo que hay que contar es que se
  // está esperando al otro club — no la regla de las 12 horas.
  if (reserva.cancelacionEstado === 'solicitada') {
    if (cancelacionVencida(reserva, ahora)) {
      return 'La solicitud de cancelación venció 12 horas antes del partido: la cancha sigue reservada.';
    }
    return reserva.puedoResponderCancelacion
      ? null
      : 'Pediste cancelar: falta que el otro club responda.';
  }
  if (reserva.cancelacionEstado === 'rechazada') {
    // Lo leen los dos clubes, también el que dijo que no.
    return 'No hubo acuerdo para cancelar, así que la cancha sigue reservada.';
  }
  if (reserva.estado !== 'confirmada') {
    if (soloMiraElDesafio(reserva)) {
      return 'La pagan los dos capitanes. La hora todavía no está tomada.';
    }
    if (reserva.puedoCancelar && yaHayPartesPagadas(reserva)) {
      return 'Puedes cancelarla: lo pagado vuelve al saldo de cada uno. La hora todavía no está tomada.';
    }
    return reserva.puedoCancelar
      ? 'Todavía no pagas, así que puedes cancelarla cuando quieras. La hora tampoco es tuya hasta que pagues.'
      : null;
  }
  if (reserva.puedoCancelar) {
    return 'Puedes cancelar con devolución hasta 12 horas antes del partido.';
  }
  if (reserva.puedeCancelar) {
    return reserva.esDesafioClub
      ? 'La cancelación la piden quien reservó o los administradores de los clubes, hasta 12 horas antes del partido.'
      : 'La cancela quien la organizó, hasta 12 horas antes del partido.';
  }
  return 'Ya no se puede cancelar: quedan menos de 12 horas para el partido.';
}

/**
 * Qué número mostrar en la tarjeta.
 *
 * EN UNA DIVIDIDA, EL NÚMERO GRANDE ES LO QUE PAGA QUIEN MIRA, no el total.
 * La tarjeta decía «Total del partido $18.000» a alguien a quien le cobraron
 * $9.000: el único número que esa persona puede comprobar contra su saldo
 * aparecía mal. El total queda abajo, como contexto.
 *
 * `cuota` solo está en la base para la modalidad 'jugadores'; en 'capitanes'
 * es la mitad y se calcula igual que en el servidor.
 *
 * Devuelve números, no texto con signo peso: el formato es de la pantalla.
 */
export function lineaDePrecio(reserva) {
  if (!reserva) return null;
  const cupos = reserva.cupos || 1;
  if (soloMiraElDesafio(reserva)) {
    return { etiqueta: 'Cancha del desafío de tu club', monto: reserva.totalJugador ?? reserva.precioTotal, total: null, cupos };
  }
  if (cupos <= 1) {
    return {
      etiqueta: reserva.soyOrganizador ? 'Total' : 'Total del partido',
      monto: reserva.totalJugador ?? reserva.precioTotal,
      total: null,
      cupos,
    };
  }
  return {
    etiqueta: 'Tu parte',
    monto: reserva.cuota ?? Math.ceil((reserva.totalJugador ?? reserva.precioTotal) / cupos),
    total: reserva.totalJugador ?? reserva.precioTotal,
    cupos,
  };
}

/**
 * Para abrir el mapa del teléfono con el recinto: Apple Maps en iPhone,
 * Google Maps en Android y la web (la regla vive en `comoLlegar.js`).
 */
export function enlaceDeMapa(reserva, plataforma) {
  if (!reserva) return null;
  return enlaceComoLlegar({
    latitud: reserva.latitud,
    longitud: reserva.longitud,
    nombre: reserva.complejoNombre,
    direccion: reserva.direccion,
    comuna: reserva.comuna,
  }, plataforma);
}

/**
 * Las reservas que se están armando y siguen vigentes: las que el inicio de
 * Reservas muestra arriba (2026-12-07). Antes no había rastro de ellas fuera
 * de «Mis reservas», y quien volvía atrás desde «El grupo» creaba otra igual.
 * La más próxima primero; las rechazadas por mí no cuentan.
 */
export function pendientesDeArmar(lista = [], ahora = new Date()) {
  return (lista || [])
    .filter((r) => r && (r.estado === 'armando' || r.estado === 'procesando'))
    .filter((r) => r.miEstado !== 'rechazado' && !soloMiraElDesafio(r))
    .filter((r) => !r.inicio || new Date(r.inicio) > ahora)
    .sort((a, b) => String(a.inicio || '').localeCompare(String(b.inicio || '')));
}

/** Qué falta, dicho desde quien mira. */
export function textoDePendiente(r) {
  if (!r) return '';
  const cupos = Number(r.cupos) || 1;
  const listos = Number(r.listos) || 0;
  if (r.modalidad === 'capitanes') {
    if (listos >= 2) return 'Los dos pagaron: confirmando la reserva';
    if (listos === 1) {
      return r.soyOrganizador
        ? 'Pagaste tu mitad · falta que el otro capitán pague la suya'
        : 'El otro capitán ya pagó · falta tu mitad';
    }
    return r.soyOrganizador ? 'Falta pagar tu mitad' : 'Te eligieron de capitán · falta tu mitad';
  }
  if (r.modalidad === 'jugadores') return `${listos} de ${cupos} pusieron su parte`;
  return 'Esperando el pago';
}

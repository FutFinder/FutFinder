/**
 * El otro capitán, elegido ANTES de que exista la reserva.
 *
 * POR QUÉ EXISTE (2026-12-07): el flujo entre capitanes creaba la reserva,
 * llevaba a «El grupo» y recién ahí se elegía al rival. Pagar la parte y
 * volver atrás dejaba de nuevo en el formulario del resumen, sin rastro de
 * la reserva ya pagada: tocar «Armar» otra vez creaba otra y cobraba otra
 * mitad. Así se abrieron tres reservas juntas en producción.
 *
 * Ahora se elige al capitán en el resumen, y crear + invitar + pagar es un
 * solo toque. El selector es la misma pantalla de invitar, en modo «elegir»:
 * guarda acá a quién se eligió y vuelve; el resumen lo lee al enfocarse.
 * Pasarlo por parámetros no sirve en la web, donde viajan en la URL y un
 * objeto llega como «[object Object]».
 *
 * Se guarda junto con la cancha y la hora para las que se eligió: si la
 * persona vuelve atrás y arma otra reserva, no arrastra al capitán de antes.
 */

let elegido = null;

/** `persona` es { userId, nombre, fotoUrl }; `para` identifica la reserva en curso. */
export function guardarCapitan(persona, para) {
  elegido = persona && persona.userId ? { persona, para: para || null } : null;
}

/** El capitán elegido para `para`, o null si no hay o es de otra reserva. */
export function leerCapitan(para) {
  if (!elegido) return null;
  if ((elegido.para || null) !== (para || null)) return null;
  return elegido.persona;
}

export function olvidarCapitan() {
  elegido = null;
}

/** La clave de la reserva en curso: misma cancha, fecha y hora. */
export function claveDeReserva(canchaId, fecha, horaInicio) {
  return [canchaId, fecha, String(horaInicio || '').slice(0, 5)].join('|');
}

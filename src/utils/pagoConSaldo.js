/**
 * Cerrar el pago de una reserva «Pago yo todo» con saldo: autorizar, confirmar
 * y, si no se pudo, cancelar. Lo usan el Resumen y «retomar el pago».
 *
 * POR QUÉ (segunda inspección, R2). Si la respuesta de confirmar se perdía por
 * la red, se cancelaba sin mirar y se decía «No se te cobró nada»: la reserva
 * podía haber quedado confirmada y cobrada. Ante un error se pregunta primero
 * cómo quedó; y si no se puede saber, se dice eso.
 *
 * Los servicios llegan inyectados para poder probarlo sin red.
 *
 * @returns {Promise<{tipo: 'pagada'|'cancelada'|'sin_cambios'|'incierta', razon: string|null}>}
 *   `sin_cambios`: no se cobró y la reserva sigue ahí para reintentar.
 */
export async function cerrarPagoConSaldo({
  autorizar, confirmar, leerEstado, cancelar, cancelarSiempre = false,
}) {
  const razonDe = (r) => r?.data?.reason || r?.error?.message || null;
  const estado = async () => {
    const r = await leerEstado();
    return r?.error ? null : r?.data?.reserva?.estado ?? null;
  };

  const autorizado = await autorizar();
  const autorizo = !autorizado.error && Boolean(autorizado.data?.ok);
  let razon = autorizo ? null : razonDe(autorizado);
  if (autorizo) {
    const confirmado = await confirmar();
    if (!confirmado.error && confirmado.data?.ok) return { tipo: 'pagada', razon: null };
    razon = razonDe(confirmado);
    if (confirmado.error) {
      const como = await estado();
      if (como === 'confirmada') return { tipo: 'pagada', razon: null };
      if (como === null) return { tipo: 'incierta', razon };
    }
  }

  // La autorización no mueve dinero: sólo se cancela si ya no hay nada que reintentar.
  if (!cancelarSiempre && !autorizo && razon !== 'ocupado' && razon !== 'cancha_no_disponible') return { tipo: 'sin_cambios', razon };
  const cancelada = await cancelar();
  if (cancelada?.error || cancelada?.data?.ok === false) {
    const como = await estado();
    if (como === 'confirmada') return { tipo: 'pagada', razon: null };
    // Ya la había cerrado el servidor (el recinto cerró la hora, 281).
    if (['cancelada', 'rechazada', 'vencida'].includes(como)) return { tipo: 'cancelada', razon };
    return { tipo: 'incierta', razon };
  }
  return { tipo: 'cancelada', razon };
}

export const TEXTO_PAGO_INCIERTO = 'No pudimos saber cómo quedó el pago. Revisa «Mis reservas» antes de reintentar.';

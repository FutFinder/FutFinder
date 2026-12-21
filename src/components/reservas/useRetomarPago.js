import { useCallback, useRef, useState } from 'react';

import useConfirmacion from '../useConfirmacion';
import {
  getMiBalance, autorizarMiParte, confirmarReserva, cancelarMiReserva,
} from '../../services/reservas';
import { comoRetomarPago } from '../../utils/misReservas';
import { cerrarPagoConSaldo, TEXTO_PAGO_INCIERTO } from '../../utils/pagoConSaldo';
import { estadoDePago } from '../../services/pagos';
import { formatCLP } from '../../services/reservasRules';
import { fechaLarga } from '../../utils/recintoPantallas';

/**
 * Retomar el pago de una reserva «Pago yo todo» que quedó a medias (auditoría
 * de flujos, D3, 2026-12-20).
 *
 * Es el mismo camino que usa el Resumen desde la migración 222: si el saldo
 * alcanza, se paga con él (autorizar + confirmar en un toque, con
 * confirmación previa porque mueve dinero); si no, la tarjeta carga lo que
 * falta en `CargarSaldo` con `reservaId` y el servidor paga la reserva al
 * acreditar. `PagoReserva` (el cobro directo con tarjeta) ya no cobra.
 *
 * Devuelve `{ retomar, dialogo, pagando, aviso, setAviso }`: hay que
 * renderizar `{dialogo}` y mostrar `aviso` ({ tono, texto }).
 */
export default function useRetomarPago(navigation, { alTerminar } = {}) {
  const { confirmar, dialogo } = useConfirmacion();
  // Ref y no estado: dos toques en el mismo frame pasan los dos un estado.
  const enCurso = useRef(false);
  const [pagando, setPagando] = useState(false);
  const [aviso, setAviso] = useState(null);

  const motivoDe = (razon) => {
    if (razon === 'saldo_insuficiente') return 'Tu saldo no alcanza para esta reserva.';
    if (razon === 'ocupado') return 'Otro grupo tomó esa hora.';
    if (razon === 'cancha_no_disponible') return 'El recinto ya no ofrece esa cancha.';
    return razon || 'No pudimos pagar con tu saldo.';
  };

  const pagarConSaldo = useCallback(async (reserva, monto) => {
    if (enCurso.current) return;
    enCurso.current = true;
    setPagando(true);
    setAviso(null);
    const { tipo, razon } = await cerrarPagoConSaldo({
      autorizar: () => autorizarMiParte(reserva.id, monto),
      confirmar: () => confirmarReserva(reserva.id),
      leerEstado: () => estadoDePago(reserva.id),
      cancelar: () => cancelarMiReserva(reserva.id, 'No se pudo pagar con saldo'),
    });
    if (tipo === 'pagada') {
      setAviso({
        tono: 'success',
        texto: `¡Listo! Pagaste ${formatCLP(monto)} con tu saldo y la cancha quedó reservada: `
          + `${reserva.complejoNombre || 'tu reserva'}, ${fechaLarga(reserva.fecha)} a las ${reserva.horaInicio}.`,
      });
    } else if (tipo === 'incierta') {
      setAviso({ tono: 'warning', texto: TEXTO_PAGO_INCIERTO });
    } else {
      setAviso({
        tono: 'warning',
        texto: tipo === 'cancelada'
          ? `${motivoDe(razon)} Cancelamos la reserva y no se te cobró nada.`
          : `${motivoDe(razon)} No se te cobró nada.`,
      });
    }
    enCurso.current = false;
    setPagando(false);
    if (alTerminar) alTerminar();
  }, [alTerminar]);

  const retomar = useCallback(async (reserva) => {
    if (!reserva || enCurso.current) return;
    enCurso.current = true;
    setAviso(null);
    const { data: sal } = await getMiBalance();
    enCurso.current = false;
    const plan = comoRetomarPago(reserva, sal?.saldo ?? null);
    if (!plan) {
      setAviso({ tono: 'warning', texto: 'Esta reserva ya no se puede pagar. Si quieres la hora, cancélala y reserva de nuevo.' });
      return;
    }
    if (plan.medio === 'tarjeta') {
      navigation.navigate('CargarSaldo', {
        reservaId: reserva.id,
        resumen: {
          recinto: reserva.complejoNombre,
          cancha: reserva.canchaNombre,
          cuando: `${fechaLarga(reserva.fecha)} · ${reserva.horaInicio}–${reserva.horaFin}`,
        },
      });
      return;
    }
    confirmar(
      '¿Pagar con tu saldo?',
      `Vas a pagar ${formatCLP(plan.monto)} de tu saldo y la hora queda tuya en el momento. `
        + 'Puedes cancelar con devolución a tu saldo hasta 12 horas antes del partido.',
      () => pagarConSaldo(reserva, plan.monto),
      { confirmar: `Pagar ${formatCLP(plan.monto)}`, cancelar: 'Ahora no', tono: 'positivo' },
    );
  }, [navigation, confirmar, pagarConSaldo]);

  return { retomar, dialogo, pagando, aviso, setAviso };
}

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CalendarDays } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../../theme/colors';
import { Card, Button, Badge, NoticeCard } from '../reservas/ui';
import { FilaDeDinero, TituloDeSeccion } from './piezas';
import { contarReservas, fechaBreve, fechaDePago, pesos, semanaDe } from '../../utils/liquidaciones';

/** Lo que hay que transferir, lo retenido, lo que se junta y lo ya pagado. */
export default function PagosDeLaSemana({ info, navigation, onRetenida }) {
  const abrir = (id) => navigation.navigate('PagoRecinto', { liquidacionId: id });
  return (
    <>
      {!info.activo ? (
        <NoticeCard>Los pagos todavía no parten. Empiezan a juntarse cuando se exija el acuerdo de pagos a los recintos; las reservas de antes no se liquidan.</NoticeCard>
      ) : null}

      {info.activo && info.por_pagar.length === 0 ? (
        <NoticeCard>No hay pagos pendientes. Los de esta semana se arman el lunes.</NoticeCard>
      ) : null}
      {info.por_pagar.map((l) => (
        <Card key={l.id} onPress={() => abrir(l.id)}>
          <View style={styles.fila}>
            <Text style={styles.nombre}>{l.complejo}</Text>
            {l.estado === 'transfiriendo' ? <Badge tone="amber" label="Falta confirmar" /> : l.cuenta_confirmada ? null : <Badge tone="amber" label="Cuenta sin confirmar" />}
          </View>
          <Text style={styles.monto}>{pesos(l.neto)}</Text>
          <Text style={styles.ayuda}>{`${semanaDe(l)} · ${contarReservas(l.reservas)}`}</Text>
          <Text style={styles.ayuda}>{l.estado === 'transfiriendo' ? 'Empezaste a transferirlo. Falta el número de operación.' : `Transferir el ${fechaDePago(l.fecha_pago)}`}</Text>
        </Card>
      ))}

      {info.retenidas.length > 0 ? (
        <>
          <TituloDeSeccion>Retenidas</TituloDeSeccion>
          <Card>
            {info.retenidas.map((r) => (
              <FilaDeDinero key={r.reserva_id} titulo={`${r.complejo} · ${fechaBreve(r.fecha)} · ${r.hora}`} detalle={r.motivo} monto={r.monto}
                onPress={() => onRetenida(r)} />
            ))}
          </Card>
        </>
      ) : null}

      {info.por_liquidar.length > 0 ? (
        <>
          <TituloDeSeccion>Ya jugado, para el próximo pago</TituloDeSeccion>
          <Card>
            {info.por_liquidar.map((r) => (
              <FilaDeDinero key={r.complejo_id} titulo={r.complejo}
                detalle={r.neto > 0 ? contarReservas(r.reservas) : `${contarReservas(r.reservas)}. No alcanza a pagarse: pasa a la semana siguiente.`}
                monto={r.neto} onPress={() => navigation.navigate('PorLiquidarRecinto', { complejoId: r.complejo_id })} />
            ))}
          </Card>
        </>
      ) : null}

      {info.pagadas.length > 0 ? (
        <>
          <TituloDeSeccion>Pagados</TituloDeSeccion>
          <Card>
            {info.pagadas.map((l) => (
              <FilaDeDinero key={l.id} titulo={l.complejo} detalle={`${fechaBreve(l.transferida_el)} · Operación ${l.operacion}`}
                monto={l.neto} onPress={() => abrir(l.id)} />
            ))}
          </Card>
        </>
      ) : null}

      <Button label="Resumen del mes" icon={CalendarDays} variant="secondary" onPress={() => navigation.navigate('ResumenMensual')} />
    </>
  );
}

const styles = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nombre: { flex: 1, fontFamily: F.bold, fontSize: 16, color: C.textPrimary },
  monto: { fontFamily: F.extraBold, fontSize: 24, color: C.textPrimary, marginTop: 8 },
  ayuda: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary, marginTop: 3 },
});

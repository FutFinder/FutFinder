import React, { useCallback } from 'react';
import { Text, StyleSheet } from 'react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { Button, Card, NoticeCard } from '../components/reservas/ui';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import usePagos from '../components/pagos/usePagos';
import { FilaDeDinero, LineasDePago, MarcoDePagos, TituloDeSeccion } from '../components/pagos/piezas';
import { ingresosDelRecinto } from '../services/pagosRecinto';
import { contarReservas, cuandoSePaga, fechaBreve, pagoDetenido, pesos, semanaDe } from '../utils/liquidaciones';

/** Lo que FutFinder le paga al recinto: el próximo pago, lo retenido y lo ya transferido. */
export default function IngresosRecintoScreen({ navigation, route }) {
  const { complejoId } = route.params || {};
  const leer = useCallback(() => ingresosDelRecinto(complejoId), [complejoId]);
  const { info, error, dosPasos, refrescando, cargar, recargar, cargando } = usePagos(leer);
  const abrir = (l) => navigation.navigate('LiquidacionRecinto', { complejoId, liquidacionId: l.id });
  const junta = info?.por_liquidar;

  return (
    <MarcoDePagos navigation={navigation} titulo="Ingresos" onRecargar={recargar} refrescando={refrescando} error={error} cargando={cargando}>
      {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} titulo="Protege tus ingresos" motivo="Acá se ve el dinero de tu recinto. Para entrar necesitas" /> : null}
      {info ? (
        <>
          {!info.activo ? <NoticeCard>Los pagos por la app todavía no parten. Cuando empiecen, acá vas a ver cada transferencia con su detalle.</NoticeCard> : null}

          {info.por_pagar.some(pagoDetenido) ? (
            <>
              <NoticeCard tone="warning">{info.soy_dueno
                ? 'Tu pago está detenido hasta que confirmemos tu cuenta. Revisa que tus datos estén completos; te llamamos para confirmarlos.'
                : 'El pago está detenido hasta que se confirme la cuenta del recinto. La revisa quien es dueño.'}</NoticeCard>
              {info.soy_dueno ? <Button label="Revisar datos de pago" variant="secondary" onPress={() => navigation.navigate('DatosPagoRecinto', { complejoId })} /> : null}
            </>
          ) : null}
          {info.por_pagar.map((l) => (
            <Card key={l.id} onPress={() => abrir(l)}>
              <Text style={styles.sobre}>Próximo pago</Text>
              <Text style={styles.monto}>{pesos(l.neto)}</Text>
              <Text style={styles.ayuda}>{cuandoSePaga(l)}</Text>
              <Text style={styles.ayuda}>{`${semanaDe(l)} · ${contarReservas(l.reservas)} · Ver detalle`}</Text>
            </Card>
          ))}

          {info.activo ? (
            <Card>
              <Text style={styles.sobre}>{info.por_pagar.length ? 'Ya jugado, para el pago siguiente' : 'Ya jugado, para tu próximo pago'}</Text>
              <Text style={styles.monto}>{pesos(junta.neto)}</Text>
              <Text style={styles.ayuda}>
                {junta.neto < 0
                  ? 'Tienes un ajuste por descontar. Se descuenta de tus próximas reservas.'
                  : 'Cada lunes sumamos lo jugado hasta el domingo y te lo transferimos el jueves.'}
              </Text>
              <LineasDePago lineas={junta.lineas} />
            </Card>
          ) : null}

          {info.retenidas.length ? (
            <>
              <TituloDeSeccion>Pagos retenidos</TituloDeSeccion>
              <NoticeCard>Los estamos revisando. Si se resuelven a tu favor, entran en el pago siguiente.</NoticeCard>
              <Card>
                {info.retenidas.map((r) => (
                  <FilaDeDinero key={r.reserva_id} titulo={`${fechaBreve(r.fecha)} · ${r.hora}`} detalle={`${r.cancha}. ${r.motivo}`} monto={r.monto} />
                ))}
              </Card>
            </>
          ) : null}

          {info.pagadas.length ? (
            <>
              <TituloDeSeccion>Transferencias</TituloDeSeccion>
              <Card>
                {info.pagadas.map((l) => (
                  <FilaDeDinero key={l.id} titulo={fechaBreve(l.transferida_el)} detalle={`${semanaDe(l)} · Operación ${l.operacion}`}
                    monto={l.neto} onPress={() => abrir(l)} />
                ))}
              </Card>
            </>
          ) : null}
        </>
      ) : null}
    </MarcoDePagos>
  );
}

const styles = StyleSheet.create({
  sobre: { fontFamily: F.bold, fontSize: 13, color: C.textSecondary },
  monto: { fontFamily: F.extraBold, fontSize: 28, color: C.textPrimary, marginTop: 6 },
  ayuda: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary, marginTop: 3 },
});

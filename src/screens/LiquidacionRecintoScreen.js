import React, { useCallback, useState } from 'react';
import { Text, StyleSheet } from 'react-native';
import { Download } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { Card, Button, NoticeCard } from '../components/reservas/ui';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import usePagos from '../components/pagos/usePagos';
import { LineasDePago, MarcoDePagos, TituloDeSeccion, TotalesDePago } from '../components/pagos/piezas';
import { liquidacionDelRecinto } from '../services/pagosRecinto';
import { contarReservas, csvDeLiquidacion, cuandoSePaga, pesos, semanaDe } from '../utils/liquidaciones';
import { entregarCsv } from '../utils/entregarCsv';

/** El detalle de un pago, como lo ve el recinto. */
export default function LiquidacionRecintoScreen({ navigation, route }) {
  const { liquidacionId } = route.params || {};
  const leer = useCallback(() => liquidacionDelRecinto(liquidacionId), [liquidacionId]);
  const { info: l, error, dosPasos, refrescando, cargar, recargar, cargando } = usePagos(leer);
  const [fallo, setFallo] = useState(false);
  const pagada = l?.estado === 'pagada';

  const descargar = async () => {
    setFallo(!(await entregarCsv(csvDeLiquidacion(l), `futfinder-pago-${l.numero}.csv`)));
  };

  return (
    <MarcoDePagos navigation={navigation} titulo="Detalle del pago" onRecargar={recargar} refrescando={refrescando} error={error} cargando={cargando}>
      {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} titulo="Protege tus ingresos" motivo="Acá se ve el dinero de tu recinto. Para entrar necesitas" /> : null}
      {l ? (
        <>
          <Card>
            <Text style={styles.sobre}>{semanaDe(l)}</Text>
            <Text style={styles.monto}>{pesos(l.neto)}</Text>
            <Text style={styles.ayuda}>{cuandoSePaga(l)}</Text>
            {pagada ? <Text style={styles.ayuda} selectable>{`Operación ${l.operacion}`}</Text> : null}
          </Card>
          <TituloDeSeccion>{contarReservas(l.reservas)}</TituloDeSeccion>
          <Card>
            <LineasDePago lineas={l.lineas} />
            <TotalesDePago base={l.base} descuento={l.descuento} neto={l.neto} etiqueta={pagada ? 'Recibiste' : 'Recibes'} />
          </Card>
          <Button label="Descargar el detalle" icon={Download} variant="secondary" onPress={descargar} />
          {fallo ? <NoticeCard tone="warning">No pudimos descargar el archivo. Inténtalo de nuevo.</NoticeCard> : null}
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

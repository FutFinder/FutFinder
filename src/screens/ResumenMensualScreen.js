import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { Card, Button, IconButton, NoticeCard } from '../components/reservas/ui';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import usePagos from '../components/pagos/usePagos';
import { FilaDeDinero, MarcoDePagos, TituloDeSeccion } from '../components/pagos/piezas';
import { resumenDelMes } from '../services/pagosRecinto';
import { csvDelMes, mesActual, moverMes, nombreDelMes } from '../utils/liquidaciones';
import { formatearRut } from '../utils/datosDePago';
import { entregarCsv } from '../utils/entregarCsv';

/** El mes para declarar: boletas, facturas y el dinero de los recintos. */
export default function ResumenMensualScreen({ navigation }) {
  const [mes, setMes] = useState(() => moverMes(mesActual(), -1));
  const leer = useCallback(() => resumenDelMes(mes), [mes]);
  const { info, error, dosPasos, refrescando, cargar, recargar, cargando } = usePagos(leer);
  const [fallo, setFallo] = useState(false);
  // Al cambiar de mes lo anterior sigue un instante: se muestra sólo si calza.
  const r = info?.mes === mes.slice(0, 7) ? info : null;
  const enCurso = mes === mesActual();

  const descargar = async () => setFallo(!(await entregarCsv(csvDelMes(r), `futfinder-resumen-${r.mes}.csv`)));

  return (
    <MarcoDePagos navigation={navigation} titulo="Resumen del mes" onRecargar={recargar} refrescando={refrescando}
      error={error} cargando={cargando || (!!info && !r)}>
      {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} /> : (
        <View style={styles.meses}>
          <IconButton icon={ChevronLeft} onPress={() => setMes(moverMes(mes, -1))} accessibilityLabel="Mes anterior" />
          <Text style={styles.mes}>{nombreDelMes(mes)}</Text>
          {enCurso ? <View style={{ width: 44 }} /> : <IconButton icon={ChevronRight} onPress={() => setMes(moverMes(mes, 1))} accessibilityLabel="Mes siguiente" />}
        </View>
      )}
      {r ? (
        <>
          {enCurso ? <NoticeCard>Este mes no termina: los números todavía van a cambiar.</NoticeCard> : null}
          <TituloDeSeccion>Boletas: cargo por servicio</TituloDeSeccion>
          <Card>
            <FilaDeDinero titulo="Cobrado a jugadores" monto={r.cargos_cobrados} />
            <FilaDeDinero titulo="Devuelto a jugadores" monto={-r.cargos_devueltos} />
            <FilaDeDinero titulo="Total del mes" monto={r.cargos_cobrados - r.cargos_devueltos} />
          </Card>
          <TituloDeSeccion>Facturas: descuento a cada recinto</TituloDeSeccion>
          <Card>
            {r.descuentos.length ? r.descuentos.map((d) => (
              <FilaDeDinero key={`${d.recinto}-${d.rut}`} titulo={d.razon_social} detalle={`${d.recinto} · ${formatearRut(d.rut)}`} monto={d.descuento} />
            )) : <Text style={styles.ayuda}>No se transfirió a ningún recinto este mes.</Text>}
          </Card>
          <TituloDeSeccion>Dinero de los recintos</TituloDeSeccion>
          <Card>
            <Text style={styles.ayuda}>Lo recibes por cuenta de ellos: no es ingreso de FutFinder.</Text>
            <FilaDeDinero titulo="Recibido" monto={r.terceros_recibido} />
            <FilaDeDinero titulo="Devuelto a jugadores" monto={-r.terceros_devuelto} />
            <FilaDeDinero titulo="Transferido" monto={r.transferido} />
            <FilaDeDinero titulo={enCurso ? 'Pendiente de transferir' : 'Pendiente al cierre del mes'} monto={r.pendiente} />
          </Card>
          <Button label="Descargar el mes" icon={Download} onPress={descargar} />
          {fallo ? <NoticeCard tone="warning">No pudimos descargar el archivo. Inténtalo de nuevo.</NoticeCard> : null}
          <Text style={styles.ayuda}>
            Los cargos cuentan el día en que se confirmó o anuló la reserva; los descuentos, el día de la transferencia. Confirma ese criterio con tu contador antes de la primera declaración.
          </Text>
        </>
      ) : null}
    </MarcoDePagos>
  );
}

const styles = StyleSheet.create({
  meses: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mes: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary },
  ayuda: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary },
});

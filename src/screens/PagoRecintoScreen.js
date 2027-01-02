import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ChevronLeft, ChevronRight, Share2 } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { Card, Button, Badge, IconButton, NoticeCard } from '../components/reservas/ui';
import { FieldLabel, TextField } from '../components/reservas/recintoUi';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import useConfirmacion from '../components/useConfirmacion';
import HojaDeReserva from '../components/pagos/HojaDeReserva';
import usePagos from '../components/pagos/usePagos';
import { LineasDePago, MarcoDePagos, TituloDeSeccion, TotalesDePago } from '../components/pagos/piezas';
import { empezarPago, liquidacionDeTesoreria, marcarPagada, porLiquidar, soltarPago } from '../services/pagosRecinto';
import { formatearRut, nombreTipoCuenta, textoTransferencia } from '../utils/datosDePago';
import { compartirTexto } from '../utils/compartirTexto';
import { contarReservas, fechaBreve, fechaChile, fechaDePago, moverDia, pesos, semanaDe } from '../utils/liquidaciones';

/**
 * Un pago a un recinto, para tesorería. Con `liquidacionId` es un pago armado;
 * con sólo `complejoId`, lo ya jugado que entra en el próximo.
 */
export default function PagoRecintoScreen({ navigation, route }) {
  const { liquidacionId, complejoId } = route.params || {};
  const leer = useCallback(() => (liquidacionId ? liquidacionDeTesoreria(liquidacionId) : porLiquidar(complejoId)), [liquidacionId, complejoId]);
  const { info: l, error, dosPasos, refrescando, cargar, recargar, cargando } = usePagos(leer);
  const [operacion, setOperacion] = useState('');
  const [dia, setDia] = useState(() => fechaChile(new Date()));
  const [enviando, setEnviando] = useState(null); // 'empezar' | 'soltar' | 'marcar'
  const [mensaje, setMensaje] = useState(null); // { tono, texto, enReservas }
  const [reserva, setReserva] = useState(null);
  const ocupado = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  const pagada = l?.estado === 'pagada';
  const porPagar = l?.estado === 'por_pagar';
  const transfiriendo = l?.estado === 'transfiriendo';
  // Si la liquidación se deshizo, lo que queda en pantalla ya no vale.
  const sePuede = (porPagar || transfiriendo) && !error;
  const hoy = fechaChile(new Date());

  const copiar = async () => {
    const res = await compartirTexto(`${textoTransferencia(l.datos)}\n${pesos(l.neto)}`);
    if (res === 'copiado') setMensaje({ tono: 'success', texto: 'Datos y monto copiados.' });
    if (res === 'error') setMensaje({ tono: 'warning', texto: 'No pudimos copiar los datos.' });
  };

  const hacer = async (cual, accion, exito) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(cual);
    setMensaje(null);
    const { error: e } = await accion();
    await cargar();
    ocupado.current = false;
    setEnviando(null);
    setMensaje(e ? { tono: 'warning', texto: e.message } : { tono: 'success', texto: exito });
  };

  const pedirMarcar = () => confirmar(`¿Ya transferiste ${pesos(l.neto)}?`,
    `A ${l.datos.razon_social}, ${formatearRut(l.datos.rut)}, con la operación ${operacion.trim()}, el ${fechaDePago(dia)}. Después no se puede cambiar.`,
    () => hacer('marcar', () => marcarPagada(l.id, operacion, dia), 'Pago registrado. Le avisamos al recinto.'), { confirmar: 'Sí, ya transferí', cancelar: 'Todavía no', tono: 'positivo' });

  const pedirSoltar = () => confirmar('¿No hiciste la transferencia?',
    'Revisa antes en el banco. El pago vuelve a quedar pendiente y se puede transferir de nuevo.',
    () => hacer('soltar', () => soltarPago(l.id), 'Quedó pendiente de nuevo.'), { confirmar: 'No transferí', cancelar: 'Volver' });

  return (
    <>
      <MarcoDePagos navigation={navigation} titulo={l?.complejo || 'Pago a recinto'} onRecargar={recargar} refrescando={refrescando}
        error={error} cargando={cargando}>
        {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} /> : null}
        {l ? (
          <>
            <Card>
              <View style={styles.fila}>
                <Text style={styles.titulo}>{liquidacionId ? semanaDe(l) : 'Para el próximo pago'}</Text>
                {liquidacionId ? <Badge tone={pagada ? 'green' : 'amber'} label={pagada ? 'Pagada' : transfiriendo ? 'Falta confirmar' : 'Por pagar'} /> : null}
              </View>
              <Text style={styles.monto}>{pesos(l.neto)}</Text>
              <Text style={styles.ayuda}>
                {pagada ? `Transferido el ${fechaDePago(l.transferida_el)} · Operación ${l.operacion}`
                  : transfiriendo ? 'Cuando transfieras, anota acá la operación.'
                  : porPagar ? `Transferir el ${fechaDePago(l.fecha_pago)}`
                    : 'Se arma el lunes con lo jugado hasta el domingo.'}
              </Text>
            </Card>

            {liquidacionId ? (
              <Card>
                <Text style={styles.titulo}>{pagada ? 'Cuenta a la que se pagó' : 'Cuenta'}</Text>
                {l.datos ? (
                  <View style={{ marginTop: 10, gap: 5 }}>
                    <Text style={styles.dato} selectable>{l.datos.razon_social}</Text>
                    <Text style={styles.dato} selectable>{formatearRut(l.datos.rut)}</Text>
                    <Text style={styles.dato} selectable>{`${l.datos.banco} · ${nombreTipoCuenta(l.datos.tipo_cuenta)}`}</Text>
                    <Text style={styles.dato} selectable>{porPagar ? `Termina en ${String(l.datos.numero_cuenta).slice(-4)}` : l.datos.numero_cuenta}</Text>
                    <Text style={styles.dato} selectable>{l.datos.correo}</Text>
                  </View>
                ) : null}
                {porPagar && !l.cuenta_confirmada ? (
                  <View style={{ marginTop: 12 }}>
                    <NoticeCard tone="warning">{l.datos
                      ? 'Esta cuenta no está confirmada. Llama al recinto y confírmala en «Cuentas» antes de transferir.'
                      : 'El recinto no ha puesto su cuenta. Este pago espera hasta que la ponga y la confirmes.'}</NoticeCard>
                  </View>
                ) : null}
                {sePuede && porPagar && l.cuenta_confirmada ? (
                  <>
                    <Text style={[styles.ayuda, { marginTop: 12 }]}>Antes de ir al banco toca «Voy a transferir»: fija esta cuenta y este monto, aunque el recinto cambie algo después.</Text>
                    <Button label="Voy a transferir" style={{ marginTop: 12 }} loading={enviando === 'empezar'} disabled={!!enviando}
                      onPress={() => hacer('empezar', () => empezarPago(l), 'Cuenta y monto fijos. Ya puedes transferir.')} />
                  </>
                ) : null}
                {l.cuenta_cambio ? (
                  <View style={{ marginTop: 12 }}>
                    <NoticeCard tone="warning">El recinto cambió su cuenta después de que empezaste. Si ya transferiste a esta, anota la operación. Si no, toca «No transferí».</NoticeCard>
                  </View>
                ) : null}
                {sePuede && transfiriendo ? (
                  <>
                    <Button label="Copiar datos y monto" icon={Share2} variant="secondary" style={{ marginTop: 14 }} onPress={copiar} />
                    <View style={{ marginTop: 16 }}>
                      <FieldLabel>Número de operación del banco</FieldLabel>
                      <TextField value={operacion} onChangeText={setOperacion} maxLength={40} autoCapitalize="characters"
                        placeholder="Sale en el comprobante" accessibilityLabel="Número de operación del banco" />
                    </View>
                    <View style={{ marginTop: 14 }}>
                      <FieldLabel>Día de la transferencia</FieldLabel>
                      <View style={styles.dias}>
                        {moverDia(dia, -1) > l.hasta ? <IconButton icon={ChevronLeft} onPress={() => setDia(moverDia(dia, -1))} accessibilityLabel="Día anterior" /> : <View style={{ width: 44 }} />}
                        <Text style={styles.dia}>{dia === hoy ? `Hoy, ${fechaBreve(dia).toLowerCase()}` : fechaBreve(dia)}</Text>
                        {dia < hoy ? <IconButton icon={ChevronRight} onPress={() => setDia(moverDia(dia, 1))} accessibilityLabel="Día siguiente" /> : <View style={{ width: 44 }} />}
                      </View>
                    </View>
                    <Button label="Marcar como pagada" style={{ marginTop: 14 }} loading={enviando === 'marcar'}
                      disabled={operacion.trim().length < 3 || !!enviando} onPress={pedirMarcar} />
                    <Button label="No transferí" variant="secondary" style={{ marginTop: 10 }} loading={enviando === 'soltar'} disabled={!!enviando} onPress={pedirSoltar} />
                  </>
                ) : null}
                {mensaje && !mensaje.enReservas ? <View style={{ marginTop: 12 }}><NoticeCard tone={mensaje.tono}>{mensaje.texto}</NoticeCard></View> : null}
              </Card>
            ) : null}

            <TituloDeSeccion>{contarReservas(l.reservas)}</TituloDeSeccion>
            <Card>
              {l.lineas.length ? <LineasDePago lineas={l.lineas} onLinea={error ? undefined : (x) => { setMensaje(null); setReserva(x); }} />
                : <Text style={styles.ayuda}>No queda nada pendiente.</Text>}
              {liquidacionId ? <TotalesDePago base={l.base} descuento={l.descuento} neto={l.neto} etiqueta={pagada ? 'Transferido' : undefined} /> : null}
            </Card>
            {mensaje?.enReservas ? <NoticeCard tone={mensaje.tono}>{mensaje.texto}</NoticeCard> : null}
            <Text style={styles.ayuda}>Toca una reserva para {pagada || transfiriendo ? '' : 'retenerla o '}anularla.</Text>
          </>
        ) : null}
      </MarcoDePagos>
      <HojaDeReserva reserva={reserva} pagada={pagada || transfiriendo} transfiriendo={transfiriendo} onCerrar={() => setReserva(null)}
        onHecho={(texto) => { setReserva(null); setMensaje({ tono: 'success', texto, enReservas: true }); cargar(); }} />
      {dialogo}
    </>
  );
}

const styles = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titulo: { flex: 1, fontFamily: F.bold, fontSize: 15, color: C.textPrimary },
  monto: { fontFamily: F.extraBold, fontSize: 28, color: C.textPrimary, marginTop: 8 },
  dias: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dia: { fontFamily: F.bold, fontSize: 15, color: C.textPrimary },
  ayuda: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary, marginTop: 3 },
  dato: { fontFamily: F.semiBold, fontSize: 13.5, color: C.textPrimary },
});

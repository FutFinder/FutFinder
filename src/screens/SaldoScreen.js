import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Wallet, Info, Clock } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { IconButton, Card, NoticeCard, Button, SectionLabel } from '../components/reservas/ui';
import { getMiBalance } from '../services/reservas';
import { estadoPasarela, cargaEnCurso } from '../services/pagos';
import { MOTIVO_SIN_CARGA, MOTIVO_CARGA_EN_PAUSA, MOTIVO_CARGA_SIN_COMPROBAR } from '../utils/saldo';
import { formatCLP } from '../services/reservasRules';
import { cargaEnCursoVisible } from '../utils/cargaSaldo';

/**
 * Mi saldo: cuánto hay y de dónde salió cada peso.
 *
 * NO VIVE EN RESERVAS AUNQUE HOY SOLO SE USE AHÍ. El pago entre capitanes
 * también exige Balance, así que cuando un desafío de clubes ofrezca
 * reservar la cancha el saldo va a importar fuera del vertical. Por eso la
 * casa es Perfil y Reservas tiene un acceso directo: el saldo es de la
 * persona, no de un flujo.
 *
 * EL NÚMERO SIN LA LISTA NO SIRVE. A quien le cobraron su parte de un
 * partido, «$91.000» no le dice nada; «−$9.000 · Cancha 1 · Baby» sí. Por
 * eso la pantalla es el saldo Y su historial, no un dato suelto.
 *
 * «CARGAR SALDO» SE ENCIENDE SÓLO SI HAY CON QUÉ COBRAR. Se pregunta por la
 * pasarela al abrir la pantalla: sin credenciales, o con los cobros en
 * pausa, el botón se ve apagado y dice por qué, en vez de llevar a una
 * pantalla que no puede cobrar. La carga misma (migración 219) la hace la
 * Edge Function `cargar-saldo`; el saldo lo suma el servidor, nunca esta
 * pantalla.
 *
 * UN SALDO QUE NO SE PUDO LEER NO ES CERO. Decir «$0» cuando en realidad no
 * pudimos preguntar es afirmar algo falso sobre la plata de alguien — y ya
 * pasó una vez, cuando `Number(objeto)` daba NaN y se mostraba cero con la
 * cuenta llena.
 */
export default function SaldoScreen({ navigation }) {
  const [balance, setBalance] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState(null);
  // null = todavía no se sabe. Se pregunta por la pasarela ANTES de ofrecer
  // el botón encendido, igual que en el resumen de una reserva.
  const [pasarela, setPasarela] = useState(null);
  const [pasarelaSinComprobar, setPasarelaSinComprobar] = useState(false);
  // Una carga con tarjeta que quedó a medias: quien salió de «Cargar saldo»
  // antes de que el banco confirmara la ve acá y la puede retomar.
  const [enCurso, setEnCurso] = useState(null);
  const vivo = useRef(true);

  const cargar = useCallback(async () => {
    // El medio de pago se pregunta aparte: si tarda, sólo espera el botón de
    // cargar. Antes escondía el saldo entero detrás del giro.
    estadoPasarela().then((estado) => {
      if (!vivo.current) return;
      setPasarela(estado.data);
      setPasarelaSinComprobar(!estado.data);
    });
    const [{ data, error: err }, pendiente] = await Promise.all([getMiBalance(), cargaEnCurso()]);
    if (!vivo.current) return;
    setEnCurso(cargaEnCursoVisible(pendiente.data));
    setBalance(data);
    setError(data ? null : (err?.message || 'No pudimos leer tu saldo.'));
    setCargando(false);
    setRefrescando(false);
  }, []);

  // Al enfocar y no sólo al montar: al volver de «Cargar saldo» el número y
  // los movimientos tienen que ser los nuevos (auditoría 2026-12-20, D1).
  useFocusEffect(useCallback(() => {
    vivo.current = true;
    cargar();
    return () => { vivo.current = false; };
  }, [cargar]));

  const refrescar = () => { setRefrescando(true); cargar(); };

  // Encendido sólo con pasarela conectada y sin pausa. Sin saberlo (la red
  // falló) se deja quieto diciéndolo, en vez de afirmar que no hay medio de pago.
  const puedeCargar = pasarela?.configurada === true && pasarela?.pausada !== true;
  const motivoSinCarga = puedeCargar ? null
    : pasarelaSinComprobar ? MOTIVO_CARGA_SIN_COMPROBAR
      : !pasarela ? null // todavía no contesta
      : pasarela.pausada ? MOTIVO_CARGA_EN_PAUSA
        : MOTIVO_SIN_CARGA;

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Mi saldo</Text>
      </View>

      {cargando ? (
        <View style={styles.center}><ActivityIndicator color={C.green} /></View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refrescando} onRefresh={refrescar} tintColor={C.green} />
          }
        >
          <Card>
            <View style={styles.montoFila}>
              <Wallet color={C.green} size={20} strokeWidth={2.2} />
              <Text style={styles.montoK}>Disponible</Text>
            </View>
            <Text style={styles.monto}>
              {balance ? formatCLP(balance.saldo) : '—'}
            </Text>
            <Text style={styles.montoNota}>
              Se usa para pagar tus reservas. Si cancelas, la devolución vuelve acá.
            </Text>
          </Card>

          {error ? <NoticeCard tone="warning">{error}</NoticeCard> : null}

          {enCurso ? (
            <Card>
              <View style={styles.montoFila}>
                <Clock color={C.textSecondary} size={18} strokeWidth={2.2} />
                <Text style={styles.titulo}>
                  {enCurso.monto ? `Carga de ${formatCLP(enCurso.monto)} en proceso` : 'Tienes una carga en proceso'}
                </Text>
              </View>
              <Text style={styles.montoNota}>
                Todavía no tenemos la confirmación del banco. Si el pago salió, se suma solo a tu saldo.
              </Text>
              <View style={{ marginTop: 12 }}>
                <Button
                  label="Ver cómo va"
                  variant="secondary"
                  onPress={() => navigation.navigate('CargarSaldo', {
                    pagoId: enCurso.id,
                    ...(enCurso.reservaId ? { reservaId: enCurso.reservaId } : {}),
                  })}
                />
              </View>
            </Card>
          ) : null}

          <View>
            <Button
              label="Cargar saldo"
              variant={puedeCargar ? 'primary' : 'secondary'}
              disabled={!puedeCargar}
              onPress={() => navigation.navigate('CargarSaldo')}
            />
            {motivoSinCarga ? <Text style={styles.motivo}>{motivoSinCarga}</Text> : null}
          </View>

          {balance ? (
            <>
              <SectionLabel>Movimientos</SectionLabel>
              {balance.movimientos.length === 0 ? (
                <NoticeCard tone="info" icon={Info}>
                  Todavía no hay movimientos. Acá va a aparecer cada carga y cada parte que pagues.
                </NoticeCard>
              ) : (
                <Card padded={false} style={{ paddingVertical: 4 }}>
                  {balance.movimientos.map((m) => (
                    <View key={m.id} style={styles.fila}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.titulo}>{m.titulo}</Text>
                        {m.detalle ? (
                          <Text style={styles.detalle} numberOfLines={1}>{m.detalle}</Text>
                        ) : null}
                        <Text style={styles.cuando}>{m.cuandoTexto}</Text>
                      </View>
                      <Text style={[styles.movMonto, m.entra ? styles.entra : styles.sale]}>
                        {m.entra ? '+' : '−'}{formatCLP(Math.abs(m.monto))}
                      </Text>
                    </View>
                  ))}
                </Card>
              )}
              {balance.hayMas ? (
                <Text style={styles.motivo}>
                  Mostrando los últimos {balance.movimientos.length} de {balance.totalMovimientos}.
                </Text>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },

  scroll: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },

  montoFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  montoK: { fontFamily: F.bold, fontSize: 12.5, color: C.textSecondary, letterSpacing: 0.3 },
  monto: { fontFamily: F.extraBold, fontSize: 34, color: C.textPrimary, letterSpacing: -0.8, marginTop: 8 },
  montoNota: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18, marginTop: 8 },

  motivo: { fontFamily: F.medium, fontSize: 12, color: C.textMuted, lineHeight: 17, marginTop: 8, paddingHorizontal: 2 },

  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  titulo: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  detalle: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 3 },
  cuando: { fontFamily: F.medium, fontSize: 11, color: C.textMuted, marginTop: 3 },
  movMonto: { fontFamily: F.extraBold, fontSize: 15 },
  entra: { color: C.green },
  sale: { color: C.textPrimary },
});

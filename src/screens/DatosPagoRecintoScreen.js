import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Check, ChevronDown } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Button, Chip, NoticeCard, Sheet } from '../components/reservas/ui';
import { Skeleton, FieldLabel, TextField, MoneyBreakdown } from '../components/reservas/recintoUi';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { datosDePago, guardarDatosDePago, aceptarMandato } from '../services/pagosRecinto';
import {
  BANCOS, TIPOS_DE_CUENTA, formatearRut, nombreTipoCuenta, problemasDeDatosPago, textoEstadoPago,
} from '../utils/datosDePago';
import { fechaLarga } from '../utils/recintoPantallas';

const VACIO = { rut: '', razonSocial: '', correo: '', banco: '', tipoCuenta: '', numeroCuenta: '' };

const aFormulario = (d) => (d ? {
  rut: formatearRut(d.rut), razonSocial: d.razon_social, correo: d.correo,
  banco: d.banco, tipoCuenta: d.tipo_cuenta, numeroCuenta: d.numero_cuenta,
} : VACIO);

/**
 * Datos de pago del recinto: la cuenta donde se le transfiere y el acuerdo
 * que autoriza a FutFinder a cobrar por él. Sólo para el dueño.
 *
 * SI LA LECTURA FALLA NO SE MUESTRA EL FORMULARIO: uno vacío se leería como
 * «todavía no tengo cuenta», y guardarlo reemplazaría la que ya estaba.
 */
export default function DatosPagoRecintoScreen({ navigation, route }) {
  const complejoId = route?.params?.complejoId;
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [dosPasos, setDosPasos] = useState(false);
  // `null` = no se está editando. Vive aparte de `info` para que recargar al
  // volver a la pantalla no pise lo que se está escribiendo.
  const [form, setForm] = useState(null);
  const [intento, setIntento] = useState(false);
  const [bancos, setBancos] = useState(false);
  const [enviando, setEnviando] = useState(null); // 'datos' | 'mandato'
  const [errorAccion, setErrorAccion] = useState(null);
  const [aviso, setAviso] = useState(null);
  const ocupado = useRef(false);
  const scroll = useRef(null);
  const { confirmar, dialogo } = useConfirmacion();

  const cargar = useCallback(async () => {
    const { data, error: e } = await datosDePago(complejoId);
    if (e) {
      setDosPasos(!!e.pideDosPasos);
      setError(e.pideDosPasos ? null : e.message);
      if (e.pideDosPasos) setInfo(null);
      return false;
    }
    setDosPasos(false);
    setError(null);
    setInfo(data);
    return true;
  }, [complejoId]);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  const datos = info?.datos || null;
  const editando = !!form || (!!info && !datos);
  const f = form || VACIO;
  const poner = (campo) => (v) => { setErrorAccion(null); setForm({ ...f, [campo]: v }); };
  const problemas = problemasDeDatosPago(f);
  const ver = (campo) => (intento ? problemas[campo] : null);
  const sucio = !!form && JSON.stringify(form) !== JSON.stringify(aFormulario(datos));
  useConfirmarSalida({ navigation, sucio, confirmar });

  // Al guardar, el formulario se cierra y la página se acorta: sin subir, la
  // confirmación queda arriba, fuera de la vista.
  const avisar = (texto) => {
    setAviso(texto);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  const guardar = async () => {
    if (ocupado.current) return;
    setIntento(true);
    setErrorAccion(null);
    if (Object.keys(problemas).length) {
      setErrorAccion('Revisa los campos marcados.');
      return;
    }
    ocupado.current = true;
    setEnviando('datos');
    const { data, error: e } = await guardarDatosDePago(complejoId, f);
    // Lo de antes ya no vale: si no se puede releer, se ofrece reintentar en
    // vez de mostrar la cuenta vieja o un formulario vacío.
    if (!e && !(await cargar())) setInfo(null);
    ocupado.current = false;
    setEnviando(null);
    if (e) {
      if (e.pideDosPasos) setDosPasos(true);
      else setErrorAccion(e.message);
      return;
    }
    setForm(null);
    setIntento(false);
    avisar(data.cambio ? 'Guardamos tus datos. Te llamaremos para confirmar la cuenta.' : 'Datos guardados.');
  };

  const cambiar = () => {
    setAviso(null);
    const abrir = () => { setIntento(false); setErrorAccion(null); setForm(aFormulario(datos)); };
    if (!datos.cuenta_confirmada) { abrir(); return; }
    confirmar('¿Cambiar tus datos de pago?',
      info.obligatorio
        ? 'Si cambias la cuenta, dejas de recibir pagos y reservas nuevas hasta que te llamemos para confirmarla. Las reservas ya confirmadas siguen en pie.'
        : 'Si cambias la cuenta, los pagos se detienen hasta que te llamemos para confirmar la nueva.',
      abrir, { confirmar: 'Cambiar', cancelar: 'Dejar como está', tono: 'positivo' });
  };

  const aceptar = async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando('mandato');
    setErrorAccion(null);
    const { error: e } = await aceptarMandato(complejoId, info.mandato.version);
    // Lo de antes ya no vale: si no se puede releer, se ofrece reintentar en
    // vez de mostrar la cuenta vieja o un formulario vacío.
    if (!e && !(await cargar())) setInfo(null);
    ocupado.current = false;
    setEnviando(null);
    if (e) {
      if (e.pideDosPasos) setDosPasos(true);
      else setErrorAccion(e.message);
      return;
    }
    avisar('Aceptaste el acuerdo de pagos.');
  };

  const estado = textoEstadoPago(info);

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Datos de pago</Text>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroll} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} /> : null}

          {!dosPasos && aviso ? <NoticeCard tone="success">{aviso}</NoticeCard> : null}

          {!dosPasos && error && !info ? (
            <>
              <NoticeCard tone="warning">{error}</NoticeCard>
              <Button label="Reintentar" variant="secondary" onPress={cargar} />
            </>
          ) : null}

          {!dosPasos && !info && !error ? (
            <Card><Skeleton height={18} width="60%" /><Skeleton height={12} width="85%" style={{ marginTop: 12 }} /></Card>
          ) : null}

          {!dosPasos && info ? (
            <>
              {error ? <NoticeCard tone="warning">{`No pudimos actualizar esta pantalla. ${error}`}</NoticeCard> : null}
              {estado ? (
                <Card>
                  <Text style={[styles.titulo, estado.tono === 'success' && { color: C.green }, estado.tono === 'warning' && { color: C.textAmber }]}>
                    {estado.titulo}
                  </Text>
                  <Text style={styles.texto}>{estado.cuerpo}</Text>
                </Card>
              ) : null}

              <Card>
                <Text style={styles.titulo}>Tu cuenta</Text>
                {!editando ? (
                  <>
                    <Dato etiqueta="Titular" valor={datos.razon_social} />
                    <Dato etiqueta="RUT" valor={formatearRut(datos.rut)} />
                    <Dato etiqueta="Banco" valor={datos.banco} />
                    <Dato etiqueta="Tipo" valor={nombreTipoCuenta(datos.tipo_cuenta)} />
                    <Dato etiqueta="Número" valor={datos.numero_cuenta} />
                    <Dato etiqueta="Correo de facturación" valor={datos.correo} />
                    {datos.telefono_pagos ? <Dato etiqueta="Teléfono de pagos" valor={datos.telefono_pagos} /> : null}
                    {datos.telefono_pagos ? (
                      <Text style={styles.ayuda}>A ese número te llamamos para confirmar la cuenta. Para cambiarlo, escríbenos.</Text>
                    ) : null}
                    <Button label="Cambiar" variant="secondary" onPress={cambiar} style={{ marginTop: 16 }} />
                  </>
                ) : (
                  <View style={{ gap: 15, marginTop: 12 }}>
                    <Text style={styles.ayuda}>La cuenta debe estar a nombre del mismo RUT.</Text>
                    <Campo etiqueta="RUT del titular" error={ver('rut')}>
                      <TextField value={f.rut} onChangeText={(v) => poner('rut')(formatearRut(v))} placeholder="76.543.210-3" maxLength={14}
                        error={!!ver('rut')} accessibilityLabel="RUT del titular" />
                    </Campo>
                    <Campo etiqueta="Nombre o razón social" error={ver('razonSocial')}>
                      <TextField value={f.razonSocial} onChangeText={poner('razonSocial')} placeholder="Como aparece en el banco" maxLength={120}
                        error={!!ver('razonSocial')} accessibilityLabel="Nombre o razón social" />
                    </Campo>
                    <Campo etiqueta="Banco" error={ver('banco')}>
                      <Pressable onPress={() => setBancos(true)} accessibilityRole="button" accessibilityLabel={f.banco ? `Banco: ${f.banco}` : 'Elegir banco'}
                        style={({ pressed }) => [styles.selector, !!ver('banco') && { borderColor: C.red }, pressed && { opacity: 0.85 }]}>
                        <Text style={[styles.selectorTexto, !f.banco && { color: C.textSecondary }]}>{f.banco || 'Elige tu banco'}</Text>
                        <ChevronDown color={C.textSecondary} size={18} />
                      </Pressable>
                    </Campo>
                    <Campo etiqueta="Tipo de cuenta" error={ver('tipoCuenta')}>
                      <View style={styles.chips}>
                        {TIPOS_DE_CUENTA.map((t) => (
                          <Chip key={t.clave} label={t.nombre} active={f.tipoCuenta === t.clave} onPress={() => poner('tipoCuenta')(t.clave)} />
                        ))}
                      </View>
                    </Campo>
                    <Campo etiqueta="Número de cuenta" error={ver('numeroCuenta')}>
                      <TextField value={f.numeroCuenta} onChangeText={poner('numeroCuenta')} keyboardType="number-pad" placeholder="Sólo números" maxLength={30}
                        error={!!ver('numeroCuenta')} accessibilityLabel="Número de cuenta" />
                    </Campo>
                    <Campo etiqueta="Correo de facturación" error={ver('correo')}>
                      <TextField value={f.correo} onChangeText={poner('correo')} keyboardType="email-address" autoCapitalize="none" placeholder="correo@turecinto.cl" maxLength={160}
                        error={!!ver('correo')} accessibilityLabel="Correo de facturación" />
                    </Campo>
                    {errorAccion && enviando !== 'mandato' ? <Text style={styles.error} accessibilityRole="alert">{errorAccion}</Text> : null}
                    <Button label="Guardar datos" onPress={guardar} loading={enviando === 'datos'} disabled={!!enviando} />
                    {datos ? <Button label="Cancelar" variant="secondary" disabled={!!enviando} onPress={() => { setForm(null); setErrorAccion(null); }} /> : null}
                  </View>
                )}
              </Card>

              <Card>
                <Text style={styles.titulo}>Cuánto recibes</Text>
                <View style={{ marginTop: 12 }}>
                  <MoneyBreakdown
                    lineas={[{ etiqueta: 'Ejemplo: una cancha', monto: info.ejemplo.precio }]}
                    descuento={info.ejemplo.descuento}
                    neto={info.ejemplo.neto}
                    nota="El descuento es el costo de la pasarela de pago, con IVA incluido. FutFinder no te cobra comisión: su cargo por servicio lo paga el jugador."
                  />
                </View>
              </Card>

              <Card>
                <Text style={styles.titulo}>Acuerdo de pagos</Text>
                {info.mandato_nuevo && !info.mandato.aceptado_at ? (
                  <Text style={styles.ayuda}>Rige desde el {fechaLarga(info.mandato.exigible_desde).toLowerCase()}.</Text>
                ) : null}
                {String(info.mandato.texto).split('\n\n').map((p) => <Text key={p.slice(0, 24)} style={styles.parrafo}>{p}</Text>)}
                {info.mandato.aceptado_at ? (
                  <View style={styles.aceptado}>
                    <Check color={C.green} size={17} strokeWidth={2.4} />
                    <Text style={styles.aceptadoTexto}>Aceptado</Text>
                  </View>
                ) : (
                  <>
                    {errorAccion && !editando ? <Text style={styles.error} accessibilityRole="alert">{errorAccion}</Text> : null}
                    {!info.datos ? <Text style={styles.ayuda}>Primero agrega tu cuenta, más arriba: el acuerdo queda a nombre de su titular.</Text> : null}
                    <Button label="Acepto el acuerdo de pagos" onPress={aceptar} loading={enviando === 'mandato'} disabled={!!enviando || !info.datos} style={{ marginTop: 16 }} />
                  </>
                )}
              </Card>
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <Sheet visible={bancos} onClose={() => setBancos(false)} title="Tu banco">
        <ScrollView style={{ maxHeight: 420 }}>
          {BANCOS.map((b) => (
            <Pressable key={b} onPress={() => { poner('banco')(b); setBancos(false); }} accessibilityRole="button"
              accessibilityState={{ selected: f.banco === b }} style={({ pressed }) => [styles.opcion, pressed && { opacity: 0.8 }]}>
              <Text style={[styles.opcionTexto, f.banco === b && { color: C.green }]}>{b}</Text>
              {f.banco === b ? <Check color={C.green} size={17} strokeWidth={2.4} /> : null}
            </Pressable>
          ))}
          <Text style={[styles.ayuda, { paddingBottom: 12 }]}>¿No está el tuyo? Escríbenos desde «Reportar un problema», en Ajustes.</Text>
        </ScrollView>
      </Sheet>
      {dialogo}
    </SafeAreaView>
  );
}

function Campo({ etiqueta, error, children }) {
  return (
    <View>
      <FieldLabel>{etiqueta}</FieldLabel>
      {children}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function Dato({ etiqueta, valor }) {
  return (
    <View style={styles.dato}>
      <Text style={styles.datoEtiqueta}>{etiqueta}</Text>
      <Text style={styles.datoValor} selectable>{valor}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12 },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 48, gap: 16 },
  titulo: { fontFamily: F.bold, fontSize: 16, color: C.textPrimary },
  texto: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, color: C.textSecondary, marginTop: 7 },
  parrafo: { fontFamily: F.medium, fontSize: 13, lineHeight: 20, color: C.textSecondary, marginTop: 11 },
  ayuda: { fontFamily: F.medium, fontSize: 12, lineHeight: 17.5, color: C.textSecondary, marginTop: 9 },
  error: { fontFamily: F.semiBold, fontSize: 12.5, color: C.red, marginTop: 7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  selector: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, marginTop: 8,
    paddingHorizontal: 14, borderRadius: R.cardSm, borderWidth: 1, borderColor: C.border, backgroundColor: C.surfaceAlt,
  },
  selectorTexto: { fontFamily: F.medium, fontSize: 14.5, color: C.textPrimary },
  opcion: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 46, borderBottomWidth: 1, borderBottomColor: C.border },
  opcionTexto: { fontFamily: F.semiBold, fontSize: 14.5, color: C.textPrimary },
  dato: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, marginTop: 11 },
  datoEtiqueta: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary },
  datoValor: { flex: 1, textAlign: 'right', fontFamily: F.semiBold, fontSize: 13.5, color: C.textPrimary },
  aceptado: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16 },
  aceptadoTexto: { fontFamily: F.bold, fontSize: 14, color: C.green },
});

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  Linking,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';
import { ArrowLeft, ShieldCheck, ShieldAlert } from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';

import Banner from '../components/Banner';
import { Card, IconButton, Button } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import {
  desactivar,
  iniciarActivacion,
  confirmarActivacion,
  miRequisitoMfa,
  misFactoresTotp,
} from '../services/mfa';
import { MFA_AYUDA, claveEnGrupos, codigoCompleto, normalizarCodigo, xmlDelQr } from '../services/mfaPolicy';

/**
 * Activar o desactivar la verificación en dos pasos (app de autenticación).
 *
 * Es opcional para todos y obligatoria para el personal (moderadores y
 * administradores de recinto) cuando se encienda la bandera del servidor
 * (migración 167): en ese caso no se ofrece desactivarla.
 *
 * Cuatro estados: `cargando`, `error` (no se supo si ya está activa: se
 * reintenta, nunca se ofrece «Activar» a ciegas), `inactiva` (con el
 * recorrido de activación) y `activa`. Supabase no trae códigos de recuperación, así que antes de
 * confirmar se avisa qué pasa si se pierde el teléfono.
 */
export default function MfaSetupScreen({ navigation, route }) {
  const [estado, setEstado] = useState('cargando'); // cargando | error | inactiva | activa
  const [factor, setFactor] = useState(null);
  const [requisito, setRequisito] = useState({ es_staff: false, requerida: false, cumple: true });
  const [activacion, setActivacion] = useState(null); // { factorId, qr, secreto, uri }
  const [codigo, setCodigo] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [banner, setBanner] = useState(null);
  const codigoRef = useRef(null);
  // Un estado no alcanza a frenar dos toques en el mismo frame: dos «Activar»
  // seguidos creaban dos factores a medias.
  const ocupadoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  // A medio activar ya existe un factor SIN verificar en el servidor. Salir
  // por la flecha, el gesto o el atrás del sistema lo dejaba ahí: se pregunta
  // y, si se sale, se borra (auditoría de flujos, 2026-12-20, A12).
  const factorAMedias = activacion?.factorId || null;
  const activacionRef = useRef(null);
  activacionRef.current = activacion;
  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: Boolean(factorAMedias),
    confirmar,
    titulo: '¿Salir sin activar?',
    mensaje: 'La verificación en dos pasos no quedará activada. Si ya agregaste FutFinder a tu app de autenticación, puedes borrar esa entrada.',
    textoSalir: 'Salir',
    textoSeguir: 'Seguir activando',
    alDescartar: () => (factorAMedias ? desactivar(factorAMedias) : null),
  });

  // Si llegó desde una pantalla que lo exige, al terminar vuelve a ella.
  const volverA = route?.params?.volverA || null;
  const alTerminar = route?.params?.alTerminar || null;

  const cargar = useCallback(async () => {
    const [{ data: factores, error }, { data: req, error: eReq }] = await Promise.all([misFactoresTotp(), miRequisitoMfa()]);
    // Si no se pudo leer, NO es «inactiva»: mostrar «Activar» ahí dejaba
    // crear un segundo factor encima del que ya estaba activo, o desactivar
    // una que para el personal es obligatoria. Se muestra el error y se
    // reintenta (auditoría de flujos, 2026-12-20).
    if (error || eReq) {
      // A mitad de una activación (volvió de otra pantalla) no se tapa el QR
      // con el error: se sigue con lo que ya estaba.
      if (!activacionRef.current) setEstado('error');
      return;
    }
    setRequisito(req);
    setFactor(factores[0] || null);
    setEstado(factores.length ? 'activa' : 'inactiva');
  }, []);

  const reintentar = () => {
    setBanner(null);
    setEstado('cargando');
    cargar();
  };

  useFocusEffect(
    useCallback(() => {
      cargar();
    }, [cargar])
  );

  useEffect(() => {
    if (activacion) codigoRef.current?.focus();
  }, [activacion]);

  const empezar = async () => {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setBanner(null);
    setTrabajando(true);
    const { data, error } = await iniciarActivacion();
    setTrabajando(false);
    ocupadoRef.current = false;
    if (error) {
      setBanner({ type: 'error', title: 'No pudimos empezar', message: error.message });
      return;
    }
    setCodigo('');
    setActivacion(data);
  };

  const cancelar = async () => {
    if (ocupadoRef.current) return;
    // El factor a medias se borra ya, no recién al volver a empezar: quien
    // cancela y no vuelve lo dejaba para siempre en el servidor. Si el borrado
    // falla, `iniciarActivacion` lo limpia la próxima vez.
    const id = activacion?.factorId;
    setActivacion(null);
    setCodigo('');
    setBanner(null);
    if (id) await desactivar(id);
  };

  const confirmarCodigo = async (valor = codigo) => {
    if (ocupadoRef.current || !activacion) return;
    setBanner(null);
    if (!codigoCompleto(valor)) {
      setBanner({ type: 'error', title: 'Código incompleto', message: 'Ingresa los 6 dígitos que muestra tu app de autenticación.' });
      return;
    }
    ocupadoRef.current = true;
    setTrabajando(true);
    const { error } = await confirmarActivacion({ factorId: activacion.factorId, codigo: valor });
    setTrabajando(false);
    ocupadoRef.current = false;
    if (error) {
      setCodigo('');
      setBanner({ type: 'error', title: 'No pudimos verificar el código', message: error.message });
      codigoRef.current?.focus();
      return;
    }
    setActivacion(null);
    setCodigo('');
    await cargar();
    setBanner({
      type: 'success',
      title: 'Verificación en dos pasos activada',
      message: 'Desde ahora, al iniciar sesión te pediremos el código de tu app de autenticación.',
    });
    if (alTerminar === 'volver' && navigation.canGoBack()) {
      // La pantalla que la pidió sigue debajo, con sus parámetros: se vuelve
      // a ella en vez de abrir otra.
      salirSinPreguntar();
      navigation.goBack();
      return;
    }
    if (volverA) {
      // Ya quedó activada: no hay nada que preguntar al salir.
      salirSinPreguntar();
      navigation.navigate(volverA);
    }
  };

  const quitar = () => {
    if (!factor) return;
    confirmar(
      '¿Desactivar la verificación en dos pasos?',
      'Tu cuenta volverá a protegerse sólo con la contraseña.',
      async () => {
        if (ocupadoRef.current) return;
        ocupadoRef.current = true;
        setTrabajando(true);
        const { error } = await desactivar(factor.id);
        setTrabajando(false);
        ocupadoRef.current = false;
        if (error) {
          setBanner({ type: 'error', title: 'No pudimos desactivarla', message: error.message });
          return;
        }
        setBanner({ type: 'success', title: 'Verificación en dos pasos desactivada' });
        await cargar();
      },
      { confirmar: 'Desactivar' }
    );
  };

  const xml = activacion?.qr ? xmlDelQr(activacion.qr) : null;
  const obligatoria = requisito.requerida;

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text style={styles.headerTitle}>Verificación en dos pasos</Text>
          <View style={{ width: 40 }} />
        </View>

        {banner ? <Banner {...banner} onClose={() => setBanner(null)} /> : null}

        {estado === 'cargando' ? (
          <ActivityIndicator color={C.green} style={{ marginTop: 48 }} />
        ) : null}

        {estado === 'error' ? (
          <Card style={{ marginTop: 18 }}>
            <View style={styles.estadoRow}>
              <ShieldAlert color={C.amber} size={28} strokeWidth={2} />
              <View style={{ flex: 1 }}>
                <Text style={styles.estadoTitulo}>No pudimos cargar tu verificación</Text>
                <Text style={styles.texto}>
                  Revisa tu conexión e inténtalo de nuevo. Mientras tanto no cambiamos nada de tu cuenta.
                </Text>
              </View>
            </View>
            <View style={{ marginTop: 14 }}>
              <Button label="Reintentar" variant="secondary" onPress={reintentar} />
            </View>
          </Card>
        ) : null}

        {estado === 'activa' ? (
          <>
            <Card style={{ marginTop: 18 }}>
              <View style={styles.estadoRow}>
                <ShieldCheck color={C.green} size={28} strokeWidth={2} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.estadoTitulo}>Está activada</Text>
                  <Text style={styles.texto}>
                    Al iniciar sesión te pedimos, además de la contraseña, el código de 6 dígitos de tu app de autenticación.
                  </Text>
                </View>
              </View>
            </Card>
            {obligatoria ? (
              <Text style={styles.nota}>
                Es obligatoria para tu cuenta porque administras un recinto o moderas, así que no se puede desactivar.
              </Text>
            ) : (
              <View style={{ marginTop: 18 }}>
                <Button label="Desactivar" variant="secondary" onPress={quitar} loading={trabajando} />
              </View>
            )}
          </>
        ) : null}

        {estado === 'inactiva' && !activacion ? (
          <>
            {obligatoria && !requisito.cumple ? (
              <Card style={{ marginTop: 18 }}>
                <View style={styles.estadoRow}>
                  <ShieldAlert color={C.amber} size={28} strokeWidth={2} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.estadoTitulo}>Tu cuenta la necesita</Text>
                    <Text style={styles.texto}>
                      Administras un recinto o moderas en FutFinder, así que para entrar a esas secciones tienes que activar la verificación en dos pasos.
                    </Text>
                  </View>
                </View>
              </Card>
            ) : null}
            <Card style={{ marginTop: 18 }}>
              <Text style={styles.estadoTitulo}>Protege tu cuenta con un segundo paso</Text>
              <Text style={styles.texto}>
                Además de tu contraseña, usarás un código de 6 dígitos que cambia cada 30 segundos y sólo muestra tu teléfono. Si alguien descubre tu contraseña, igual no podrá entrar.
              </Text>
              <Text style={[styles.texto, { marginTop: 10 }]}>
                Necesitas una app de autenticación, como Google Authenticator, Microsoft Authenticator o Authy.
              </Text>
            </Card>
            <View style={{ marginTop: 18 }}>
              <Button label="Activar" onPress={empezar} loading={trabajando} />
            </View>
          </>
        ) : null}

        {estado === 'inactiva' && activacion ? (
          <>
            <Card style={{ marginTop: 18 }}>
              <Text style={styles.paso}>Paso 1</Text>
              <Text style={styles.estadoTitulo}>Agrega FutFinder a tu app de autenticación</Text>
              {xml ? (
                <View style={styles.qrWrap} accessibilityLabel="Código QR para tu app de autenticación">
                  <SvgXml xml={xml} width={200} height={200} />
                </View>
              ) : null}
              {Platform.OS !== 'web' && activacion.uri ? (
                <Pressable
                  onPress={() => Linking.openURL(activacion.uri).catch(() => {})}
                  accessibilityRole="button"
                  style={styles.enlaceBtn}
                >
                  <Text style={styles.enlaceTxt}>Abrir en mi app de autenticación</Text>
                </Pressable>
              ) : null}
              <Text style={styles.texto}>
                {xml ? 'Escanea el código QR, o ' : ''}
                escribe esta clave a mano:
              </Text>
              <Text selectable style={styles.clave}>
                {claveEnGrupos(activacion.secreto)}
              </Text>
            </Card>

            <Card style={{ marginTop: 14 }}>
              <Text style={styles.paso}>Paso 2</Text>
              <Text style={styles.estadoTitulo}>Escribe el código que te muestra la app</Text>
              <TextInput
                ref={codigoRef}
                style={styles.codigoInput}
                placeholder="000000"
                placeholderTextColor={C.textMuted}
                value={codigo}
                onChangeText={(t) => {
                  const limpio = normalizarCodigo(t);
                  setCodigo(limpio);
                  if (limpio.length === 6) confirmarCodigo(limpio);
                }}
                keyboardType="number-pad"
                inputMode="numeric"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                accessibilityLabel="Código de 6 dígitos de tu app de autenticación"
              />
            </Card>

            <Text style={styles.nota}>
              {MFA_AYUDA.alActivar}
            </Text>

            <View style={{ marginTop: 18, gap: 10 }}>
              <Button label="Confirmar y activar" onPress={() => confirmarCodigo()} loading={trabajando} />
              <Button label="Cancelar" variant="secondary" onPress={cancelar} disabled={trabajando} />
            </View>
          </>
        ) : null}

        <View style={{ height: 32 }} />
      </ScrollView>
      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingBottom: 24, flexGrow: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  headerTitle: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary, letterSpacing: -0.3 },
  estadoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  estadoTitulo: { fontFamily: F.extraBold, fontSize: 15.5, color: C.textPrimary, marginBottom: 6 },
  texto: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, color: C.textSecondary },
  nota: { fontFamily: F.medium, fontSize: 12, lineHeight: 18, color: C.textMuted, marginTop: 14 },
  paso: { fontFamily: F.extraBold, fontSize: 10.5, letterSpacing: 0.8, color: C.green, textTransform: 'uppercase', marginBottom: 6 },
  qrWrap: {
    alignSelf: 'center', marginVertical: 14, padding: 10, backgroundColor: '#FFFFFF', borderRadius: R.row,
  },
  enlaceBtn: { alignSelf: 'center', paddingVertical: 8, marginBottom: 6 },
  enlaceTxt: { fontFamily: F.extraBold, fontSize: 13, color: C.green },
  clave: {
    fontFamily: F.bold, fontSize: 15, letterSpacing: 1.2, color: C.textPrimary, marginTop: 8,
    padding: 12, borderRadius: R.iconBtn, backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  codigoInput: {
    height: 56, marginTop: 6, paddingHorizontal: 14, borderRadius: R.iconBtn, textAlign: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.bold, fontSize: 24, letterSpacing: 8,
  },
});

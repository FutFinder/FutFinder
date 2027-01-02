import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, ShieldCheck, AlertCircle, CheckCircle2 } from 'lucide-react-native';

import Logo from '../components/Logo';
import Button from '../components/Button';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { APP_VERSION } from '../utils/appVersion';
import {
  verifyEmailOtp,
  resendOtp,
  completeSignUpPassword,
  hayRegistroPendiente,
  abandonSignUp,
  signOut,
  getCurrentProfile,
} from '../services/auth';
import { isSessionUsable } from '../services/authPolicy';
import { necesitaSegundoPaso, nivelDesdeSesion } from '../services/mfaPolicy';
import { notify } from '../utils/notify';
import { guardarFechaNacimiento, getOnboardingState } from '../services/profile';
import { isSupabaseConfigured } from '../services/supabase';
import { useAuth } from '../contexts/AuthContext';
import { saveRememberedAccount } from '../utils/rememberedAccount';
import { rutasTrasEntrar } from '../utils/routing';
import { leerDatosParaVerificar, olvidarDatosParaVerificar } from '../utils/datosParaVerificar';
import {
  ESPERA_REENVIO,
  MENSAJES_ALTA,
  formatoEspera,
  avisoDeEnvio,
  siguientePasoDelAlta,
  repartirCodigo,
} from '../utils/altaPorCorreo';

const CODE_LENGTH = 6;

export default function VerificationScreen({ navigation, route }) {
  const { consumePendingDestination } = useAuth();
  // El correo y la fecha llegan en memoria (utils/datosParaVerificar.js), no
  // como parámetros: en web estos quedaban en la URL. Los parámetros quedan
  // sólo de respaldo.
  const [datos] = useState(() => leerDatosParaVerificar() || {});
  const email = datos.email || route?.params?.email || '';
  // La fecha de nacimiento que se pidió al crear la cuenta (pantalla
  // "Crear cuenta") no se pudo guardar todavía porque, hasta este punto,
  // no había sesión: `registrar_fecha_nacimiento` la necesita. Viene desde
  // RegisterScreen y se aplica acá, justo después de verificar.
  const fechaNacimiento = datos.fechaNacimiento;
  // Desde «Crear cuenta» la cuenta todavía no tiene contraseña; desde «Iniciar
  // sesión» sí. Sólo en el primer caso tiene sentido pedir que cree una si la
  // que escribió ya no está en memoria.
  const esRegistro = Boolean(datos.registro || route?.params?.registro) || fechaNacimiento != null;

  const [digits, setDigits] = useState(Array(CODE_LENGTH).fill(''));
  const [error, setError] = useState(() => avisoDeEnvio(datos.envio));
  const [aviso, setAviso] = useState(null);
  const [seconds, setSeconds] = useState(() => (datos.envio ? datos.envio.esperar || 0 : ESPERA_REENVIO));
  const [loading, setLoading] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  // Con el código aceptado ya hay sesión y ese código no sirve otra vez: lo
  // que quede por hacer (contraseña, edad) se reintenta sin volver a pedirlo.
  const [verificado, setVerificado] = useState(false);
  const progreso = useRef({ passwordFijada: false, edadGuardada: false });
  const inputs = useRef([]);
  // `verificado` en ref para el `beforeRemove`, que se registra una sola vez.
  const verificadoRef = useRef(false);
  verificadoRef.current = verificado;
  // Puesto justo antes de salir hacia adelante (alta terminada): esa salida
  // no es un abandono y no cierra la sesión.
  const terminadoRef = useRef(false);

  // Salir sin terminar —la flecha, el atrás del teléfono, el gesto de iOS o el
  // del navegador— descarta el registro a medias y borra la contraseña que
  // esperaba en memoria. Si el código ya se había aceptado hay una sesión
  // abierta: se cierra, para no dejar a nadie adentro a medias. Antes sólo la
  // flecha lo hacía.
  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (terminadoRef.current) return;
      abandonSignUp();
      olvidarDatosParaVerificar();
      if (!verificadoRef.current) return;
      e.preventDefault();
      terminadoRef.current = true;
      signOut().finally(() => navigation.dispatch(e.data.action));
    });
  }, [navigation]);

  // Alta terminada: sin retorno. «Atrás» ya no puede volver a un código
  // consumido ni al formulario de registro lleno.
  const entrar = async () => {
    terminadoRef.current = true;
    olvidarDatosParaVerificar();
    // La «cuenta guardada» se anota recién acá, con el correo verificado y el
    // @ que de verdad quedó (el servidor le suma un número si estaba tomado).
    if (isSupabaseConfigured) {
      const perfil = await getCurrentProfile();
      await saveRememberedAccount({ email, username: perfil?.username });
    }
    // Quien ya tenía el alta completa (entró por Iniciar sesión con el correo
    // sin confirmar) no repite «¿Dónde juegas?»: va al Inicio, o al link que
    // abrió antes de entrar. Lo mismo que decide Splash (utils/routing.js).
    const listo = isSupabaseConfigured ? await getOnboardingState() : false;
    if (listo === true) {
      navigation.reset(rutasTrasEntrar(consumePendingDestination()));
      return;
    }
    navigation.reset({ index: 0, routes: [{ name: 'LocationPermission' }] });
  };

  useEffect(() => {
    if (seconds <= 0) return;
    const t = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const handleChange = (val, idx) => {
    setError(null);
    const { casillas, foco } = repartirCodigo(digits, idx, val, CODE_LENGTH);
    setDigits(casillas);
    if (foco !== idx) inputs.current[foco]?.focus();
  };

  // Con el sexto dígito se verifica solo: tocar «Verificar código» después de
  // escribir el código completo era un paso de más. Sólo al pasar de
  // incompleto a completo, para no reintentar en bucle un código equivocado.
  const codigoCompleto = digits.every((d) => d !== '');
  const yaEnviado = useRef(false);
  useEffect(() => {
    if (!codigoCompleto) {
      yaEnviado.current = false;
      return;
    }
    if (yaEnviado.current || verificado) return;
    yaEnviado.current = true;
    handleVerify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigoCompleto]);

  const handleKey = (e, idx) => {
    if (e.nativeEvent.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputs.current[idx - 1]?.focus();
    }
  };

  // Hace, de a uno, lo que falta después de verificar. Cada fallo se muestra
  // y deja el botón en «Reintentar», que vuelve a entrar acá y retoma desde
  // el paso que falló (ver utils/altaPorCorreo.js).
  const terminarAlta = async () => {
    setError(null);
    setAviso(null);
    setLoading(true);
    for (;;) {
      const paso = siguientePasoDelAlta({
        esRegistro,
        fechaNacimiento,
        hayPasswordPendiente: hayRegistroPendiente(email),
        ...progreso.current,
      });

      if (paso === 'password') {
        const resultado = await completeSignUpPassword({ email });
        if (resultado.applied) {
          progreso.current.passwordFijada = true;
          continue;
        }
        // Rechazada por débil: ya no está en memoria y reintentar con la
        // misma no sirve. El paso siguiente será pedirle otra.
        if (resultado.rechazada) {
          progreso.current.passwordRechazada = true;
          continue;
        }
        setLoading(false);
        setError(MENSAJES_ALTA.passwordNoGuardada(resultado.error?.message));
        return;
      }

      if (paso === 'edad') {
        const resultado = await guardarFechaNacimiento(fechaNacimiento);
        // La cuenta ya existía (con otra fecha, o con una edad que no calza) y
        // alguien usó «Crear cuenta» con su correo. El código del correo prueba
        // que es suyo, así que entra con ella; antes quedaba en «Revisa tu
        // conexión y toca Reintentar», que fallaba siempre.
        if (resultado.cuentaPrevia || ['ya_registrada', 'no_calza'].includes(resultado.error?.code)) {
          progreso.current.edadGuardada = true;
          // La contraseña ya se cambió en el paso anterior: callarlo dejaba a
          // la persona sin poder entrar después con la que recordaba.
          notify(
            'Ya tenías una cuenta con este correo',
            progreso.current.passwordFijada
              ? 'Entraste con ella. Tu contraseña ahora es la que acabas de escribir.'
              : 'Entraste con ella.'
          );
          continue;
        }
        if (resultado.error) {
          setLoading(false);
          setError(resultado.error.code === 'fuera_de_rango' ? resultado.error.message : MENSAJES_ALTA.edadNoGuardada);
          return;
        }
        progreso.current.edadGuardada = true;
        continue;
      }

      setLoading(false);
      if (paso === 'crearPassword') {
        // Sigue el alta en otra pantalla: no es un abandono.
        terminadoRef.current = true;
        olvidarDatosParaVerificar();
        navigation.replace('RecuperarContrasena', {
          crearPassword: true,
          rechazada: Boolean(progreso.current.passwordRechazada),
        });
        return;
      }
      await entrar();
      return;
    }
  };

  const handleVerify = async () => {
    if (loading) return;
    if (verificado) {
      await terminarAlta();
      return;
    }

    const code = digits.join('');
    if (code.length < CODE_LENGTH) {
      setError('Ingresa los 6 dígitos');
      return;
    }

    // Modo demo: si Supabase no está configurado, aceptamos 472000. No hay
    // perfil donde guardar la edad.
    if (!isSupabaseConfigured) {
      if (code !== '472000') {
        setError('Código incorrecto. Inténtalo de nuevo');
        return;
      }
      await entrar();
      return;
    }

    setAviso(null);
    setLoading(true);
    const { error: err, session } = await verifyEmailOtp({ email, token: code });

    if (err) {
      setLoading(false);
      setError(err.message || 'Código incorrecto. Inténtalo de nuevo');
      return;
    }

    // Sin sesión no se avanza: el código lo valida Supabase, no esta pantalla.
    if (!isSessionUsable(session)) {
      setLoading(false);
      setError('Código incorrecto. Inténtalo de nuevo');
      return;
    }

    // La cuenta ya existía y tiene dos pasos: sin su código no se le puede
    // cambiar nada. Se sigue en Login, que lo pide y entra con ella; no es un
    // abandono, así que la sesión a medias se conserva.
    if (necesitaSegundoPaso(nivelDesdeSesion(session))) {
      terminadoRef.current = true;
      abandonSignUp();
      olvidarDatosParaVerificar();
      navigation.reset({ index: 0, routes: [{ name: 'Login', params: { cuentaPrevia: true } }] });
      return;
    }

    // Recién ahora, con el correo demostrado, la cuenta recibe su contraseña
    // y su fecha de nacimiento.
    setVerificado(true);
    await terminarAlta();
  };

  const handleResend = async () => {
    if (reenviando) return;
    setError(null);
    setAviso(null);
    const limpiar = () => {
      setSeconds(ESPERA_REENVIO);
      setDigits(Array(CODE_LENGTH).fill(''));
      inputs.current[0]?.focus();
    };
    if (!isSupabaseConfigured || !email) {
      limpiar();
      return;
    }

    setReenviando(true);
    const { error: err, esperar } = await resendOtp({ email });
    setReenviando(false);

    // Auth no deja pedir otro tan seguido: el reloj se ajusta a lo que falta
    // de verdad y el código anterior sigue sirviendo, así que no se borra.
    if (esperar > 0) {
      setSeconds(esperar);
      setError(MENSAJES_ALTA.esperaParaReenviar(esperar));
      return;
    }
    if (err) {
      setError(err.message || MENSAJES_ALTA.reenvioFallido);
      return;
    }
    limpiar();
    setAviso(MENSAJES_ALTA.reenviado);
  };

  // La limpieza (abandonar el alta, cerrar la sesión a medias) la hace el
  // `beforeRemove` de arriba, igual para la flecha que para el atrás del
  // sistema. Sin historial (se abrió directo), se vuelve a la bienvenida.
  const salir = () => {
    if (navigation.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] });
  };

  const fmt = formatoEspera(seconds);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.root}
    >
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <Pressable
              onPress={salir}
              accessibilityRole="button"
              accessibilityLabel="Volver"
              hitSlop={12}
              style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
            >
              <ArrowLeft color={C.textPrimary} size={22} />
            </Pressable>
            <View style={styles.logoCenter}>
              <Logo size={32} />
            </View>
            <View style={{ width: 40 }} />
          </View>

          <View style={styles.card}>
            <View style={styles.titleRow}>
              <ShieldCheck color={C.green} size={20} />
              <Text style={styles.title}>Verificación de cuenta</Text>
            </View>
            <Text style={styles.subtitle}>
              {email
                ? `Ingresa el código de 6 dígitos enviado a ${email}`
                : 'Ingresa el código de 6 dígitos enviado a tu correo'}
            </Text>

            <View style={styles.codeRow}>
              {digits.map((d, i) => (
                <TextInput
                  key={i}
                  ref={(r) => (inputs.current[i] = r)}
                  style={[
                    styles.codeBox,
                    d && styles.codeBoxFilled,
                    error && styles.codeBoxError,
                  ]}
                  value={d}
                  onChangeText={(v) => handleChange(v, i)}
                  onKeyPress={(e) => handleKey(e, i)}
                  keyboardType="number-pad"
                  // Largo completo, no 1: así cabe el código pegado o el que
                  // autocompleta el teclado, y `handleChange` lo reparte.
                  maxLength={CODE_LENGTH}
                  inputMode="numeric"
                  autoComplete={i === 0 ? 'one-time-code' : 'off'}
                  textContentType={i === 0 ? 'oneTimeCode' : 'none'}
                  editable={!verificado}
                  textAlign="center"
                  selectTextOnFocus
                  accessibilityLabel={`Dígito ${i + 1} de ${CODE_LENGTH}`}
                />
              ))}
            </View>

            <View style={styles.channelRow}>
              {!verificado && (
                <Pressable
                  disabled={seconds > 0 || reenviando}
                  onPress={handleResend}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.resend,
                      seconds === 0 && !reenviando && { color: C.green },
                    ]}
                  >
                    {reenviando
                      ? 'Enviando…'
                      : seconds > 0
                        ? `Reenviar en ${fmt}`
                        : 'Reenviar código'}
                  </Text>
                </Pressable>
              )}
            </View>

            {!verificado ? (
              <Text style={styles.noLlega}>¿No te llega? Revisa Spam o Promociones.</Text>
            ) : null}
            {!verificado && esRegistro ? (
              <Pressable accessibilityRole="button" onPress={salir} hitSlop={8}>
                <Text style={styles.noLlega}>
                  ¿Escribiste mal el correo? <Text style={styles.corregir}>Corrígelo</Text>
                </Text>
              </Pressable>
            ) : null}

            <View style={{ height: 18 }} />

            <Button
              label={
                verificado
                  ? loading ? 'Guardando…' : 'Reintentar'
                  : loading ? 'Verificando…' : 'Verificar código'
              }
              variant="primary"
              onPress={handleVerify}
              loading={loading}
            />

            {error && (
              <View style={styles.errorBox}>
                <AlertCircle color={C.red} size={16} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {aviso && !error && (
              <View style={[styles.errorBox, styles.avisoBox]}>
                <CheckCircle2 color={C.green} size={16} />
                <Text style={[styles.errorText, { color: C.green }]}>{aviso}</Text>
              </View>
            )}

            {!isSupabaseConfigured && (
              <Text style={styles.hint}>
                ⚠️ Faltan las variables de entorno de Supabase: no se puede
                verificar el código. Revisa el archivo .env.
              </Text>
            )}
          </View>

          <Text style={styles.footer}>FutFinder{APP_VERSION ? ` v${APP_VERSION}` : ''} · © {new Date().getFullYear()}</Text>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingBottom: 40, flexGrow: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoCenter: { flex: 1, alignItems: 'center' },
  card: {
    marginTop: 12,
    backgroundColor: C.surfaceAlt,
    borderRadius: R.hero,
    padding: 22,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  title: {
    color: C.textPrimary,
    fontSize: 20,
    fontFamily: F.extraBold,
    letterSpacing: -0.3,
  },
  subtitle: {
    color: C.textSecondary,
    fontSize: 13,
    marginBottom: 22,
  },
  // Las casillas se agrupan al centro: con `space-between`, en una pantalla
  // ancha (web, tablet) quedaban de a una en cada punta, con huecos enormes.
  codeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 18,
  },
  // `textAlign` va en el estilo y no sólo como prop: react-native-web ignora
  // la prop y el dígito quedaba pegado a la izquierda de su casilla.
  codeBox: {
    flex: 1,
    aspectRatio: 1,
    minWidth: 38,
    maxWidth: 56,
    padding: 0,
    textAlign: 'center',
    borderRadius: R.row,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.bg,
    color: C.textPrimary,
    fontSize: 22,
    fontFamily: F.extraBold,
    ...Platform.select({ web: { outlineStyle: 'none' } }),
  },
  codeBoxFilled: { borderColor: C.green },
  codeBoxError: { borderColor: C.red },
  channelRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  noLlega: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.medium, marginTop: 10 },
  corregir: { color: C.green, fontFamily: F.bold },
  resend: { color: C.textSecondary, fontSize: 13, fontFamily: F.medium },
  errorBox: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.redSoft,
    borderRadius: R.row,
    padding: 12,
    borderWidth: 1,
    borderColor: C.red,
  },
  avisoBox: { backgroundColor: C.greenSoft, borderColor: C.greenBorder },
  errorText: { color: C.red, fontSize: 13, fontFamily: F.semiBold, flex: 1 },
  hint: {
    color: C.textMuted,
    fontSize: 11,
    marginTop: 14,
    textAlign: 'center',
  },
  footer: {
    textAlign: 'center',
    color: C.textMuted,
    fontSize: 11,
    marginTop: 24,
    letterSpacing: 0.5,
  },
});

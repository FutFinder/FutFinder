import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react-native';

import FutFinderMark from '../components/FutFinderMark';
import Banner from '../components/Banner';
import { Card, IconButton, Button } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { loginWithEmail, getCurrentProfile, signOut, resendOtp, signInWithGoogle, GOOGLE } from '../services/auth';
import { verificarCodigoDeEntrada } from '../services/mfa';
import { MFA_AYUDA, necesitaSegundoPaso, nivelDesdeSesion, normalizarCodigo, codigoCompleto } from '../services/mfaPolicy';
import { decideAuthDestination, isValidEmail, MENSAJES } from '../services/authPolicy';
import { getOnboardingState } from '../services/profile';
import { isSupabaseConfigured, supabase } from '../services/supabase';
import { useAuth } from '../contexts/AuthContext';
import { getRememberedAccount, saveRememberedAccount } from '../utils/rememberedAccount';
import { guardarCorreoParaRecuperar } from '../utils/correoParaRecuperar';
import { rutasTrasEntrar } from '../utils/routing';
import { guardarDatosParaVerificar } from '../utils/datosParaVerificar';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { useIsFocused } from '@react-navigation/native';
import useGoogleActivo, { useGoogleBloqueadoAqui } from '../utils/useGoogleActivo';

/** La «G» de Google como texto, en la paleta de la app (firma de icono de `Button`). */
function MarcaG({ color, size }) {
  return <Text style={{ fontFamily: F.extraBold, fontSize: size, color }}>G</Text>;
}

function inicialDe(texto) {
  const t = (texto || '').trim();
  return t ? t[0].toUpperCase() : '?';
}

/**
 * Iniciar sesión y registrarse son pantallas separadas (esta y `Register`).
 * Antes eran una sola: un login que fallaba caía a `signUp`, y como Supabase
 * autoconfirma cuando la confirmación de correo está desactivada, cualquier
 * correo inventado entraba a la app creando una cuenta real de paso. Ahora el
 * login solo inicia sesión, y solo se navega a una ruta privada si Supabase
 * devolvió una sesión usable.
 */
export default function LoginScreen({ navigation, route }) {
  // Sólo con Google encendido en Supabase (ver useGoogleActivo).
  const googleActivo = useGoogleActivo();
  const googleBloqueado = useGoogleBloqueadoAqui();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  // Viene de «Crear cuenta» con un correo que ya tenía cuenta y dos pasos.
  const [banner, setBanner] = useState(() => (route?.params?.cuentaPrevia ? {
    type: 'info',
    title: 'Ya tenías una cuenta con este correo',
    message: 'Ingresa el código de tu app de autenticación para entrar con ella. Tu contraseña no cambió.',
  } : null));
  const [remembered, setRemembered] = useState(null);
  // Segundo paso: quien activó la verificación en dos pasos presenta el código
  // de su app de autenticación después de la contraseña.
  const [paso, setPaso] = useState('credenciales'); // 'credenciales' | 'codigo'
  const [codigo, setCodigo] = useState('');
  const [verificando, setVerificando] = useState(false);
  const { consumePendingDestination, mfaPendiente, hayDestinoPendiente } = useAuth();
  // Llegó por un enlace compartido (un partido, un club) y en este equipo no
  // hay cuenta guardada: lo más probable es que no tenga cuenta. Antes lo
  // recibía «Qué bueno verte de vuelta» con «Regístrate» chico al pie.
  // «Ya tengo cuenta» desde la vista pública manda `porEnlace: false`: quien
  // dice que tiene cuenta no tiene por qué ver «crea tu cuenta».
  const [porEnlace] = useState(() => String(route?.params?.porEnlace) !== 'false' && !!hayDestinoPendiente?.());
  const passwordRef = useRef(null);
  const codigoRef = useRef(null);
  const pasoRef = useRef(paso);
  pasoRef.current = paso;
  const verificandoRef = useRef(verificando);
  verificandoRef.current = verificando;
  const { confirmar, dialogo } = useConfirmacion();
  // Sólo a la vista: si otra pantalla de más arriba (la verificación, la
  // recuperación) termina con un `reset`, este Login tapado no pregunta.
  const enfocada = useIsFocused();

  // Salir con datos escritos pregunta antes (el correo que ya venía de la
  // cuenta guardada no cuenta como escrito). Y salir en el paso del código
  // de dos pasos cierra la sesión: la contraseña ya abrió una sesión `aal1`
  // que, sin el código, quedaba viva a medias.
  const salida = useConfirmarSalida({
    navigation,
    confirmar,
    sucio: enfocada && paso === 'credenciales'
      && (password !== '' || (identifier.trim() !== '' && identifier.trim() !== (remembered?.email || ''))),
    titulo: '¿Salir sin iniciar sesión?',
    mensaje: 'Se borra lo que escribiste.',
    textoSalir: 'Salir',
    textoSeguir: 'Seguir aquí',
    alIntentarSalir: (e) => {
      // Tapado, quien me saca es otra pantalla (la recuperación termina con
      // un `reset`): esa salida no es un abandono y no cierra la sesión.
      if (!navigation.isFocused?.()) return false;
      if (pasoRef.current !== 'codigo') return false;
      salida.salirSinPreguntar();
      signOut().finally(() => navigation.dispatch(e.data.action));
      return true;
    },
  });

  const irAVerificar = async (email) => {
    // La pantalla dice «te enviamos un código»: hay que mandarlo de verdad.
    // Si no salió (muy seguido, sin red), la verificación lo dice al abrir.
    const envio = await resendOtp({ email }).catch(() => ({ error: true, esperar: 0 }));
    guardarDatosParaVerificar({ email, envio });
    navigation.navigate('Verification');
  };

  // Una sesión que entró sólo con la contraseña y todavía debe el código (se
  // cerró la app a mitad de camino, o el guard nos mandó acá): se sigue desde
  // el código, no se vuelve a pedir la contraseña. Y si esa sesión a medias
  // desaparece (se cerró desde la recuperación), se vuelve al principio. Salvo
  // mientras se verifica: ahí `mfaPendiente` se apaga porque ya se entra.
  useEffect(() => {
    if (verificandoRef.current) return;
    setPaso(mfaPendiente ? 'codigo' : 'credenciales');
    if (!mfaPendiente) setCodigo('');
  }, [mfaPendiente]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const acc = await getRememberedAccount();
      if (!cancelled && acc) {
        setRemembered(acc);
        setIdentifier(acc.email);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const showBanner = (type, title, message = '') => setBanner({ type, title, message });

  // «Continuar con Google» (sólo web, ver services/auth.js). La guarda del
  // doble toque es un ref: el estado no alcanza a bloquear dos toques en el
  // mismo frame. Sin error, la página ya se fue a Google y el botón queda
  // cargando; si la persona vuelve con «atrás», el navegador puede restaurar
  // la página congelada (bfcache), así que `pageshow` lo suelta.
  const googleRef = useRef(false);
  const [conGoogle, setConGoogle] = useState(false);
  useEffect(() => {
    if (!GOOGLE.disponible || typeof window === 'undefined' || !window.addEventListener) return undefined;
    const soltar = (e) => { if (e.persisted) { googleRef.current = false; setConGoogle(false); } };
    window.addEventListener('pageshow', soltar);
    return () => window.removeEventListener('pageshow', soltar);
  }, []);
  const handleGoogle = async () => {
    if (googleRef.current) return;
    googleRef.current = true;
    setBanner(null);
    setConGoogle(true);
    // El destino de un enlace compartido ya está en sessionStorage
    // (utils/destinoPendiente.js): sobrevive a la ida y vuelta por Google.
    const { error } = await signInWithGoogle();
    if (error) {
      googleRef.current = false;
      setConGoogle(false);
      showBanner('error', 'No pudimos entrar con Google', error.message);
    }
  };
  const bloqueGoogle = GOOGLE.disponible && googleActivo ? (
    <View style={{ marginTop: 14, gap: 14 }}>
      <View style={styles.separadorRow}>
        <View style={styles.separadorLinea} />
        <Text style={styles.separadorTexto}>o</Text>
        <View style={styles.separadorLinea} />
      </View>
      <Button
        label={GOOGLE.etiqueta}
        icon={MarcaG}
        variant="secondary"
        onPress={handleGoogle}
        loading={conGoogle}
      />
    </View>
  ) : null;

  // El botón sigue ocupado hasta terminar de ENTRAR, no sólo hasta que
  // responde la contraseña: `terminarEntrada` hace tres viajes más a la red y
  // en ese rato un segundo toque iniciaba sesión y navegaba otra vez.
  const entrandoRef = useRef(false);
  const handleLogin = async () => {
    if (entrandoRef.current) return;
    entrandoRef.current = true;
    setLoading(true);
    try {
      await handleLoginSinGuarda();
    } finally {
      entrandoRef.current = false;
      setLoading(false);
    }
  };

  const handleLoginSinGuarda = async () => {
    setBanner(null);

    const email = identifier.trim();
    if (!email || !password) {
      showBanner('error', 'Datos incompletos', 'Ingresa tu correo y tu contraseña.');
      return;
    }
    if (!email.includes('@')) {
      showBanner('error', 'Correo inválido', 'Revisa el correo: le falta el @.');
      return;
    }

    const result = await loginWithEmail({ email, password });

    // Cuenta creada o sin confirmar todavía → código de verificación. Va antes
    // del error: el correo sin confirmar trae las dos cosas.
    if (result.needsVerification) {
      await irAVerificar(result.email || email);
      return;
    }

    if (result.error) {
      // La cuenta queda sin contraseña hasta ingresar el código del alta: quien
      // lo dejó a medias y vuelve por acá ve «incorrectos» sin saber por qué.
      const msg = result.error.message || MENSAJES.inesperado;
      showBanner(
        'error',
        'No pudimos iniciar sesión',
        msg === MENSAJES.credencialesInvalidas
          ? `${msg}. Si creaste tu cuenta y no ingresaste el código del correo, vuelve a «Crear cuenta» con el mismo correo.`
          : msg
      );
      return;
    }

    // Con la verificación en dos pasos activada, la contraseña sola no entra:
    // falta el código. (La sesión ya existe, pero `AuthContext` no la da por
    // autenticada hasta que suba a `aal2`.)
    if (necesitaSegundoPaso(nivelDesdeSesion(result.session))) {
      setCodigo('');
      setPaso('codigo');
      return;
    }

    await terminarEntrada({ session: result.session, email: result.email || email });
  };

  const terminarEntrada = async ({ session, email }) => {
    const done = await getOnboardingState();
    const destino = decideAuthDestination({ session, onboardingDone: done });

    if (destino === 'verify-email') {
      await irAVerificar(email);
      return;
    }

    // Sin sesión usable no se entra, pase lo que pase.
    if (destino === 'login') {
      showBanner('error', 'No pudimos iniciar sesión', MENSAJES.credencialesInvalidas);
      return;
    }

    const profile = await getCurrentProfile();
    await saveRememberedAccount({ email, username: profile?.username || (remembered?.email === email ? remembered.username : null) });

    // Ya adentro: sin retorno. Con `navigate` «atrás» volvía a este Login
    // con la sesión abierta.
    salida.salirSinPreguntar();
    if (destino === 'onboarding') {
      navigation.reset({ index: 0, routes: [{ name: 'LocationPermission' }] });
      return;
    }

    // Si el guard nos mandó acá desde una ruta privada, volvemos a ella
    // en vez de caer siempre en el Home.
    navigation.reset(rutasTrasEntrar(consumePendingDestination()));
  };

  const handleCodigo = async (valor = codigo) => {
    if (verificando) return;
    setBanner(null);
    if (!codigoCompleto(valor)) {
      showBanner('error', 'Código incompleto', 'Ingresa los 6 dígitos que muestra tu app de autenticación.');
      return;
    }
    setVerificando(true);
    const { error } = await verificarCodigoDeEntrada({ codigo: valor });
    if (error) {
      setVerificando(false);
      setCodigo('');
      showBanner('error', 'No pudimos verificar el código', error.message);
      codigoRef.current?.focus();
      return;
    }
    // La sesión ya subió a `aal2`; se sigue como después de una contraseña.
    const { data } = await supabase.auth.getSession();
    setVerificando(false);
    await terminarEntrada({
      session: data?.session,
      email: data?.session?.user?.email || identifier.trim(),
    });
  };

  // Sin historial (la guarda dejó Login como única pantalla) la flecha no
  // puede quedar muerta: lleva a la bienvenida. El `reset` pasa por el
  // `beforeRemove` de `useConfirmarSalida`, igual que el `goBack`: en el paso
  // del código cierra la sesión a medias, y con datos escritos pregunta.
  const volver = () => {
    if (navigation.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] });
  };

  const handleOtraCuenta = async () => {
    await signOut();
    setCodigo('');
    setPassword('');
    setBanner(null);
    setPaso('credenciales');
  };

  // Lleva al flujo con código de 6 dígitos (RecuperarContrasenaScreen). Antes
  // mandaba un enlace que la app no sabía abrir y quien olvidaba la
  // contraseña quedaba fuera de su cuenta.
  const handleForgotPassword = () => {
    const email = identifier.trim();
    guardarCorreoParaRecuperar(isValidEmail(email) ? email : '');
    navigation.navigate('RecuperarContrasena');
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <IconButton icon={ArrowLeft} onPress={volver} accessibilityLabel="Volver" />
            <View style={styles.brandRow}>
              <FutFinderMark size={22} color={C.green} />
              <Text style={styles.brandText}>Fut<Text style={{ color: C.green }}>Finder</Text></Text>
            </View>
            <View style={{ width: 40 }} />
          </View>

          {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

          {paso === 'codigo' ? (
            <>
              <Text style={styles.title}>Verifica que{'\n'}eres tú</Text>
              <Text style={styles.codigoAyuda}>
                Abre tu app de autenticación e ingresa el código de 6 dígitos de FutFinder.
              </Text>
              <Card style={{ marginTop: 20 }}>
                <Text style={styles.fieldLabel}>Código de verificación</Text>
                <TextInput
                  ref={codigoRef}
                  style={[styles.input, styles.codigoInput]}
                  placeholder="000000"
                  placeholderTextColor={C.textMuted}
                  value={codigo}
                  onChangeText={(t) => {
                    const limpio = normalizarCodigo(t);
                    setCodigo(limpio);
                    if (limpio.length === 6) handleCodigo(limpio);
                  }}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  accessibilityLabel="Código de 6 dígitos de tu app de autenticación"
                />
              </Card>
              <View style={{ marginTop: 22, gap: 10 }}>
                <Button
                  label={verificando ? 'Verificando…' : 'Verificar'}
                  onPress={() => handleCodigo()}
                  loading={verificando}
                />
                <View style={styles.footerRow}>
                  <Text style={styles.footerLink} onPress={handleOtraCuenta}>Usar otra cuenta</Text>
                </View>
                <Text style={styles.codigoAyudaChica}>
                  {MFA_AYUDA.alEntrar}
                </Text>
              </View>
            </>
          ) : (
          <>
          {porEnlace && !remembered ? (
            <>
              <Text style={styles.title}>Te compartieron{'\n'}algo en FutFinder</Text>
              <Text style={styles.codigoAyuda}>
                Para verlo, crea tu cuenta (es gratis) o entra si ya tienes una. Después te llevamos directo.
              </Text>
              <Button
                label="Crear cuenta"
                onPress={() => navigation.navigate('Register')}
                style={{ marginTop: 16 }}
              />
              {bloqueGoogle}
            </>
          ) : (
            <Text style={styles.title}>Qué bueno verte{'\n'}de vuelta</Text>
          )}

          {remembered && (
            <Pressable
              onPress={() => {
                setIdentifier(remembered.email);
                // No guardamos la contraseña (ver rememberedAccount.js), así
                // que un toque no puede entrar solo: deja el correo listo y
                // el foco en la contraseña para que sea un solo campo más.
                passwordRef.current?.focus();
              }}
              style={styles.rememberedRow}
              accessibilityRole="button"
              accessibilityLabel={`Usar la cuenta guardada ${remembered.email}`}
            >
              <View style={styles.rememberedAvatar}>
                <Text style={styles.rememberedAvatarText}>{inicialDe(remembered.username || remembered.email)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rememberedName} numberOfLines={1}>
                  {remembered.username ? `@${remembered.username}` : remembered.email}
                </Text>
                <Text style={styles.rememberedEmail} numberOfLines={1}>{remembered.email}</Text>
              </View>
              <View style={styles.rememberedBadge}>
                <Text style={styles.rememberedBadgeText}>GUARDADA</Text>
              </View>
            </Pressable>
          )}

          <Card style={{ marginTop: remembered ? 11 : 20 }}>
            <Text style={styles.fieldLabel}>Correo electrónico</Text>
            <TextInput
              style={styles.input}
              placeholder="tu@correo.cl"
              placeholderTextColor={C.textMuted}
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />

            <View style={styles.passwordLabelRow}>
              <Text style={styles.fieldLabel}>Contraseña</Text>
              <Text
                style={styles.forgotLink}
                onPress={handleForgotPassword}
              >
                ¿La olvidaste?
              </Text>
            </View>
            <View style={styles.passwordRow}>
              <TextInput
                ref={passwordRef}
                style={styles.passwordInput}
                placeholder="Tu contraseña"
                placeholderTextColor={C.textMuted}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={handleLogin}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Ocultar la contraseña' : 'Mostrar la contraseña'} onPress={() => setShowPassword((v) => !v)} hitSlop={8}>
                {showPassword ? (
                  <EyeOff color={C.textMuted} size={18} strokeWidth={1.8} />
                ) : (
                  <Eye color={C.textMuted} size={18} strokeWidth={1.8} />
                )}
              </Pressable>
            </View>

            {/* Esta app siempre mantiene la sesión abierta entre usos
                (`persistSession: true` en services/supabase.js) — no hay
                una vía para cerrarla "salvo esta vez", así que el control
                es sólo un texto: con forma de casilla, parecía que se podía tocar. */}
            <View style={styles.keepSessionRow}>
              <Text style={styles.keepSessionText}>Tu sesión queda abierta en este dispositivo.</Text>
            </View>
          </Card>

          <View style={{ marginTop: 22, gap: 10 }}>
            <Button
              label={loading ? 'Ingresando…' : 'Iniciar sesión'}
              onPress={handleLogin}
              loading={loading}
              // Por un enlace, el botón principal es «Crear cuenta»: dos verdes
              // iguales no dicen cuál es el camino.
              variant={porEnlace && !remembered ? 'secondary' : 'primary'}
            />
            {porEnlace && !remembered ? null : bloqueGoogle}
            {googleBloqueado ? (
              <Text style={styles.keepSessionText}>
                ¿Creaste tu cuenta con Google? Abre FutFinder en Safari o Chrome: Google no deja
                entrar desde el navegador de esta app.
              </Text>
            ) : null}
            <View style={styles.footerRow}>
              <Text style={styles.footerText}>¿Aún no tienes cuenta?</Text>
              <Text style={styles.footerLink} onPress={() => navigation.navigate('Register')}> Regístrate</Text>
            </View>
          </View>

          </>
          )}

          {!isSupabaseConfigured && (
            <Text style={styles.demoHint}>
              ⚠️ Faltan las variables de entorno de Supabase, así que no se
              puede iniciar sesión. Revisa el archivo .env.
            </Text>
          )}

          <View style={{ height: 24 }} />
        </ScrollView>
      </SafeAreaView>
      {dialogo}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 24, flexGrow: 1 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brandText: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary, letterSpacing: -0.4 },

  title: { fontFamily: F.extraBold, fontSize: 27, lineHeight: 32, color: C.textPrimary, letterSpacing: -0.6, marginTop: 18 },

  rememberedRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: R.row,
    paddingHorizontal: 14, paddingVertical: 13, marginTop: 20,
  },
  rememberedAvatar: {
    width: 42, height: 42, borderRadius: 14, flexShrink: 0,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
    alignItems: 'center', justifyContent: 'center',
  },
  rememberedAvatarText: { fontFamily: F.extraBold, fontSize: 15, color: C.textSecondary },
  rememberedName: { fontFamily: F.extraBold, fontSize: 14, color: C.textPrimary },
  rememberedEmail: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, marginTop: 3 },
  rememberedBadge: {
    height: 24, paddingHorizontal: 9, borderRadius: 999, flexShrink: 0,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  rememberedBadgeText: { fontFamily: F.extraBold, fontSize: 9.5, letterSpacing: 0.6, color: C.green },

  fieldLabel: { fontFamily: F.bold, color: C.textSecondary, fontSize: 12 },
  input: {
    height: 48, marginTop: 9, paddingHorizontal: 14, borderRadius: R.iconBtn,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5,
  },
  passwordLabelRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 15 },
  forgotLink: { fontFamily: F.bold, fontSize: 11.5, color: C.green },
  passwordRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, marginTop: 9,
    paddingHorizontal: 14, borderRadius: R.iconBtn, backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  passwordInput: { flex: 1, minWidth: 0, height: '100%', color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5 },

  keepSessionRow: { flexDirection: 'row', alignItems: 'center', gap: 11, marginTop: 16 },
  keepSessionText: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textSecondary },

  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  footerText: { fontFamily: F.semiBold, fontSize: 13, color: C.textSecondary },
  footerLink: { fontFamily: F.extraBold, fontSize: 13, color: C.textPrimary },

  separadorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  separadorLinea: { flex: 1, height: 1, backgroundColor: C.border },
  separadorTexto: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textMuted },
  codigoAyuda: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, color: C.textSecondary, marginTop: 12 },
  codigoAyudaChica: { fontFamily: F.medium, fontSize: 11.5, lineHeight: 17, color: C.textMuted, textAlign: 'center', marginTop: 6 },
  codigoInput: { fontSize: 24, letterSpacing: 8, textAlign: 'center', height: 56 },

  demoHint: { fontFamily: F.medium, fontSize: 11, lineHeight: 16, color: C.textMuted, textAlign: 'center', marginTop: 18 },
});

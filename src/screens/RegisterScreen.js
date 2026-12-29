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
import { ArrowLeft, Eye, EyeOff, Check } from 'lucide-react-native';

import FutFinderMark from '../components/FutFinderMark';
import Banner from '../components/Banner';
import { Card, IconButton, Button } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { registerWithEmail, signInWithGoogle, GOOGLE } from '../services/auth';
import CampoFechaNacimiento, { FECHA_VACIA } from '../components/CampoFechaNacimiento';
import { correoSugerido } from '../utils/correoParecido';
import { validarFechaNacimiento, usernameDesdeNombre } from '../utils/fechaNacimiento';
import {
  passwordStrength,
  validarPassword,
  PISTA_PASSWORD,
} from '../utils/passwordStrength';
import { isSupabaseConfigured } from '../services/supabase';
import { useIsFocused } from '@react-navigation/native';
import { guardarDatosParaVerificar } from '../utils/datosParaVerificar';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import useGoogleActivo from '../utils/useGoogleActivo';


/** La «G» de Google como texto, en la paleta de la app (firma de icono de `Button`). */
function MarcaG({ color, size }) {
  return <Text style={{ fontFamily: F.extraBold, fontSize: size, color }}>G</Text>;
}

function FieldLabel({ children, style }) {
  return <Text style={[styles.fieldLabel, style]}>{children}</Text>;
}

export default function RegisterScreen({ navigation }) {
  // Sólo con Google encendido en Supabase (ver useGoogleActivo).
  const googleActivo = useGoogleActivo();
  const [nombre, setNombre] = useState('');
  const [nacimiento, setNacimiento] = useState(FECHA_VACIA);
  const [email, setEmail] = useState('');
  // Recién al salir del campo: «gmail.co» es un paso normal hacia «gmail.com».
  const [escribiendoCorreo, setEscribiendoCorreo] = useState(false);
  const sugerido = escribiendoCorreo ? null : correoSugerido(email);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState(null);


  // Salir con el formulario a medias pregunta antes de borrarlo.
  // Sólo mientras está a la vista: cuando el alta termina, la verificación
  // limpia la pila con `reset` y esta pantalla (ya tapada) no debe preguntar.
  const { confirmar, dialogo } = useConfirmacion();
  const enfocada = useIsFocused();
  useConfirmarSalida({
    navigation,
    confirmar,
    sucio: enfocada && Boolean(nombre.trim() || nacimiento.dd || nacimiento.mm || nacimiento.yyyy || email.trim() || password),
    titulo: '¿Salir sin crear tu cuenta?',
    mensaje: 'Si sales ahora, se borra lo que escribiste.',
  });

  // El aviso va arriba del formulario: con la pantalla desplazada quedaba
  // fuera de la vista.
  const scrollRef = useRef(null);
  const showBanner = (type, title, message = '') => {
    setBanner({ type, title, message });
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  // «Continuar con Google» (sólo web, ver services/auth.js). Quien entra así
  // no pasa por este formulario: «¿Dónde juegas?» le pide después la fecha de
  // nacimiento y los términos. Guarda de doble toque con ref; `pageshow`
  // suelta el botón si el navegador restaura la página al volver con «atrás».
  const googleRef = useRef(false);
  const [conGoogle, setConGoogle] = useState(false);
  useEffect(() => {
    if (!GOOGLE.disponible || typeof window === 'undefined' || !window.addEventListener) return undefined;
    const soltar = (e) => { if (e.persisted) { googleRef.current = false; setConGoogle(false); } };
    window.addEventListener('pageshow', soltar);
    return () => window.removeEventListener('pageshow', soltar);
  }, []);
  const handleGoogle = async () => {
    if (googleRef.current || enviandoRef.current) return;
    googleRef.current = true;
    setBanner(null);
    setConGoogle(true);
    const { error } = await signInWithGoogle();
    if (error) {
      googleRef.current = false;
      setConGoogle(false);
      showBanner('error', 'No pudimos entrar con Google', error.message);
    }
  };

  // Abierta directo (web, /registro) no hay historial y la flecha quedaba
  // muerta: lleva a la bienvenida. El `reset` también pasa por la pregunta
  // de «¿Salir sin crear tu cuenta?» si hay algo escrito.
  const volver = () => {
    if (navigation.canGoBack?.()) navigation.goBack();
    else navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] });
  };


  const strength = passwordStrength(password);

  // Guarda contra el doble toque: el estado `loading` no alcanza a bloquear
  // dos toques en el mismo frame, y cada uno pediría su propio código.
  const enviandoRef = useRef(false);
  const handleSubmit = async () => {
    if (enviandoRef.current) return;
    setBanner(null);

    const nombreTrim = nombre.trim();
    if (nombreTrim.length < 3) {
      showBanner('error', 'Falta tu nombre', 'Ingresa tu nombre y apellido.');
      return;
    }

    const fechaResult = validarFechaNacimiento(nacimiento.dd, nacimiento.mm, nacimiento.yyyy);
    if (!fechaResult.ok) {
      showBanner('error', 'Revisa tu fecha de nacimiento', fechaResult.reason);
      return;
    }

    const emailTrim = email.trim();
    if (!emailTrim.includes('@')) {
      showBanner('error', 'Correo inválido', 'Ingresa un correo válido.');
      return;
    }

    // Antes de crear nada: si el servidor la va a rechazar, se rechaza acá.
    // Más adelante ya no hay vuelta atrás — la contraseña se fija DESPUÉS de
    // verificar el correo, y para entonces la cuenta ya existe.
    const reglas = validarPassword(password);
    if (!reglas.valid) {
      showBanner('error', 'Revisa tu contraseña', reglas.message);
      return;
    }

    if (!acceptTerms) {
      showBanner('error', 'Falta tu aceptación', 'Acepta los Términos y la Política de Privacidad para continuar.');
      return;
    }

    enviandoRef.current = true;
    setLoading(true);
    // El nombre sugiere el @username inicial (editable en Editar perfil) y se
    // guarda, privado, en los metadatos de la cuenta para saludar con él
    // (utils/saludo.js). No va a `profiles`: ahí lo leería cualquiera.
    const username = usernameDesdeNombre(nombreTrim, emailTrim);
    const result = await registerWithEmail({ email: emailTrim, password, username, nombre: nombreTrim });
    setLoading(false);
    enviandoRef.current = false;

    if (result.error) {
      showBanner('error', 'No pudimos crear tu cuenta', result.error.message || '');
      return;
    }

    // El registro manda un código de 6 dígitos al correo y nunca entrega
    // sesión de inmediato (ver `performSignUp` en services/authPolicy.js):
    // la contraseña recién se fija al verificar ese código
    // (`completeSignUpPassword`). La edad viaja aparte porque hasta entonces
    // no hay sesión con la que escribir en `profiles`. Correo y edad van en
    // memoria y no como parámetros: en web quedaban en la URL.
    guardarDatosParaVerificar({ email: emailTrim, fechaNacimiento: fechaResult.fecha, registro: true });
    navigation.navigate('Verification');
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <IconButton icon={ArrowLeft} onPress={volver} accessibilityLabel="Volver" />
            <View style={styles.brandRow}>
              <FutFinderMark size={22} color={C.green} />
              <Text style={styles.brandText}>Fut<Text style={{ color: C.green }}>Finder</Text></Text>
            </View>
            <View style={{ width: 40 }} />
          </View>

          {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

          <Text style={styles.title}>Crea tu cuenta</Text>
          <Text style={styles.subtitle}>En un minuto estás dentro. Después completas tu perfil de jugador.</Text>

          {/* Google sólo en web (GOOGLE.disponible): en la app no hay vuelta
              configurada, un botón que no funciona lo rechaza Apple (guía
              2.1) y ofrecer Google allá obliga a ofrecer Apple (guía 4.8). */}
          {GOOGLE.disponible && googleActivo ? (
            <View style={{ marginTop: 22, gap: 14 }}>
              <Button
                label={GOOGLE.etiqueta}
                icon={MarcaG}
                variant="secondary"
                onPress={handleGoogle}
                loading={conGoogle}
              />
              <View style={styles.separadorRow}>
                <View style={styles.separadorLinea} />
                <Text style={styles.separadorTexto}>o con tu correo</Text>
                <View style={styles.separadorLinea} />
              </View>
            </View>
          ) : null}
          <View style={styles.espacio} />

          <Card>
            <FieldLabel>Nombre y apellido</FieldLabel>
            <TextInput
              style={styles.input}
              placeholder="Tu Nombre"
              placeholderTextColor={C.textMuted}
              value={nombre}
              onChangeText={setNombre}
              autoCapitalize="words"
            />
            <Text style={styles.strengthHint}>
              {nombre.trim().length >= 3
                ? `Tu @usuario será @${usernameDesdeNombre(nombre.trim(), email.trim())} y lo ven los demás. Si ya está tomado, le sumamos un número. Puedes cambiarlo en Editar perfil.`
                : 'Con él armamos tu @usuario, que ven los demás. Puedes cambiarlo en Editar perfil.'}
            </Text>

            <FieldLabel style={{ marginTop: 15 }}>Fecha de nacimiento</FieldLabel>
            <CampoFechaNacimiento valor={nacimiento} onCambio={setNacimiento} inputStyle={styles.input} />

            <FieldLabel style={{ marginTop: 15 }}>Correo</FieldLabel>
            <TextInput
              style={styles.input}
              placeholder="tu@correo.cl"
              placeholderTextColor={C.textMuted}
              value={email}
              onChangeText={setEmail}
              onFocus={() => setEscribiendoCorreo(true)}
              onBlur={() => setEscribiendoCorreo(false)}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              autoCapitalize="none"
              autoCorrect={false}
            />
            {sugerido ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Usar ${sugerido}`}
                onPress={() => setEmail(sugerido)}
                hitSlop={8}
              >
                <Text style={styles.sugerido}>
                  ¿Quisiste decir <Text style={styles.sugeridoCorreo}>{sugerido}</Text>? Toca para corregirlo.
                </Text>
              </Pressable>
            ) : null}

            <FieldLabel style={{ marginTop: 15 }}>Contraseña</FieldLabel>
            <View style={styles.passwordRow}>
              <TextInput
                style={styles.passwordInput}
                placeholder="Crea tu contraseña"
                placeholderTextColor={C.textMuted}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoComplete="new-password"
                textContentType="newPassword"
              />
              <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Ocultar la contraseña' : 'Mostrar la contraseña'} onPress={() => setShowPassword((v) => !v)} hitSlop={8}>
                {showPassword ? (
                  <EyeOff color={C.textMuted} size={18} strokeWidth={1.8} />
                ) : (
                  <Eye color={C.textMuted} size={18} strokeWidth={1.8} />
                )}
              </Pressable>
            </View>
            <View style={styles.strengthRow}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={[styles.strengthBar, strength > i && styles.strengthBarOn]} />
              ))}
            </View>
            <Text style={styles.strengthHint}>{PISTA_PASSWORD}</Text>
          </Card>

          <Pressable
            onPress={() => setAcceptTerms((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: acceptTerms }}
            style={styles.termsRow}
          >
            <View style={[styles.checkbox, acceptTerms && styles.checkboxOn]}>
              {acceptTerms ? <Check color={C.textOnGreen} size={13} strokeWidth={3} /> : null}
            </View>
            <Text style={styles.termsText}>
              Acepto los{' '}
              <Text style={styles.termsLink} onPress={() => navigation.navigate('Terminos')}>Términos</Text>
              {' '}y la{' '}
              <Text style={styles.termsLink} onPress={() => navigation.navigate('Privacidad')}>Política de Privacidad</Text>
              {' '}de FutFinder.
            </Text>
          </Pressable>

          <View style={{ marginTop: 22, gap: 10 }}>
            <Button
              label={loading ? 'Creando cuenta…' : 'Crear mi cuenta'}
              onPress={handleSubmit}
              loading={loading}
            />
            <View style={styles.footerRow}>
              <Text style={styles.footerText}>¿Ya tienes cuenta?</Text>
              <Text style={styles.footerLink} onPress={() => navigation.navigate('Login', { porEnlace: false })}> Inicia sesión</Text>
            </View>
          </View>

          {!isSupabaseConfigured && (
            <Text style={styles.demoHint}>
              ⚠️ Faltan las variables de entorno de Supabase, así que no se
              puede crear tu cuenta. Revisa el archivo .env.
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
  sugerido: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textAmber, marginTop: 8 },
  sugeridoCorreo: { fontFamily: F.bold, textDecorationLine: 'underline' },
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 24, flexGrow: 1 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brandText: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary, letterSpacing: -0.4 },

  title: { fontFamily: F.extraBold, fontSize: 27, color: C.textPrimary, letterSpacing: -0.6, marginTop: 18 },
  subtitle: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, color: C.textSecondary, marginTop: 9 },

  espacio: { height: 22 },
  separadorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  separadorLinea: { flex: 1, height: 1, backgroundColor: C.border },
  separadorTexto: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textMuted },

  fieldLabel: { fontFamily: F.bold, color: C.textSecondary, fontSize: 12 },
  input: {
    height: 48, marginTop: 9, paddingHorizontal: 14, borderRadius: R.iconBtn,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5,
  },

  passwordRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, marginTop: 9,
    paddingHorizontal: 14, borderRadius: R.iconBtn, backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  passwordInput: { flex: 1, minWidth: 0, height: '100%', color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5 },
  strengthRow: { flexDirection: 'row', gap: 5, marginTop: 11 },
  strengthBar: { flex: 1, height: 4, borderRadius: 999, backgroundColor: '#20261F' },
  strengthBarOn: { backgroundColor: C.green },
  strengthHint: { fontFamily: F.medium, fontSize: 11, lineHeight: 15, color: C.textMuted, marginTop: 8 },

  termsRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 11,
    borderWidth: 1, borderStyle: 'dashed', borderColor: C.dashedBorder, borderRadius: R.row,
    paddingHorizontal: 14, paddingVertical: 13, marginTop: 14,
  },
  checkbox: {
    width: 20, height: 20, borderRadius: 6, flexShrink: 0, marginTop: 1,
    borderWidth: 1.5, borderColor: C.border, alignItems: 'center', justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: C.green, borderColor: C.green },
  termsText: { flex: 1, fontFamily: F.medium, fontSize: 11.5, lineHeight: 17, color: C.textSecondary },
  termsLink: { color: C.green, fontFamily: F.semiBold },

  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  footerText: { fontFamily: F.semiBold, fontSize: 13, color: C.textSecondary },
  footerLink: { fontFamily: F.extraBold, fontSize: 13, color: C.textPrimary },

  demoHint: { fontFamily: F.medium, fontSize: 11, lineHeight: 16, color: C.textMuted, textAlign: 'center', marginTop: 18 },
});

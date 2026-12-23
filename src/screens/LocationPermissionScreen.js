import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPin, ChevronDown, Navigation, CheckCircle2, Check } from 'lucide-react-native';

import Logo from '../components/Logo';
import Button from '../components/Button';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { getCurrentLocation } from '../services/location';
import { saveMyLocation, updateMyProfile, completeOnboarding } from '../services/profile';
import { registrarAceptacionLegal } from '../services/aceptacionLegal';
import { REGIONES, getComunasOfRegion } from '../data/regiones-chile';
import { rutasTrasEntrar } from '../utils/routing';
import { useAuth } from '../contexts/AuthContext';
import { APP_VERSION } from '../utils/appVersion';
import { signOut, miEdadRegistrada } from '../services/auth';
import { validarFechaNacimiento } from '../utils/fechaNacimiento';

/**
 * «¿Dónde juegas?»: el último paso del registro (la ruta conserva su nombre,
 * `LocationPermission`, porque Splash, Login y la recuperación de contraseña
 * mandan acá a quien no terminó el alta).
 *
 * REEMPLAZA TRES PANTALLAS (revisión como jugador nuevo, 2026-12-01):
 *   - El permiso de ubicación decía que la pediríamos siempre, y la app sólo la
 *     pide mientras se usa (`requestForegroundPermissionsAsync`). Ahora es un
 *     botón opcional.
 *   - Los términos se aceptaban dos veces: en la casilla de «Crear cuenta» y
 *     otra vez en una pantalla aparte, con una casilla de avisos que no
 *     guardaba nada. La aceptación se registra acá, sin preguntar de nuevo.
 *   - «¡Todo listo!» era un paso más antes del Inicio.
 *
 * Y AGREGA LO QUE FALTABA: nadie decía dónde juega, y Partidos parte justo
 * en la región del perfil (`filtrosIniciales.js`). Sin región, el Inicio de
 * alguien nuevo decía «Sin partidos en tu radio» sin haber radio.
 *
 * QUIEN ENTRÓ CON GOOGLE (2026-12-23) nunca pasó por «Crear cuenta»: no dio
 * su fecha de nacimiento (`profiles.edad` sigue vacía, y la cuenta exige 14
 * años) ni marcó la casilla de los términos. Si la edad falta, esta pantalla
 * pide las dos cosas, igual que el registro, y guarda la edad antes de dar el
 * alta. Quien se registró por correo ya tiene edad y no ve nada distinto.
 *
 * SI NO SE PUDO GUARDAR, NO SE ENTRA (2026-10-17, ver terminosNoMiente.test):
 * con `onboarding_completed` sin marcar, la persona volvería a este paso cada
 * vez que abra la app sin saber por qué. Se queda acá con el error a la vista.
 */
export default function LocationPermissionScreen({ navigation }) {
  const { consumePendingDestination } = useAuth();
  const [region, setRegion] = useState('');
  const [comuna, setComuna] = useState('');
  const [regionOpen, setRegionOpen] = useState(false);
  const [comunaOpen, setComunaOpen] = useState(false);
  const [ubicacion, setUbicacion] = useState(null); // null | 'activa' | 'negada'
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);

  // ¿Falta la edad? 'cargando' | 'desconocida' (no se pudo leer) | true | false.
  const [pedirEdad, setPedirEdad] = useState('cargando');
  const [dd, setDd] = useState('');
  const [mm, setMm] = useState('');
  const [yyyy, setYyyy] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const mmRef = useRef(null);
  const yyyyRef = useRef(null);

  useEffect(() => {
    let vivo = true;
    miEdadRegistrada().then(({ edad, error: errEdad }) => {
      if (!vivo) return;
      setPedirEdad(errEdad ? 'desconocida' : edad == null);
    }).catch(() => { if (vivo) setPedirEdad('desconocida'); });
    return () => { vivo = false; };
  }, []);

  const comunas = region ? getComunasOfRegion(region) : [];

  // Doble toque: el permiso y el guardado tardan, y un segundo toque pedía
  // el permiso y guardaba la ubicación dos veces.
  const activandoRef = useRef(false);
  const [cerrando, setCerrando] = useState(false);

  // Opcional y sólo mientras se usa la app: sirve para ordenar por distancia.
  const activarUbicacion = async () => {
    if (activandoRef.current) return;
    activandoRef.current = true;
    try {
      await leerYGuardarUbicacion();
    } finally {
      activandoRef.current = false;
    }
  };

  const leerYGuardarUbicacion = async () => {
    try {
      const r = await getCurrentLocation();
      if (r?.ok) {
        await saveMyLocation({ latitud: r.latitude, longitud: r.longitude });
        setUbicacion('activa');
        return;
      }
    } catch (e) {
      // Se trata igual que una negativa.
    }
    setUbicacion('negada');
  };

  const terminar = async () => {
    if (guardando) return;
    setGuardando(true);
    setError(null);

    // Si al abrir no se supo, se pregunta de nuevo antes de dar el alta: sin
    // esto, alguien de Google entraría sin edad tocando rápido.
    let faltaEdad = pedirEdad === true;
    if (pedirEdad === 'cargando' || pedirEdad === 'desconocida') {
      const { edad: edadLeida, error: errLeer } = await miEdadRegistrada().catch((e) => ({ error: e }));
      if (!errLeer) {
        faltaEdad = edadLeida == null;
        setPedirEdad(faltaEdad);
        if (faltaEdad) {
          setGuardando(false);
          setError('Completa tu fecha de nacimiento para entrar.');
          return;
        }
      }
    }
    if (faltaEdad) {
      const fecha = validarFechaNacimiento(dd, mm, yyyy);
      if (!fecha.ok) {
        setGuardando(false);
        setError(fecha.reason);
        return;
      }
      if (!acceptTerms) {
        setGuardando(false);
        setError('Acepta los Términos y la Política de Privacidad para continuar.');
        return;
      }
      const { error: errEdad } = await updateMyProfile({ edad: fecha.edad });
      // 42501 = «Tu edad ya quedó registrada» (migración 186): ya estaba.
      if (errEdad && errEdad.code !== '42501') {
        setGuardando(false);
        setError('No pudimos guardar tu fecha de nacimiento. Revisa tu conexión e inténtalo de nuevo.');
        return;
      }
      setPedirEdad(false);
    }

    if (region) {
      const { error: errZona } = await updateMyProfile({ region, comuna: comuna || null });
      if (errZona) {
        setGuardando(false);
        setError('No pudimos guardar tu zona. Revisa tu conexión e inténtalo de nuevo.');
        return;
      }
    }
    // Los términos se aceptaron en «Crear cuenta» (o en la casilla de arriba,
    // si entró con Google); acá queda la constancia
    // (qué versión y cuándo, migración 181) antes de dar el alta por hecha.
    const { error: errAceptacion } = await registrarAceptacionLegal();
    if (errAceptacion) {
      setGuardando(false);
      setError(errAceptacion.message);
      return;
    }
    const { error: err } = await completeOnboarding();
    setGuardando(false);
    if (err) {
      setError('No pudimos guardar tu aceptación. Revisa tu conexión e inténtalo de nuevo.');
      return;
    }
    // Quien llegó por un link (la invitación a un partido) vuelve a ese link.
    navigation.reset(rutasTrasEntrar(consumePendingDestination()));
  };

  // Esta pantalla no tenía salida: quien entró con la cuenta equivocada (o en
  // un equipo ajeno) quedaba atrapado hasta terminar el alta de otra persona.
  const cerrarSesion = async () => {
    if (cerrando || guardando) return;
    setCerrando(true);
    setError(null);
    const { error: err } = (await signOut()) || {};
    setCerrando(false);
    if (err) {
      setError('No pudimos cerrar tu sesión. Revisa tu conexión e inténtalo de nuevo.');
      return;
    }
    navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] });
  };

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <Logo size={32} />
          </View>

          <View style={styles.card}>
            <View style={styles.titleRow}>
              <MapPin color={C.green} size={20} />
              <Text style={styles.title}>¿Dónde juegas?</Text>
            </View>
            <Text style={styles.subtitle}>
              Te mostramos primero los partidos, canchas y clubes de tu zona. Puedes cambiarla
              cuando quieras en tu perfil.
            </Text>

            <Text style={styles.label}>Región</Text>
            <Pressable
              onPress={() => { setRegionOpen(!regionOpen); setComunaOpen(false); }}
              style={styles.pickerRow}
              accessibilityRole="button"
            >
              <Text style={[styles.pickerText, !region && styles.pickerPlaceholder]} numberOfLines={1}>
                {region || 'Elige tu región'}
              </Text>
              <ChevronDown color={C.textMuted} size={17} />
            </Pressable>
            {regionOpen && (
              <View style={styles.pickerList}>
                <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
                  {REGIONES.map((r) => (
                    <Pressable
                      key={r.nombre}
                      onPress={() => {
                        setRegion(r.nombre);
                        if (!r.comunas.includes(comuna)) setComuna('');
                        setRegionOpen(false);
                        setComunaOpen(true);
                      }}
                      style={[styles.pickerOption, r.nombre === region && styles.pickerOptionActive]}
                    >
                      <Text
                        style={[styles.pickerOptionText, r.nombre === region && styles.pickerOptionTextActive]}
                        numberOfLines={1}
                      >
                        {r.nombre}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}

            <Text style={styles.label}>Comuna</Text>
            <Pressable
              onPress={() => { if (!region) return; setComunaOpen(!comunaOpen); setRegionOpen(false); }}
              style={[styles.pickerRow, !region && { opacity: 0.5 }]}
              accessibilityRole="button"
            >
              <Text style={[styles.pickerText, !comuna && styles.pickerPlaceholder]} numberOfLines={1}>
                {comuna || (region ? 'Elige tu comuna' : 'Primero elige una región')}
              </Text>
              <ChevronDown color={C.textMuted} size={17} />
            </Pressable>
            {comunaOpen && region && (
              <View style={styles.pickerList}>
                <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
                  {comunas.map((c) => (
                    <Pressable
                      key={c}
                      onPress={() => { setComuna(c); setComunaOpen(false); }}
                      style={[styles.pickerOption, c === comuna && styles.pickerOptionActive]}
                    >
                      <Text style={[styles.pickerOptionText, c === comuna && styles.pickerOptionTextActive]}>
                        {c}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}

            {pedirEdad === true ? (
              <>
                <Text style={styles.label}>Fecha de nacimiento</Text>
                <View style={styles.dobRow}>
                  <TextInput
                    style={[styles.input, styles.dobBox]}
                    placeholder="DD"
                    placeholderTextColor={C.textMuted}
                    value={dd}
                    onChangeText={(v) => {
                      const clean = v.replace(/\D/g, '').slice(0, 2);
                      setDd(clean);
                      if (clean.length === 2) mmRef.current?.focus();
                    }}
                    keyboardType="number-pad"
                    maxLength={2}
                    textAlign="center"
                    accessibilityLabel="Día de nacimiento"
                  />
                  <TextInput
                    ref={mmRef}
                    style={[styles.input, styles.dobBox]}
                    placeholder="MM"
                    placeholderTextColor={C.textMuted}
                    value={mm}
                    onChangeText={(v) => {
                      const clean = v.replace(/\D/g, '').slice(0, 2);
                      setMm(clean);
                      if (clean.length === 2) yyyyRef.current?.focus();
                    }}
                    keyboardType="number-pad"
                    maxLength={2}
                    textAlign="center"
                    accessibilityLabel="Mes de nacimiento"
                  />
                  <TextInput
                    ref={yyyyRef}
                    style={[styles.input, styles.dobYear]}
                    placeholder="AAAA"
                    placeholderTextColor={C.textMuted}
                    value={yyyy}
                    onChangeText={(v) => setYyyy(v.replace(/\D/g, '').slice(0, 4))}
                    keyboardType="number-pad"
                    maxLength={4}
                    textAlign="center"
                    accessibilityLabel="Año de nacimiento"
                  />
                </View>
              </>
            ) : null}

            <Pressable
              onPress={activarUbicacion}
              disabled={ubicacion === 'activa'}
              style={({ pressed }) => [styles.ubicacionBtn, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              {ubicacion === 'activa' ? (
                <CheckCircle2 color={C.green} size={18} />
              ) : (
                <Navigation color={C.green} size={18} />
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.ubicacionTitulo}>
                  {ubicacion === 'activa' ? 'Ubicación activada' : 'Usar mi ubicación (opcional)'}
                </Text>
                <Text style={styles.ubicacionTexto}>
                  {ubicacion === 'negada'
                    ? 'No pudimos leerla. Puedes activarla después desde Partidos.'
                    : 'Sólo mientras usas la app, para ordenar por distancia.'}
                </Text>
              </View>
            </Pressable>

            <View style={{ height: 18 }} />

            <Button
              label={guardando ? 'Guardando…' : region ? 'Entrar a FutFinder' : 'Elegir después'}
              variant={region ? 'primary' : 'secondary'}
              onPress={terminar}
              loading={guardando}
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}

            {pedirEdad === true ? (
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
                  <Text style={styles.legalLink} onPress={() => navigation.navigate('Terminos')}>Términos</Text>
                  {' '}y la{' '}
                  <Text style={styles.legalLink} onPress={() => navigation.navigate('Privacidad')}>Política de Privacidad</Text>
                  {' '}de FutFinder.
                </Text>
              </Pressable>
            ) : (
              <Text style={styles.legal}>
                Al entrar quedan registrados los{' '}
                <Text style={styles.legalLink} onPress={() => navigation.navigate('Terminos')}>Términos</Text>
                {' '}y la{' '}
                <Text style={styles.legalLink} onPress={() => navigation.navigate('Privacidad')}>Política de privacidad</Text>
                {' '}que aceptaste al crear tu cuenta.
              </Text>
            )}

            <Text
              style={styles.salir}
              onPress={cerrando || guardando ? undefined : cerrarSesion}
              accessibilityRole="button"
            >
              {cerrando ? 'Cerrando sesión…' : 'No soy yo · Cerrar sesión'}
            </Text>
          </View>

          <Text style={styles.footer}>FutFinder{APP_VERSION ? ` v${APP_VERSION}` : ''} · © 2026</Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingBottom: 40, flexGrow: 1 },
  header: { alignItems: 'center', paddingVertical: 12 },
  card: {
    marginTop: 8,
    backgroundColor: C.surfaceAlt,
    borderRadius: R.hero,
    padding: 22,
    borderWidth: 1.5,
    borderColor: C.green,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  title: { color: C.textPrimary, fontSize: 20, fontFamily: F.extraBold, letterSpacing: -0.3 },
  subtitle: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  label: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold, marginTop: 16 },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, marginTop: 8,
    paddingHorizontal: 14, borderRadius: R.iconBtn, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
  },
  pickerText: { flex: 1, fontFamily: F.bold, color: C.textPrimary, fontSize: 14 },
  pickerPlaceholder: { color: C.textMuted, fontFamily: F.medium },
  pickerList: {
    marginTop: 6, backgroundColor: C.bg, borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, overflow: 'hidden',
  },
  pickerOption: { paddingVertical: 10, paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: C.dividerInner },
  pickerOptionActive: { backgroundColor: C.selectedBg },
  pickerOptionText: { fontFamily: F.medium, color: C.textPrimary, fontSize: 13 },
  pickerOptionTextActive: { fontFamily: F.bold, color: C.green },
  ubicacionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 18,
    padding: 14, borderRadius: R.cardSm, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
  },
  ubicacionTitulo: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  ubicacionTexto: { color: C.textSecondary, fontSize: 12, lineHeight: 16, marginTop: 2 },
  error: { color: C.red, fontFamily: F.medium, fontSize: 13, marginTop: 10 },
  legal: { color: C.textMuted, fontSize: 11.5, lineHeight: 17, marginTop: 14, textAlign: 'center' },
  legalLink: { color: C.green, fontFamily: F.semiBold },
  dobRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  input: {
    height: 48, paddingHorizontal: 14, borderRadius: R.iconBtn,
    backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5,
  },
  dobBox: { width: 66, flexShrink: 0 },
  dobYear: { flex: 1, minWidth: 0 },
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
  salir: { color: C.textSecondary, fontFamily: F.semiBold, fontSize: 12.5, marginTop: 16, textAlign: 'center' },
  footer: { textAlign: 'center', color: C.textMuted, fontSize: 11, marginTop: 24, letterSpacing: 0.5 },
});

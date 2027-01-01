import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Platform,
  ActivityIndicator,
  PanResponder,
  Share,
  AppState,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Mail,
  Lock,
  Trash2,
  Users,
  Eye,
  Bell,
  Shield,
  MessageCircle,
  UserPlus,
  MapPin,
  Flag,
  FileText,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  FileLock,
  Cookie,
  AlertTriangle,
  ShieldOff,
  Download,
  Smartphone,
  Gavel,
  ShieldCheck,
  Minus,
  Plus,
  Wallet,
} from 'lucide-react-native';

import { useActionSheet } from '@expo/react-native-action-sheet';
import CaptchaHost from '../components/CaptchaHost';

import { paleta as C, radios as R, fuentes as F, alfa } from '../theme/colors';
import { Card, SectionLabel, Sheet, Button, IconButton } from '../components/reservas/ui';
import NotificationBell from '../components/NotificationBell';
import Banner from '../components/Banner';
import { repartirCodigo } from '../utils/altaPorCorreo';
import { getMyProfileWithStatus, updateMyProfile } from '../services/profile';
import { signOut } from '../services/auth';
import { soyModerador } from '../services/moderacion';
import { soyTesorero } from '../services/pagosRecinto';
import {
  changeEmail,
  changePassword,
  closeOtherSessions,
  deleteAccount,
  verifyPassword,
  requestEmailChangeOtp,
  verifyEmailChangeOtp,
  usuarioVigente,
} from '../services/settings';
import { estadoDelPermisoPush, registerForPushNotifications } from '../services/notifications';
import { getProfileLoadStatus } from '../utils/profileEdit';
import { crearSecuencia } from '../utils/paginacionPartidos';
import { crearGuardadoDeAjustes } from '../utils/guardadoDeAjustes';
import { APP_VERSION } from '../utils/appVersion';
import { notaDeNotificaciones } from '../utils/notificationPreferences.js';
import { validarPassword, PISTA_PASSWORD } from '../utils/passwordStrength';
import { describeAuthError } from '../services/authPolicy';
import { buildMyDataExport } from '../services/dataExport';
import useConfirmacion from '../components/useConfirmacion';
import { forgetRememberedAccount, getRememberedAccount, saveRememberedAccount } from '../utils/rememberedAccount';
import { cuentaARecordar } from '../utils/cuentaARecordar.js';
import { ubicacionElegible, TODAS_LAS_REGIONES } from '../utils/filtrosIniciales.js';
import { descargarArchivo, nombreArchivoExport } from '../utils/descargaWeb';
import * as FileSystem from 'expo-file-system/legacy';
import { entregarArchivoNativo } from '../utils/entregarArchivo';
import { confirmaBorrado, PALABRA_PARA_BORRAR } from '../utils/seguridadDeLaCuenta';
import { REGIONES, getComunasOfRegion } from '../data/regiones-chile';
import { textoDeFalloDeCarga } from '../utils/errorDeCarga';


// ── Custom slider (no deps externos) ─────────────────────────────
// onValueChange: llama en cada movimiento (UI en tiempo real)
// onValueCommit: llama solo al soltar (persistir en DB)
function RadiusSlider({ value, onValueChange, onValueCommit }) {
  const MIN = 1, MAX = 50, THUMB = 22;
  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onValueChange);
  const onCommitRef = useRef(onValueCommit);
  const startXRef = useRef(0);

  useEffect(() => { valueRef.current = value; }, [value]);
  useEffect(() => { onChangeRef.current = onValueChange; }, [onValueChange]);
  useEffect(() => { onCommitRef.current = onValueCommit; }, [onValueCommit]);

  const getInner = () => Math.max(1, widthRef.current - THUMB);
  const valToX = (v) => ((v - MIN) / (MAX - MIN)) * getInner();
  const xToVal = (x) => {
    const clamped = Math.max(0, Math.min(x, getInner()));
    return Math.round(MIN + (clamped / getInner()) * (MAX - MIN));
  };

  // Toda la barra responde, no sólo el círculo: un toque salta a ese punto y
  // arrastrar parte desde donde se apoyó el dedo. `locationX` es relativo a la
  // barra porque sus hijos no reciben toques.
  const inicialRef = useRef(value);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        inicialRef.current = valueRef.current;
        startXRef.current = e.nativeEvent.locationX - THUMB / 2;
      },
      // Si la lista se lleva el gesto (desplazamiento), no queda un valor a medias.
      onPanResponderTerminate: () => onChangeRef.current(inicialRef.current),
      onPanResponderMove: (_, { dx }) => {
        if (Math.abs(dx) < 4) return;
        const x = Math.max(0, Math.min(startXRef.current + dx, getInner()));
        onChangeRef.current(xToVal(x));
      },
      onPanResponderRelease: (_, { dx }) => {
        const x = Math.max(0, Math.min(startXRef.current + dx, getInner()));
        const v = xToVal(x);
        onChangeRef.current(v);
        onCommitRef.current?.(v);
      },
    })
  ).current;

  const thumbX = width > 0 ? valToX(value) : 0;

  return (
    <View
      {...pan.panHandlers}
      style={{ height: THUMB, justifyContent: 'center', marginTop: 13 }}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        widthRef.current = w;
        setWidth(w);
      }}
    >
      <View pointerEvents="none" style={{
        position: 'absolute', left: 0, right: 0,
        height: 5, backgroundColor: '#20261F', borderRadius: 999,
        top: (THUMB - 5) / 2,
      }} />
      <View pointerEvents="none" style={{
        position: 'absolute', left: 0,
        width: Math.max(0, thumbX + THUMB / 2),
        height: 5, backgroundColor: C.green, borderRadius: 999,
        top: (THUMB - 5) / 2,
      }} />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: thumbX, top: 0,
          width: THUMB, height: THUMB,
          borderRadius: THUMB / 2,
          backgroundColor: C.green,
          borderWidth: 3, borderColor: C.bg,
          shadowColor: '#000', shadowOpacity: 0.35,
          shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
          elevation: 4,
        }}
      />
    </View>
  );
}

// ── Subcomponentes propios de esta pantalla ───────────────────────
// (burbuja de icono verde + fila con divisor: rasgo propio del handoff de
// Ajustes, distinto del `ListRow` gris neutro que ya usa el resto de
// Reservas — por eso viven acá y no en components/reservas/ui.js)

function IconBubble({ icon: Icon }) {
  return (
    <View style={styles.iconBubble}>
      <Icon color={C.green} size={17} strokeWidth={1.9} />
    </View>
  );
}

function Row({ icon, title, subtitle, subtitleColor, value, showChevron, right, onPress, last, labelColor }) {
  const content = (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <IconBubble icon={icon} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowTitle, labelColor && { color: labelColor }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={[styles.rowSubtitle, subtitleColor && { color: subtitleColor }]}
            numberOfLines={3}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right != null ? right : (
        <View style={styles.rowRight}>
          {value ? <Text style={styles.rowValue} numberOfLines={1}>{value}</Text> : null}
          {showChevron ? <ChevronRight color={C.textMuted} size={17} /> : null}
        </View>
      )}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => pressed && { opacity: 0.75 }}>
      {content}
    </Pressable>
  );
}

function Toggle({ value, onToggle, label, disabled }) {
  return (
    <Pressable
      onPress={() => onToggle(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={[styles.toggleTrack, value ? styles.toggleOn : styles.toggleOff, disabled && { opacity: 0.4 }]}
    >
      <View style={[styles.toggleKnob, value ? styles.toggleKnobOn : styles.toggleKnobOff]} />
    </Pressable>
  );
}

function Input(props) {
  return (
    <TextInput
      placeholderTextColor={C.textMuted}
      style={styles.input}
      {...props}
    />
  );
}

const OTP_LENGTH = 6;

/** Seis casillas de un dígito para códigos de verificación por email. */
function OtpBoxes({ digits, onChangeDigits, error }) {
  const inputs = useRef([]);

  const handleChange = (val, idx) => {
    const { casillas, foco } = repartirCodigo(digits, idx, val, OTP_LENGTH);
    onChangeDigits(casillas);
    if (foco !== idx) inputs.current[foco]?.focus();
  };

  const handleKey = (e, idx) => {
    if (e.nativeEvent.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputs.current[idx - 1]?.focus();
    }
  };

  return (
    <View style={styles.otpRow}>
      {digits.map((d, i) => (
        <TextInput
          key={i}
          ref={(r) => { inputs.current[i] = r; }}
          style={[styles.otpBox, d && styles.otpBoxFilled, error && styles.otpBoxError]}
          value={d}
          onChangeText={(v) => handleChange(v, i)}
          onKeyPress={(e) => handleKey(e, i)}
          keyboardType="number-pad"
          // Largo completo, no 1: así cabe el código pegado o autocompletado.
          maxLength={OTP_LENGTH}
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          textContentType={i === 0 ? 'oneTimeCode' : 'none'}
          textAlign="center"
          selectTextOnFocus
          autoFocus={i === 0}
          accessibilityLabel={`Dígito ${i + 1} de ${OTP_LENGTH}`}
        />
      ))}
    </View>
  );
}

/**
 * Una hoja de Ajustes con dos cosas que la `Sheet` sola no tiene
 * (auditoría de flujos, 2026-12-20):
 *  · su propio aviso de error: el `Banner` de la pantalla queda DETRÁS de la
 *    hoja abierta y el error no se veía;
 *  · «¿Descartar lo escrito?» al tocar fuera o la X con texto escrito (A13):
 *    antes se perdía sin aviso. Va dentro de la misma hoja y no como otro
 *    diálogo encima, porque en iOS dos Modal a la vez no siempre se muestran.
 */
function HojaAjustes({ visible, title, onClose, error, onCerrarError, descartando, onDescartar, onSeguir, children }) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {error ? <Banner {...error} onClose={onCerrarError} /> : null}
      {descartando ? (
        <View>
          <Text style={styles.descarteTitulo}>¿Descartar lo que escribiste?</Text>
          <Text style={styles.modalHint}>Si cierras ahora, se pierde lo que ingresaste en este formulario.</Text>
          <Button label="Seguir editando" onPress={onSeguir} />
          <Button label="Descartar" variant="secondary" onPress={onDescartar} style={{ marginTop: 10 }} />
        </View>
      ) : children}
      <CaptchaHost />
    </Sheet>
  );
}

const NOMBRES_DE_REGION = REGIONES.map((r) => r.nombre);

/** Lista desplegable de valores fijos, como la de Editar perfil. */
function SelectorDeLista({ etiqueta, valor, vacio, opciones, onElegir }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <View style={{ marginTop: 10 }}>
      <Pressable
        onPress={() => { if (opciones.length) setAbierta(!abierta); }}
        style={[styles.selector, !opciones.length && { opacity: 0.5 }]}
        accessibilityRole="button"
        accessibilityLabel={`${etiqueta}: ${valor || vacio}`}
      >
        <Text style={styles.selectorTexto} numberOfLines={1}>{valor || vacio}</Text>
        <ChevronDown color={C.textMuted} size={17} />
      </Pressable>
      {abierta ? (
        <ScrollView style={styles.selectorLista} nestedScrollEnabled>
          {opciones.map((o) => (
            <Pressable
              key={o || 'ninguna'}
              onPress={() => { onElegir(o); setAbierta(false); }}
              style={styles.selectorOpcion}
              accessibilityRole="button"
            >
              <Text style={[styles.selectorTexto, o === valor && { color: C.green }]}>{o || vacio}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

// ── Pantalla principal ────────────────────────────────────────────

export default function SettingsScreen({ navigation }) {
  const { showActionSheetWithOptions } = useActionSheet();
  // Diálogo propio: `window.confirm` no abre nada en web y dejaba cerrar
  // sesión y eliminar cuenta sin hacer absolutamente nada, en silencio.
  const { confirmar, dialogo } = useConfirmacion();

  const [profile, setProfile] = useState(null);
  // Copia síncrona del perfil para el guardado optimista: dos toques en el
  // mismo render tienen que ver el valor que dejó el primero.
  const profileRef = useRef(null);
  profileRef.current = profile;
  const guardadoDeAjustes = useRef(
    crearGuardadoDeAjustes({
      leer: (campo) => profileRef.current?.[campo],
      escribir: (campo, valor) => {
        profileRef.current = { ...(profileRef.current || {}), [campo]: valor };
        setProfile((p) => ({ ...p, [campo]: valor }));
      },
      guardar: (campo, valor) => updateMyProfile({ [campo]: valor }),
    })
  ).current;
  const [loadStatus, setLoadStatus] = useState('loading'); // 'loading' | 'error' | 'ready'
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  // La entrada de moderación sólo se dibuja para quien está en el padrón.
  // Es COSMÉTICA: `es_moderador()` decide en el servidor y las tres RPC lo
  // comprueban igual. Sin esto, el 99 % vería una pantalla que falla en
  // cada botón.
  const [moderador, setModerador] = useState(false);
  const [tesorero, setTesorero] = useState(false);

  useEffect(() => {
    let vivo = true;
    soyModerador().then((v) => { if (vivo) setModerador(v); });
    soyTesorero().then((v) => { if (vivo) setTesorero(v); });
    return () => { vivo = false; };
  }, []);

  const [banner, setBanner] = useState(null);
  const bannerTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(bannerTimerRef.current), []);

  // Modal state
  const [modal, setModal] = useState(null); // 'email' | 'password' | 'location' | 'delete'
  const modalRef = useRef(null);
  modalRef.current = modal;
  // Error de la hoja abierta (el banner de la pantalla queda detrás de ella).
  const [errorHoja, setErrorHoja] = useState(null);
  // La hoja pidió cerrarse con texto escrito: se pregunta antes (A13).
  const [descartando, setDescartando] = useState(false);
  // Acciones lentas (exportar, borrar, cambiar correo o contraseña): un
  // estado o el `pointerEvents` de la capa no frenan el segundo toque del
  // mismo frame; una ref sí.
  const ocupadoRef = useRef(false);
  const montadoRef = useRef(true);
  useEffect(() => () => { montadoRef.current = false; }, []);

  // Delete modal: hay que escribir ELIMINAR (segundo paso explícito).
  const [textoBorrado, setTextoBorrado] = useState('');

  // Email modal
  const [emailInput, setEmailInput] = useState('');
  const [currentPwdForEmail, setCurrentPwdForEmail] = useState('');
  const [emailStep, setEmailStep] = useState('input'); // 'input' | 'code'
  const [emailOtpDigits, setEmailOtpDigits] = useState(Array(OTP_LENGTH).fill(''));
  const [emailOtpError, setEmailOtpError] = useState(false);
  const [emailOtpCooldown, setEmailOtpCooldown] = useState(0);
  const emailOtpTimerRef = useRef(null);

  // Password modal
  const [currentPwdInput, setCurrentPwdInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [password2Input, setPassword2Input] = useState('');

  // Location modal
  const [regionInput, setRegionInput] = useState('');
  const [comunaInput, setComunaInput] = useState('');

  // Preferences
  const [radiusKm, setRadiusKm] = useState(10);
  const secuenciaRadio = useRef(crearSecuencia()).current;
  // Los guardados del radio van de a uno: con «−» y «+» seguidos podían llegar
  // en otro orden y dejar en la base un valor distinto del que se ve.
  const colaRadio = useRef(Promise.resolve());

  useEffect(() => {
    return () => {
      if (emailOtpTimerRef.current) clearInterval(emailOtpTimerRef.current);
    };
  }, []);

  // Permiso de notificaciones del teléfono: sin él los interruptores no traen
  // nada. Se vuelve a mirar al regresar de los ajustes del sistema.
  const [permisoPush, setPermisoPush] = useState(null);
  const permisoRef = useRef(null);
  const userId = profile?.id;
  const revisarPermiso = useCallback(async () => {
    const estado = await estadoDelPermisoPush();
    if (!montadoRef.current) return;
    // Recién activado: sin registrar el token no llegaría nada hasta volver a entrar.
    if (permisoRef.current && !permisoRef.current.concedido && estado?.concedido && userId) {
      registerForPushNotifications(userId);
    }
    permisoRef.current = estado;
    setPermisoPush(estado);
  }, [userId]);

  useEffect(() => {
    revisarPermiso();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') revisarPermiso(); });
    return () => sub.remove();
  }, [revisarPermiso]);

  const activarNotificaciones = async () => {
    if (!permisoRef.current?.sePuedePedir) {
      Linking.openSettings();
      return;
    }
    await registerForPushNotifications(userId);
    // Ya quedó registrado: que la revisión no lo registre de nuevo.
    permisoRef.current = null;
    revisarPermiso();
  };

  const load = useCallback(async () => {
    setLoadStatus('loading');
    setLoadError(null);
    const { data: p, error } = await getMyProfileWithStatus();
    if (error) {
      setLoadError(error);
      setLoadStatus(getProfileLoadStatus({ loading: false, error }));
      return;
    }
    setProfile(p);
    setRadiusKm(p?.search_radius_km ?? 10);
    setLoadStatus('ready');
  }, []);

  useEffect(() => { load(); }, [load]);

  const showBanner = (type, title, message = '', accion = null) => {
    // Con una hoja abierta, el error va dentro de ella: el de la pantalla
    // queda tapado y la persona no se entera de por qué no pasó nada.
    if (type === 'error' && modalRef.current) {
      setErrorHoja({ type, title, message });
      return;
    }
    // El plazo de un aviso anterior no puede llevarse éste.
    clearTimeout(bannerTimerRef.current);
    setBanner({ type, title, message, accion });
    if (type !== 'error') bannerTimerRef.current = setTimeout(() => setBanner(null), 4000);
  };

  const abrirHoja = (nombre) => {
    setErrorHoja(null);
    setDescartando(false);
    modalRef.current = nombre;
    setModal(nombre);
  };

  const cerrarHoja = () => {
    setErrorHoja(null);
    setDescartando(false);
    modalRef.current = null;
    setModal(null);
  };

  /** Corre una acción lenta una sola vez aunque se toque dos veces. */
  const unaVez = async (accion) => {
    if (ocupadoRef.current) return undefined;
    ocupadoRef.current = true;
    try {
      return await accion();
    } finally {
      ocupadoRef.current = false;
    }
  };

  const navigateToAuth = () => {
    const parent = navigation.getParent();
    const nav = parent || navigation;
    nav.reset({ index: 0, routes: [{ name: 'Welcome' }] });
  };

  // Tras cerrar sesión (o borrar la cuenta) quien navega es la guarda de la
  // pantalla privada (withAuthGuard + utils/salidaVoluntaria.js): desmonta
  // Ajustes y manda a la bienvenida sin destino pendiente. Antes Ajustes
  // hacía además su propio `reset`, que competía con el de la guarda (B13).
  // Esto queda sólo de respaldo: si la guarda no actuó y la pantalla sigue
  // montada, se sale igual.
  const respaldoDeSalida = () => {
    setTimeout(() => { if (montadoRef.current) navigateToAuth(); }, 1500);
  };

  const save = async (patch, successMsg = 'Guardado') => {
    setSaving(true);
    const { error } = await updateMyProfile(patch);
    setSaving(false);
    if (error) {
      showBanner('error', 'No se pudo guardar', error.message);
      return false;
    }
    setProfile((p) => ({ ...p, ...patch }));
    if (successMsg) showBanner('success', successMsg);
    return true;
  };

  const toggleField = async (field, value) => {
    // Turno por campo y rollback al valor anterior (A02): ver
    // utils/guardadoDeAjustes.js.
    const { error } = await guardadoDeAjustes.cambiar(field, value);
    if (error) showBanner('error', 'No se pudo guardar', error.message);
  };

  // A01: si el guardado falla, el radio vuelve al que quedó en la base;
  // antes la pantalla se quedaba con el nuevo y la app buscaba con el viejo.
  // Un guardado que vuelve tarde no pisa a uno más nuevo.
  const handleRadiusRelease = async (km) => {
    const turno = secuenciaRadio.abrir();
    const anterior = profile?.search_radius_km ?? 10;
    setRadiusKm(km);
    const guardado = colaRadio.current.then(() => updateMyProfile({ search_radius_km: km }));
    colaRadio.current = guardado.catch(() => {});
    const { error } = await guardado;
    if (!secuenciaRadio.vigente(turno)) return;
    if (error) {
      setRadiusKm(anterior);
      showBanner('error', 'No se pudo guardar el radio', error.message);
    } else {
      setProfile((p) => ({ ...p, search_radius_km: km }));
    }
  };

  // ── Cambiar email ──────────────────────────────────────────────
  const closeEmailModal = () => {
    cerrarHoja();
    setEmailInput('');
    setCurrentPwdForEmail('');
    setEmailStep('input');
    setEmailOtpDigits(Array(OTP_LENGTH).fill(''));
    setEmailOtpError(false);
    setEmailOtpCooldown(0);
    if (emailOtpTimerRef.current) clearInterval(emailOtpTimerRef.current);
  };

  const handleOtpDigitsChange = (next) => {
    setEmailOtpDigits(next);
    setEmailOtpError(false);
  };

  const startEmailOtpCooldown = () => {
    let remaining = 60;
    setEmailOtpCooldown(remaining);
    if (emailOtpTimerRef.current) clearInterval(emailOtpTimerRef.current);
    emailOtpTimerRef.current = setInterval(() => {
      remaining -= 1;
      setEmailOtpCooldown(remaining);
      if (remaining <= 0) {
        clearInterval(emailOtpTimerRef.current);
        emailOtpTimerRef.current = null;
      }
    }, 1000);
  };

  // Paso 1: valida el email nuevo y la contraseña, y pide el código al
  // correo ACTUAL (no al nuevo — ese código llega después, de Supabase).
  const handleRequestEmailOtp = () => unaVez(async () => {
    setErrorHoja(null);
    const email = emailInput.trim();
    if (!email.includes('@')) {
      showBanner('error', 'Correo inválido', 'Ingresa un correo válido.');
      return;
    }
    if (email.toLowerCase() === (profile?.email || '').toLowerCase()) {
      showBanner('error', 'Es el mismo correo', 'Ingresa un correo distinto al actual.');
      return;
    }
    if (!currentPwdForEmail) {
      showBanner('error', 'Falta la contraseña actual', 'Ingrésala para confirmar el cambio.');
      return;
    }
    // «‹ Volver» desde el código no reinicia la espera: pedir otro al tiro
    // chocaba con el límite de envíos del servidor.
    if (emailOtpCooldown > 0) {
      showBanner('error', 'Espera un momento', `Puedes pedir otro código en ${emailOtpCooldown} s.`);
      return;
    }
    setSaving(true);
    const { error: verifyErr } = await verifyPassword(profile?.email, currentPwdForEmail);
    if (verifyErr) {
      setSaving(false);
      showBanner('error', verifyErr.titulo, verifyErr.message);
      return;
    }
    const { error } = await requestEmailChangeOtp(profile?.email);
    setSaving(false);
    if (error) { showBanner('error', 'No se pudo enviar el código', describeAuthError(error)); return; }
    setEmailStep('code');
    setEmailOtpDigits(Array(OTP_LENGTH).fill(''));
    setEmailOtpError(false);
    startEmailOtpCooldown();
  });

  // Paso 2: verifica el código del correo actual y, sólo si es correcto,
  // recién ahí pide el cambio al email nuevo.
  const handleConfirmEmailOtp = () => unaVez(async () => {
    setErrorHoja(null);
    const token = emailOtpDigits.join('');
    if (token.length < OTP_LENGTH) {
      showBanner('error', 'Código incompleto', `Ingresa los ${OTP_LENGTH} dígitos.`);
      return;
    }
    setSaving(true);
    const { error: otpErr } = await verifyEmailChangeOtp({ currentEmail: profile?.email, token });
    if (otpErr) {
      setSaving(false);
      setEmailOtpError(true);
      showBanner('error', otpErr.titulo, otpErr.message);
      return;
    }
    const { error } = await changeEmail(emailInput.trim());
    setSaving(false);
    if (error) {
      showBanner('error', 'No se pudo cambiar', describeAuthError(error));
      // El código ya se consumió: hay que pedir uno nuevo para reintentar.
      setEmailStep('input');
      setEmailOtpDigits(Array(OTP_LENGTH).fill(''));
      setEmailOtpError(false);
      return;
    }
    // La cuenta guardada del equipo apunta al correo que está por dejar de
    // servir: se olvida y se vuelve a guardar al salir o al entrar.
    await forgetRememberedAccount();
    closeEmailModal();
    showBanner('success', 'Revisa tu bandeja', 'Te enviamos un enlace al correo nuevo para terminar el cambio; si también te llega uno al actual, ábrelo igual.');
  });

  const handleResendEmailOtp = () => unaVez(async () => {
    if (emailOtpCooldown > 0) return;
    setSaving(true);
    const { error } = await requestEmailChangeOtp(profile?.email);
    setSaving(false);
    if (error) { showBanner('error', 'No se pudo reenviar', describeAuthError(error)); return; }
    setEmailOtpDigits(Array(OTP_LENGTH).fill(''));
    setEmailOtpError(false);
    startEmailOtpCooldown();
  });

  // ── Cambiar contraseña ─────────────────────────────────────────
  const closePasswordModal = () => {
    cerrarHoja();
    setCurrentPwdInput('');
    setPasswordInput('');
    setPassword2Input('');
  };

  const handleChangePassword = () => unaVez(async () => {
    setErrorHoja(null);
    if (!currentPwdInput) {
      showBanner('error', 'Falta la contraseña actual', 'Ingrésala para continuar.');
      return;
    }
    const reglas = validarPassword(passwordInput);
    if (!reglas.valid) {
      showBanner('error', 'Revisa tu contraseña', reglas.message);
      return;
    }
    if (passwordInput !== password2Input) {
      showBanner('error', 'No coinciden', 'Las contraseñas no son iguales.');
      return;
    }
    setSaving(true);
    const { error: verifyErr } = await verifyPassword(profile?.email, currentPwdInput);
    if (verifyErr) {
      setSaving(false);
      showBanner('error', verifyErr.titulo, verifyErr.message);
      return;
    }
    const { error, otrasSinCerrar } = await changePassword(passwordInput, currentPwdInput);
    setSaving(false);
    // Traducido, nunca el texto crudo del proveedor: Supabase responde en
    // inglés y con la lista entera de símbolos permitidos.
    if (error) { showBanner('error', 'No se pudo cambiar', describeAuthError(error)); return; }
    closePasswordModal();
    if (otrasSinCerrar) avisarSesionesSinCerrar();
    else showBanner('success', 'Contraseña actualizada', 'Cerramos tus otras sesiones.');
  });

  // La contraseña ya cambió: no se dice que falló, sino qué quedó pendiente.
  // Es de tipo error para que no se borre solo.
  const avisarSesionesSinCerrar = () => showBanner(
    'error',
    'Contraseña actualizada',
    'No pudimos cerrar tus otras sesiones: si tienes la cuenta abierta en otro equipo, sigue abierta.',
    { label: 'Reintentar', onPress: reintentarCierreDeSesiones },
  );

  const reintentarCierreDeSesiones = () => unaVez(async () => {
    setBanner(null);
    const { error } = await closeOtherSessions();
    if (error) avisarSesionesSinCerrar();
    else showBanner('success', 'Cerramos tus otras sesiones');
  });

  // Quien no recuerda la contraseña actual no puede usar el formulario de
  // arriba (la pide). Antes esto mandaba un enlace que la app no sabía abrir;
  // ahora lleva al mismo flujo con código de Iniciar sesión.
  const handleForgotPassword = () => {
    if (modal === 'email') closeEmailModal();
    else closePasswordModal();
    navigation.navigate('RecuperarContrasena', { desdeAjustes: true });
  };

  // Sólo se cierra si guardó: antes se cerraba igual y el error quedaba
  // detrás, así que parecía guardado (auditoría de flujos, 2026-12-20).
  const handleSaveLocation = () => unaVez(async () => {
    setErrorHoja(null);
    const ok = await save(
      { pref_region: regionInput || null, pref_comuna: comunaInput || null },
      'Preferencia guardada',
    );
    if (ok) cerrarHoja();
  });

  // ¿La hoja tiene algo escrito que se perdería al cerrarla?
  const hojaSucia = () => {
    if (modal === 'email') return Boolean(emailInput.trim() || currentPwdForEmail || emailStep === 'code');
    if (modal === 'password') return Boolean(currentPwdInput || passwordInput || password2Input);
    if (modal === 'location') {
      const guardada = ubicacionElegible(profile, NOMBRES_DE_REGION, getComunasOfRegion);
      return regionInput !== guardada.region || comunaInput !== guardada.comuna;
    }
    return false;
  };

  const descartarHoja = () => {
    if (modal === 'email') closeEmailModal();
    else if (modal === 'password') closePasswordModal();
    else cerrarHoja();
  };

  // Tocar fuera, la X o el atrás de Android: con algo escrito, se pregunta.
  // Con una acción en curso no se cierra (su resultado se mostraría en una
  // hoja que ya no está).
  const pedirCierreDeHoja = () => {
    if (ocupadoRef.current) return;
    if (descartando) { setDescartando(false); return; }
    if (hojaSucia()) { setDescartando(true); return; }
    descartarHoja();
  };

  // Antes de salir, la cuenta guardada queda con el correo que de verdad sirve.
  const recordarCorreoVigente = async () => {
    const { guardar, olvidar } = cuentaARecordar(await usuarioVigente());
    if (olvidar) await forgetRememberedAccount();
    if (!guardar) return;
    const recordada = await getRememberedAccount();
    await saveRememberedAccount({ email: guardar, username: profile?.username || recordada?.username });
  };

  const handleLogout = ({ enTodos = false } = {}) => {
    confirmar(
      enTodos ? 'Cerrar en todos los equipos' : 'Cerrar sesión',
      enTodos
        ? 'Se cierra tu sesión en este equipo y en todos los demás, y dejan de recibir tus avisos.'
        : 'Sales de tu cuenta en este equipo. En los demás sigues con tu sesión abierta.',
      () => unaVez(async () => {
        setSaving(true);
        await recordarCorreoVigente();
        const { error } = await signOut({ enTodos });
        if (error) {
          // La sesión sigue viva: no se manda a la bienvenida como si no.
          setSaving(false);
          showBanner('error', 'No pudimos cerrar tu sesión', 'Revisa tu conexión e inténtalo de nuevo.');
          return;
        }
        respaldoDeSalida();
      }),
      { confirmar: enTodos ? 'Cerrar en todos' : 'Cerrar sesión' },
    );
  };

  const handleExportData = () => unaVez(async () => {
    setSaving(true);
    const { data, error } = await buildMyDataExport();
    setSaving(false);
    if (error) {
      showBanner('error', 'No se pudo exportar', error.message);
      return;
    }
    const json = JSON.stringify(data, null, 2);
    if (Platform.OS === 'web') {
      // Un archivo .json, no el portapapeles: Safari no deja copiar después
      // de esperar al servidor (ver utils/descargaWeb.js).
      const nombre = nombreArchivoExport();
      if (descargarArchivo(json, nombre)) {
        if (data.incompleto) showBanner('error', 'Descargamos sólo una parte de tus datos', data.incompleto);
        else showBanner('success', 'Descargamos tus datos', `Quedaron en el archivo ${nombre}, en tus descargas.`);
      } else {
        showBanner('error', 'No se pudo descargar', 'Inténtalo de nuevo en unos segundos.');
      }
      return;
    }
    try {
      const { cancelado } = await entregarArchivoNativo({
        json,
        nombre: nombreArchivoExport(),
        plataforma: Platform.OS,
        fs: FileSystem,
        share: (contenido) => Share.share(contenido),
      });
      if (cancelado) return;
      if (data.incompleto) showBanner('error', 'Exportamos sólo una parte de tus datos', data.incompleto);
      else if (Platform.OS === 'android') showBanner('success', 'Guardamos tus datos', 'El archivo .json quedó en la carpeta que elegiste.');
    } catch {
      showBanner('error', 'No se pudo entregar el archivo', 'Inténtalo de nuevo en unos segundos.');
    }
  });

  // Borrar la cuenta es irreversible: antes bastaba un toque en un diálogo.
  // Ahora se abre una hoja que explica qué se borra y pide escribir
  // ELIMINAR (segundo paso explícito; auditoría de flujos, 2026-12-20).
  const handleDeleteAccount = () => {
    setTextoBorrado('');
    abrirHoja('delete');
  };

  const confirmarBorradoDeCuenta = () => unaVez(async () => {
    if (!confirmaBorrado(textoBorrado)) return;
    setErrorHoja(null);
    setSaving(true);
    const { error } = await deleteAccount();
    if (error) {
      setSaving(false);
      showBanner('error', 'No se pudo eliminar', error.message);
      return;
    }
    cerrarHoja();
    // La cuenta ya no existe: que este dispositivo tampoco recuerde su
    // correo (lo dice la política de cookies).
    await forgetRememberedAccount();
    // `signOut` marca la salida como voluntaria: la guarda manda a la
    // bienvenida sin destino pendiente (B13).
    const { error: eSalida } = await signOut();
    // Si no se pudo soltar la sesión (sin red), la cuenta igual ya no existe:
    // se sale de todas formas, como antes.
    if (eSalida) navigateToAuth();
    else respaldoDeSalida();
  });

  const openFriendRequestPicker = () => {
    const current = profile?.privacy_friend_requests === 'nobody' ? 'nobody' : 'everyone';
    const check = ' ✓';
    const options = [
      `Todos${current === 'everyone' ? check : ''}`,
      `Nadie${current === 'nobody' ? check : ''}`,
      'Cancelar',
    ];
    showActionSheetWithOptions(
      {
        options,
        cancelButtonIndex: 2,
        title: '¿Quién puede enviarte solicitudes de amistad?',
        containerStyle: { backgroundColor: C.surface },
        textStyle: { color: C.textPrimary, fontSize: 15, fontFamily: F.medium },
        titleTextStyle: { color: C.textSecondary, fontSize: 13, fontFamily: F.semiBold },
        separatorStyle: { backgroundColor: C.border },
      },
      (index) => {
        if (index === 0) toggleField('privacy_friend_requests', 'everyone');
        else if (index === 1) toggleField('privacy_friend_requests', 'nobody');
      },
    );
  };

  if (loadStatus === 'loading') {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <Header navigation={navigation} />
        <View style={styles.loadingBox}>
          <ActivityIndicator color={C.green} />
        </View>
      </SafeAreaView>
    );
  }

  if (loadStatus === 'error') {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <Header navigation={navigation} />
        <View style={styles.loadingBox}>
          <AlertTriangle color={C.red} size={30} strokeWidth={1.8} />
          <Text style={styles.errorTitle}>No pudimos cargar tus ajustes</Text>
          <Text style={styles.errorMsg}>
            {textoDeFalloDeCarga(loadError)}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={load}
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.retryLabel}>Reintentar</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  // La base no deja que un menor aparezca en las búsquedas (migración 186).
  const esMenor = profile?.edad != null && profile.edad < 18;

  const friendRequestLabel = profile?.privacy_friend_requests === 'nobody' ? 'Nadie' : 'Todos';

  const nombre = profile?.nombre?.trim();
  const username = profile?.username;
  const headerSubtitle = nombre && username ? `${nombre} · @${username}` : username ? `@${username}` : nombre || '';

  // Con región sola ya está definida: decía «No definida» si faltaba la
  // comuna. Y sin nada se dice para qué sirve (Partidos parte ahí).
  // La comuna sólo si es de esa región y se eligió acá: mezclar la del perfil
  // con la región elegida daba «Ñuñoa, Valparaíso», y Partidos no filtra por
  // la comuna donde vive.
  const ubicacion = ubicacionElegible(profile, NOMBRES_DE_REGION, getComunasOfRegion);
  const regionDefinida = Boolean(ubicacion.region);
  const regionValue = regionDefinida
    ? [ubicacion.comuna, ubicacion.region].filter(Boolean).join(', ')
    : 'Elige dónde buscar partidos';

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <Header navigation={navigation} subtitle={headerSubtitle} />

      {/* Fuera del scroll: las opciones de Cuenta están al final, y arriba
          del contenido el aviso quedaba donde nadie lo veía. */}
      {banner && (
        <View style={styles.avisoFijo} accessibilityLiveRegion="polite">
          <Banner {...banner} onClose={() => setBanner(null)} />
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* ── PRIVACIDAD ───────────────────────────────────── */}
        <SectionLabel>Privacidad</SectionLabel>
        <Card padded={false} style={styles.card}>
          <Row
            icon={Users}
            title="Solicitudes de amistad"
            subtitle="Quién puede enviarte solicitudes"
            value={friendRequestLabel}
            showChevron
            onPress={openFriendRequestPicker}
          />
          <Row
            icon={Eye}
            title="Visible en búsquedas"
            subtitle={esMenor
              ? 'Disponible desde los 18 años: las cuentas de menores no aparecen en las búsquedas'
              : 'Apareces al buscar jugadores. Tu perfil sigue visible desde clubes, partidos y chats'}
            right={
              <Toggle
                label="Visible en búsquedas"
                disabled={esMenor}
                value={!esMenor && (profile?.privacy_visible_in_search ?? true)}
                onToggle={(v) => toggleField('privacy_visible_in_search', v)}
              />
            }
          />
          <Row
            icon={ShieldOff}
            title="Bloqueados"
            showChevron
            last
            onPress={() => navigation.navigate('BlockedUsers')}
          />
        </Card>

        {/* ── NOTIFICACIONES ──────────────────────────────── */}
        <SectionLabel>Notificaciones</SectionLabel>
        {permisoPush && !permisoPush.concedido ? (
          <Banner
            type="error"
            title="Las notificaciones están desactivadas"
            message="Tu teléfono no tiene permiso para mostrarlas: aunque estos interruptores estén encendidos, no te va a llegar ninguna."
            accion={{
              label: permisoPush.sePuedePedir ? 'Activar notificaciones' : 'Abrir ajustes del teléfono',
              onPress: activarNotificaciones,
            }}
          />
        ) : null}
        <Card padded={false} style={styles.card}>
          <Row
            icon={Bell}
            title="Partidos"
            subtitle="Invitaciones, cambios y recordatorios"
            right={<Toggle label="Partidos" value={profile?.notif_matches ?? true} onToggle={(v) => toggleField('notif_matches', v)} />}
          />
          <Row
            icon={Shield}
            title="Clubes"
            subtitle="Desafíos, propuestas y nóminas"
            right={<Toggle label="Clubes" value={profile?.notif_clubs ?? true} onToggle={(v) => toggleField('notif_clubs', v)} />}
          />
          <Row
            icon={MessageCircle}
            title="Chat"
            subtitle="Mensajes de coordinación"
            right={<Toggle label="Chat" value={profile?.notif_chat ?? true} onToggle={(v) => toggleField('notif_chat', v)} />}
          />
          <Row
            icon={UserPlus}
            title="Solicitudes de amistad"
            subtitle="Cuando alguien te quiere agregar"
            last
            right={<Toggle label="Solicitudes de amistad" value={profile?.notif_friends ?? true} onToggle={(v) => toggleField('notif_friends', v)} />}
          />
        </Card>
        {/* No hay interruptor de Reservas a propósito (PUSH_SIEMPRE en
            notificationPreferences.js): esos avisos tienen plazo y plata. */}
        <Text style={styles.notaSeccion}>{notaDeNotificaciones(Platform.OS)}</Text>

        {/* ── PREFERENCIAS ─────────────────────────────────── */}
        <SectionLabel>Preferencias</SectionLabel>
        <Card padded={false} style={styles.card}>
          <Row
            icon={MapPin}
            title="Región y comuna"
            subtitle={regionValue}
            subtitleColor={regionDefinida ? C.green : undefined}
            showChevron
            onPress={() => {
              const guardada = ubicacionElegible(profile, NOMBRES_DE_REGION, getComunasOfRegion);
              setRegionInput(guardada.region);
              setComunaInput(guardada.comuna);
              abrirHoja('location');
            }}
          />
          <View style={[styles.row, { flexDirection: 'column', alignItems: 'stretch' }]}>
            <View style={styles.rowTop}>
              <IconBubble icon={SlidersHorizontal} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Radio de búsqueda</Text>
                <Text style={styles.rowSubtitle}>Partidos cerca de ti en Inicio. Necesita tu ubicación</Text>
              </View>
              <View style={styles.radiusBadge}>
                <Text style={styles.radiusBadgeText} accessibilityLiveRegion="polite">{radiusKm} km</Text>
              </View>
            </View>
            <View style={styles.radiusSteps}>
              <IconButton
                icon={Minus}
                onPress={() => handleRadiusRelease(Math.max(1, radiusKm - 1))}
                accessibilityLabel="Disminuir el radio de búsqueda"
              />
              <IconButton
                icon={Plus}
                onPress={() => handleRadiusRelease(Math.min(50, radiusKm + 1))}
                accessibilityLabel="Aumentar el radio de búsqueda"
              />
            </View>
            <RadiusSlider
              value={radiusKm}
              onValueChange={setRadiusKm}
              onValueCommit={handleRadiusRelease}
            />
            <View style={styles.sliderTicks}>
              <Text style={styles.tickLabel}>1 km</Text>
              <Text style={styles.tickLabel}>50 km</Text>
            </View>
          </View>
        </Card>

        {/* ── SOPORTE ─────────────────────────────────────── */}
        <SectionLabel>Soporte</SectionLabel>
        <Card padded={false} style={styles.card}>
          <Row
            icon={Flag}
            title="Reportar un problema"
            showChevron
            onPress={() => navigation.navigate('ReportarProblema')}
          />
          <Row
            icon={FileText}
            title="Términos y condiciones"
            showChevron
            onPress={() => navigation.navigate('Terminos')}
          />
          <Row
            icon={FileLock}
            title="Política de privacidad"
            showChevron
            onPress={() => navigation.navigate('Privacidad')}
          />
          <Row
            icon={Cookie}
            title="Política de cookies"
            showChevron
            last
            onPress={() => navigation.navigate('Cookies')}
          />
        </Card>

        {APP_VERSION && <Text style={styles.versionText}>FutFinder {APP_VERSION}</Text>}

        {/* ── CUENTA ──────────────────────────────────────── */}
        <SectionLabel>Cuenta</SectionLabel>
        <Card padded={false} style={styles.card}>
          <Row icon={Mail} title="Cambiar correo" showChevron onPress={() => abrirHoja('email')} />
          <Row icon={Lock} title="Cambiar contraseña" showChevron onPress={() => abrirHoja('password')} />
          <Row
            icon={ShieldCheck}
            title="Verificación en dos pasos"
            subtitle="Un código de tu app de autenticación además de la contraseña"
            showChevron
            onPress={() => navigation.navigate('MfaSetup')}
          />
          <Row
            icon={Smartphone}
            title="Teléfono"
            subtitle="Una cuenta, un número"
            showChevron
            onPress={() => navigation.navigate('VerificarTelefono')}
          />
          <Row icon={Download} title="Exportar mis datos" showChevron onPress={handleExportData} />
          {tesorero ? (
            <Row
              icon={Wallet}
              title="Pagos a recintos"
              subtitle="Confirmar cuentas y pagar"
              showChevron
              last={!moderador}
              onPress={() => navigation.navigate('PagosRecintos')}
            />
          ) : null}
          {moderador ? (
            <Row
              icon={Gavel}
              title="Moderación"
              subtitle="Revisiones, disputas y reportes"
              showChevron
              last
              onPress={() => navigation.navigate('Moderacion')}
            />
          ) : null}
        </Card>

        <View style={styles.footerBtns}>
          <Button label="Cerrar sesión" variant="secondary" onPress={() => handleLogout()} />
          <Button
            label="Cerrar en todos los equipos"
            variant="secondary"
            onPress={() => handleLogout({ enTodos: true })}
          />
          <Pressable
            onPress={handleDeleteAccount}
            accessibilityRole="button"
            accessibilityLabel="Eliminar cuenta"
            style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.8 }]}
          >
            <Trash2 color={C.red} size={16} strokeWidth={2} />
            <Text style={styles.deleteBtnText}>Eliminar cuenta</Text>
          </Pressable>
        </View>

        <View style={{ height: 20 }} />
      </ScrollView>

      {saving && (
        // Bloquea de verdad los toques mientras corre una acción lenta (con
        // `pointerEvents="none"` la capa se veía pero dejaba tocar todo).
        <View style={styles.savingOverlay} pointerEvents="auto">
          <ActivityIndicator color={C.green} />
        </View>
      )}

      {/* ── Modal: Cambiar email ─────────────────────────── */}
      <HojaAjustes
        visible={modal === 'email'}
        title={emailStep === 'code' ? 'Confirma tu identidad' : 'Cambiar correo'}
        onClose={pedirCierreDeHoja}
        error={errorHoja}
        onCerrarError={() => setErrorHoja(null)}
        descartando={descartando}
        onDescartar={descartarHoja}
        onSeguir={() => setDescartando(false)}
      >
        {emailStep === 'input' ? (
          <>
            <Text style={styles.modalHint}>
              Primero te pedimos un código a tu correo actual; recién después se avisa al nuevo.
            </Text>
            <Input
              placeholder="Contraseña actual"
              value={currentPwdForEmail}
              onChangeText={setCurrentPwdForEmail}
              secureTextEntry
              autoFocus
            />
            <Pressable
              onPress={handleForgotPassword}
              style={{ marginTop: 8, marginBottom: 4 }}
              accessibilityRole="link"
            >
              <Text style={styles.forgotLink}>¿No tienes contraseña o la olvidaste? Crea una</Text>
            </Pressable>
            <Text style={styles.pistaPassword}>
              Si entras con Google, primero crea tu contraseña y después vuelve acá a cambiar el correo.
            </Text>
            <Input
              style={[styles.input, { marginTop: 10 }]}
              placeholder="Correo nuevo"
              value={emailInput}
              onChangeText={setEmailInput}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Button
              label="Enviar código"
              loading={saving}
              onPress={handleRequestEmailOtp}
              style={{ marginTop: 14 }}
            />
          </>
        ) : (
          <>
            <Text style={styles.modalHint}>
              Enviamos un código de {OTP_LENGTH} dígitos a {profile?.email}. Ingrésalo para
              continuar el cambio a {emailInput.trim()}.
            </Text>
            <OtpBoxes digits={emailOtpDigits} onChangeDigits={handleOtpDigitsChange} error={emailOtpError} />
            <Pressable
              accessibilityRole="button"
              onPress={emailOtpCooldown > 0 ? undefined : handleResendEmailOtp}
              style={{ marginTop: 10, marginBottom: 4 }}
              disabled={emailOtpCooldown > 0}
            >
              <Text style={[styles.forgotLink, emailOtpCooldown > 0 && { color: C.textMuted }]}>
                {emailOtpCooldown > 0 ? `Reenviar en ${emailOtpCooldown}s...` : 'Reenviar código'}
              </Text>
            </Pressable>
            <Button
              label="Confirmar cambio"
              loading={saving}
              onPress={handleConfirmEmailOtp}
              style={{ marginTop: 10 }}
            />
            <Pressable accessibilityRole="button" onPress={() => setEmailStep('input')} style={{ marginTop: 12, alignSelf: 'center' }}>
              <Text style={styles.otpBackLink}>‹ Volver</Text>
            </Pressable>
          </>
        )}
      </HojaAjustes>

      {/* ── Modal: Cambiar contraseña ────────────────────── */}
      <HojaAjustes
        visible={modal === 'password'}
        title="Cambiar contraseña"
        onClose={pedirCierreDeHoja}
        error={errorHoja}
        onCerrarError={() => setErrorHoja(null)}
        descartando={descartando}
        onDescartar={descartarHoja}
        onSeguir={() => setDescartando(false)}
      >
        <Input
          placeholder="Contraseña actual"
          value={currentPwdInput}
          onChangeText={setCurrentPwdInput}
          secureTextEntry
          autoFocus
        />
        <Pressable
          onPress={handleForgotPassword}
          style={{ marginTop: 8, marginBottom: 4 }}
          accessibilityRole="link"
        >
          <Text style={styles.forgotLink}>¿Olvidaste tu contraseña?</Text>
        </Pressable>
        <Input
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Nueva contraseña"
          value={passwordInput}
          onChangeText={setPasswordInput}
          secureTextEntry
        />
        {/* Acá no había NADA: la regla se conocía después de apretar el
            botón y que te la rechazaran. */}
        <Text style={styles.pistaPassword}>{PISTA_PASSWORD}</Text>
        <Input
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Repetir contraseña"
          value={password2Input}
          onChangeText={setPassword2Input}
          secureTextEntry
        />
        <Button
          label="Cambiar contraseña"
          loading={saving}
          onPress={handleChangePassword}
          style={{ marginTop: 14 }}
        />
      </HojaAjustes>

      {/* ── Modal: Región y comuna ───────────────────────── */}
      <HojaAjustes
        visible={modal === 'location'}
        title="Región y comuna de búsqueda"
        onClose={pedirCierreDeHoja}
        error={errorHoja}
        onCerrarError={() => setErrorHoja(null)}
        descartando={descartando}
        onDescartar={descartarHoja}
        onSeguir={() => setDescartando(false)}
      >
        <Text style={styles.modalHint}>
          Se usará como filtro por defecto al buscar partidos.
        </Text>
        <SelectorDeLista
          etiqueta="Región"
          valor={regionInput}
          vacio="Selecciona una región"
          opciones={[TODAS_LAS_REGIONES, ...NOMBRES_DE_REGION]}
          onElegir={(r) => {
            setRegionInput(r);
            if (!getComunasOfRegion(r).includes(comunaInput)) setComunaInput('');
          }}
        />
        <SelectorDeLista
          etiqueta="Comuna"
          valor={comunaInput}
          vacio={regionInput === TODAS_LAS_REGIONES ? 'Todas las comunas' : regionInput ? 'Toda la región' : 'Primero elige una región'}
          opciones={getComunasOfRegion(regionInput).length ? ['', ...getComunasOfRegion(regionInput)] : []}
          onElegir={setComunaInput}
        />
        <Button
          label="Guardar preferencia"
          loading={saving}
          onPress={handleSaveLocation}
          style={{ marginTop: 14 }}
        />
      </HojaAjustes>

      {/* ── Modal: Eliminar cuenta (segundo paso) ────────── */}
      <HojaAjustes
        visible={modal === 'delete'}
        title="Eliminar tu cuenta"
        onClose={pedirCierreDeHoja}
        error={errorHoja}
        onCerrarError={() => setErrorHoja(null)}
        descartando={descartando}
        onDescartar={descartarHoja}
        onSeguir={() => setDescartando(false)}
      >
        {/* Lo que hace de verdad `delete_my_account` (migración 176): lo que
            no se borra es lo de otros, y el registro de pagos, que la
            política de privacidad ya dice que se conserva. */}
        <Text style={styles.modalHint}>
          Es permanente. Se borrarán tu perfil, tus fotos, tus mensajes, tus amistades y tu lugar en tus clubes. Los partidos y las reservas sin pagar que organizabas se cancelarán con aviso. Los partidos ya jugados, los clubes que fundaste y los registros de pagos se conservan sin tu nombre.
        </Text>
        <Text style={styles.modalHint}>
          Si tienes una reserva por jugar ya pagada, saldo a favor o eres el único administrador de un recinto, primero hay que resolver eso: te diremos qué hacer.
        </Text>
        <Text style={styles.modalHint}>
          Para confirmar, escribe {PALABRA_PARA_BORRAR}.
        </Text>
        <Input
          placeholder={PALABRA_PARA_BORRAR}
          value={textoBorrado}
          onChangeText={setTextoBorrado}
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel={`Escribe ${PALABRA_PARA_BORRAR} para confirmar`}
        />
        <Button
          label="Eliminar mi cuenta"
          variant="destructive"
          loading={saving}
          disabled={!confirmaBorrado(textoBorrado)}
          onPress={confirmarBorradoDeCuenta}
          style={{ marginTop: 14 }}
        />
        <Button
          label="Cancelar"
          variant="secondary"
          disabled={saving}
          onPress={cerrarHoja}
          style={{ marginTop: 10 }}
        />
      </HojaAjustes>

      {dialogo}
    </SafeAreaView>
  );
}

// ── Subcomponentes ────────────────────────────────────────────────

function Header({ navigation, subtitle }) {
  return (
    <View style={styles.header}>
      <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
      <View style={{ flex: 1 }}>
        <Text style={styles.headerTitle}>Ajustes</Text>
        {subtitle ? <Text style={styles.headerSubtitle}>{subtitle}</Text> : null}
      </View>
      <NotificationBell />
    </View>
  );
}

// ── Estilos ───────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  headerTitle: {
    fontFamily: F.extraBold,
    color: C.textPrimary,
    fontSize: 19, letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: F.medium,
    color: C.textSecondary,
    fontSize: 12, marginTop: 2,
  },

  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 30 },
  errorTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 16, textAlign: 'center' },
  errorMsg: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  retryBtn: {
    marginTop: 4,
    height: 44,
    paddingHorizontal: 24,
    borderRadius: R.pill,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLabel: { fontFamily: F.extraBold, color: C.textOnGreen, fontSize: 14 },

  avisoFijo: { paddingHorizontal: 16, paddingTop: 6 },
  scroll: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 32, gap: 11 },

  card: { paddingHorizontal: 15, marginBottom: 2 },
  notaSeccion: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12.5, lineHeight: 17, marginTop: 8, marginHorizontal: 4 },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 14,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: C.dividerInner },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  rowTitle: { fontFamily: F.bold, color: C.textPrimary, fontSize: 14 },
  rowSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 11.5, marginTop: 2 },
  rowValue: { fontFamily: F.bold, color: C.textSecondary, fontSize: 13, flexShrink: 1 },

  iconBubble: {
    width: 34, height: 34, borderRadius: 11, flexShrink: 0,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },

  toggleTrack: {
    width: 48, height: 28, borderRadius: 999, padding: 3, flexShrink: 0,
    borderWidth: 1, justifyContent: 'center',
  },
  toggleOn: { backgroundColor: C.green, borderColor: C.greenDeepBorder, alignItems: 'flex-end' },
  toggleOff: { backgroundColor: C.surfaceAlt, borderColor: C.border, alignItems: 'flex-start' },
  toggleKnob: { width: 20, height: 20, borderRadius: 999 },
  toggleKnobOn: { backgroundColor: C.textOnGreen },
  toggleKnobOff: { backgroundColor: '#3A4139' },

  radiusBadge: {
    height: 28, paddingHorizontal: 11, borderRadius: 999,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  radiusBadgeText: { fontFamily: F.extraBold, color: C.green, fontSize: 12.5 },
  radiusSteps: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 10 },
  sliderTicks: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingBottom: 14 },
  tickLabel: { fontFamily: F.semiBold, color: C.textMuted, fontSize: 11 },

  versionText: {
    fontFamily: F.semiBold, color: C.textMuted, fontSize: 11,
    textAlign: 'center', marginTop: 6,
  },

  footerBtns: { gap: 10, marginTop: 22 },
  deleteBtn: {
    height: 48, borderRadius: R.ctaSecondary, borderWidth: 1, borderColor: alfa(C.red, 0.35),
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  deleteBtnText: { fontFamily: F.bold, color: C.red, fontSize: 14.5 },
  descarteTitulo: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 15.5, marginBottom: 6 },

  savingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },

  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.chip,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  selectorLista: { maxHeight: 180, marginTop: 6 },
  selectorOpcion: { paddingHorizontal: 14, paddingVertical: 10 },
  selectorTexto: { flexShrink: 1, color: C.textPrimary, fontSize: 14 },
  modalHint: {
    fontFamily: F.medium, color: C.textSecondary, fontSize: 13, lineHeight: 18, marginBottom: 12,
  },
  forgotLink: { fontFamily: F.semiBold, color: C.green, fontSize: 13 },
  pistaPassword: {
    fontFamily: F.medium, color: C.textMuted, fontSize: 12,
    marginTop: 6, marginLeft: 2,
  },
  otpRow: { flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
  otpBox: {
    textAlign: 'center', // en web la prop del mismo nombre no centra
    width: 44, height: 54, borderRadius: R.iconBtn,
    backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.extraBold, fontSize: 20,
  },
  otpBoxFilled: { borderColor: C.green, backgroundColor: C.shieldBg },
  otpBoxError: { borderColor: C.red },
  otpBackLink: { fontFamily: F.semiBold, color: C.textSecondary, fontSize: 13 },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1, borderColor: C.border,
    borderRadius: R.row,
    paddingHorizontal: 14, paddingVertical: 12,
    color: C.textPrimary, fontFamily: F.medium, fontSize: 14,
  },
});

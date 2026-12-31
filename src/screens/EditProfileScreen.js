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
  Image,
  ActivityIndicator,
  Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Camera,
  Plus,
  X as XIcon,
  Images,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { Card, SectionLabel, Button, IconButton } from '../components/reservas/ui';
import NotificationBell from '../components/NotificationBell';
import BannerBackdrop from '../components/ds/BannerBackdrop';
import Banner from '../components/Banner';
import { getMyProfileWithStatus, updateMyProfile, guardarFechaNacimiento, miFechaNacimiento } from '../services/profile';
import {
  pickImage,
  uploadAvatarFile,
  uploadBannerFile,
  removeAvatarBucketFile,
  pathFromPublicUrl,
} from '../services/storage';
import {
  getProfilePhotos,
  uploadGalleryPhoto,
  deleteProfilePhoto,
  MAX_PHOTOS,
} from '../services/gallery';
import { isSupabaseConfigured } from '../services/supabase';
import { REGIONES, getComunasOfRegion } from '../data/regiones-chile';
import { OPCIONES_MODALIDAD, OPCIONES_NIVEL, inicialDe, modalidadesDe, alternarModalidad } from '../utils/playerMeta';
import { validarImagenElegida, commitProfileSave, getProfileLoadStatus } from '../utils/profileEdit';
import AjustarFotoSheet, { AJUSTE_PROPIO } from '../components/AjustarFotoSheet';
import { validarFechaNacimiento, fechaLegible } from '../utils/fechaNacimiento';
import CampoFechaNacimiento, { FECHA_VACIA } from '../components/CampoFechaNacimiento';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { useAuth } from '../contexts/AuthContext';
import { guardarMiNombre } from '../services/auth';
import { limpiarNombre } from '../utils/saludo';
import { textoDeFalloDeCarga } from '../utils/errorDeCarga';

const POSICIONES = [
  { value: 'arquero', label: 'Arquero' },
  { value: 'defensa', label: 'Defensa' },
  { value: 'lateral', label: 'Lateral' },
  { value: 'volante', label: 'Volante' },
  { value: 'medio', label: 'Mediocampista' },
  { value: 'delantero', label: 'Delantero' },
  { value: 'sin_definir', label: 'Sin definir' },
];

const FLANCOS = [
  { value: 'derecho', label: 'Derecho' },
  { value: 'izquierdo', label: 'Izquierdo' },
  { value: 'ambos', label: 'Ambos' },
];

// ── Subcomponentes propios de esta pantalla ───────────────────────

function Pill({ label, active, onPress, disabled, flex }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      // La web ignora `accessibilityState`: sin esto el lector no dice cuál está marcada.
      aria-pressed={!!active}
      style={({ pressed }) => [
        styles.pill,
        flex && { flex: 1 },
        active ? styles.pillActive : styles.pillIdle,
        disabled && styles.pillDisabled,
        pressed && !disabled && { opacity: 0.8 },
      ]}
    >
      <Text style={[styles.pillText, active && styles.pillTextActive]} numberOfLines={1}>
        {active ? `✓ ${label}` : label}
      </Text>
    </Pressable>
  );
}

function NivelRow({ label, sub, active, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      // Botón con estado y no «radio»: tocar el elegido lo quita.
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      aria-pressed={!!active}
      accessibilityLabel={`${label}, ${sub}`}
      style={({ pressed }) => [styles.nivelRow, active && styles.nivelRowActive, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.nivelDot, active && styles.nivelDotActive]}>
        {active ? <View style={styles.nivelDotInner} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.nivelLabel}>{label}</Text>
        <Text style={styles.nivelSub}>{sub}</Text>
      </View>
    </Pressable>
  );
}

function FieldLabel({ children }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}

function Divider() {
  return <View style={styles.divider} />;
}

export default function EditProfileScreen({ navigation, route }) {
  // `window.confirm` no abre nada en web: diálogo propio de la app.
  const { confirmar, dialogo } = useConfirmacion();
  const [loadStatus, setLoadStatus] = useState('loading'); // 'loading' | 'error' | 'ready'
  const [loadError, setLoadError] = useState(null);
  const [initialProfile, setInitialProfile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);
  // El aviso vive arriba y «Guardar cambios» abajo: sin subir, un error quedaba
  // fuera de la vista y parecía que el botón no hacía nada.
  const scrollRef = useRef(null);
  useEffect(() => {
    if (banner?.type === 'error') scrollRef.current?.scrollTo?.({ y: 0, animated: true });
  }, [banner]);

  // «Añadir» desde el perfil llega directo a la galería, que está al final.
  // Una sola vez: si no, cada cambio de alto volvería a bajar la pantalla.
  const yaBajo = useRef(false);
  const irALaGaleria = (e) => {
    if (route?.params?.seccion !== 'galeria' || yaBajo.current) return;
    yaBajo.current = true;
    scrollRef.current?.scrollTo?.({ y: e.nativeEvent.layout.y, animated: false });
  };

  const [username, setUsername] = useState('');
  // Privado: vive en los metadatos de la cuenta, no en `profiles` (utils/saludo.js).
  const { user } = useAuth();
  const nombreGuardado = limpiarNombre(user?.user_metadata?.nombre);
  const [nombre, setNombre] = useState(nombreGuardado || '');
  // La edad la calcula el servidor desde la fecha de nacimiento (migración 238).
  // La fecha se da una sola vez: cambiarla a gusto era la forma de saltarse el
  // rango de edad de un partido.
  const edad = initialProfile?.edad ?? null;
  const [fechaGuardada, setFechaGuardada] = useState(null);
  // «No se pudo consultar» no es «no la has puesto»: ni se pide de nuevo la
  // fecha ni se dice que no hay fotos.
  const [fechaFallo, setFechaFallo] = useState(false);
  const [fotosFallo, setFotosFallo] = useState(false);
  const [nacimiento, setNacimiento] = useState(FECHA_VACIA);
  const escribioFecha = Boolean(nacimiento.dd || nacimiento.mm || nacimiento.yyyy);
  const [bio, setBio] = useState('');
  const [posiciones, setPosiciones] = useState(['sin_definir']);
  const [flanco, setFlanco] = useState(null); // null: no lo ha elegido
  const [region, setRegion] = useState('');
  const [comuna, setComuna] = useState('');
  const [fotoUrl, setFotoUrl] = useState(null);
  // Quitar queda como cambio local, igual que elegir una nueva: se aplica al
  // guardar. La marca es que ya no hay url y el perfil guardado sí la tenía.
  const [bannerUrl, setBannerUrl] = useState(null);
  const [modalidad, setModalidad] = useState(null);
  const [nivel, setNivel] = useState(null);

  // Avatar y portada nuevos quedan como cambio LOCAL (solo el asset elegido,
  // sin subir nada) hasta que se confirme con «Guardar cambios».
  const [pendingAvatar, setPendingAvatar] = useState(null);
  const [pendingBanner, setPendingBanner] = useState(null);
  // En la web la foto pasa por «Ajusta la foto» (agrandar, achicar y mover)
  // antes de quedar elegida; en la app nativa ya la recortó el selector.
  const [porAjustar, setPorAjustar] = useState(null);

  const [regionOpen, setRegionOpen] = useState(false);
  const [comunaOpen, setComunaOpen] = useState(false);

  // Galería
  const [userId, setUserId] = useState(null);
  const [galleryPhotos, setGalleryPhotos] = useState([]);
  const [uploadingGallery, setUploadingGallery] = useState(false);

  const ponerFecha = ({ fecha, error }) => {
    setFechaFallo(!!error);
    if (!error) setFechaGuardada(fecha);
  };

  const cargarFecha = async () => ponerFecha(await miFechaNacimiento());

  const cargarFotos = async (id) => {
    const { data: photos, error } = await getProfilePhotos(id);
    setFotosFallo(!!error);
    if (!error) setGalleryPhotos(photos || []);
  };

  const loadProfile = async () => {
    setLoadStatus('loading');
    setLoadError(null);
    const [{ data: p, error }, nacimientoGuardado] = await Promise.all([getMyProfileWithStatus(), miFechaNacimiento()]);
    if (error) {
      setLoadError(error);
      setLoadStatus(getProfileLoadStatus({ loading: false, error }));
      return;
    }
    setInitialProfile(p);
    if (p) {
      setUserId(p.id);
      setUsername(p.username || '');
      ponerFecha(nacimientoGuardado);
      setBio(p.bio || '');
      if (Array.isArray(p.posicion_preferida) && p.posicion_preferida.length) {
        setPosiciones(p.posicion_preferida);
      } else if (typeof p.posicion_preferida === 'string') {
        setPosiciones([p.posicion_preferida]);
      } else {
        setPosiciones(['sin_definir']);
      }
      setFlanco(p.flanco || null);
      setRegion(p.region || '');
      setComuna(p.comuna || '');
      setFotoUrl(p.foto_url || null);
      setBannerUrl(p.banner_url || null);
      setModalidad(p.modalidad || null);
      setNivel(p.nivel || null);
      setPendingAvatar(null);
      setPendingBanner(null);

      await cargarFotos(p.id);
    }
    setLoadStatus('ready');
  };

  useEffect(() => {
    loadProfile();
  }, []);

  // ---- Elegir portada (queda como cambio local, no se sube todavía) ----
  const handlePickBanner = async () => {
    const { ok, asset, reason } = await pickImage({ aspect: [16, 9], quality: 0.85, base64: false });
    if (!ok) {
      if (reason && reason !== 'Cancelado') {
        setBanner({ type: 'error', title: 'No pude abrir tus fotos', message: reason });
      }
      return;
    }
    const { ok: valid, reason: invalidReason } = validarImagenElegida(asset);
    if (!valid) {
      setBanner({ type: 'error', title: 'Imagen no válida', message: invalidReason });
      return;
    }
    if (AJUSTE_PROPIO) setPorAjustar({ asset, proporcion: 16 / 9, destino: 'portada' });
    else setPendingBanner(asset);
    setBanner(null);
  };

  // ---- Elegir foto de perfil (queda como cambio local, no se sube todavía) ----
  const handlePickAvatar = async () => {
    const { ok, asset, reason } = await pickImage({ aspect: [1, 1], quality: 0.9, base64: false });
    if (!ok) {
      if (reason && reason !== 'Cancelado') {
        setBanner({ type: 'error', title: 'No pude abrir tus fotos', message: reason });
      }
      return;
    }
    const { ok: valid, reason: invalidReason } = validarImagenElegida(asset);
    if (!valid) {
      setBanner({ type: 'error', title: 'Imagen no válida', message: invalidReason });
      return;
    }
    if (AJUSTE_PROPIO) setPorAjustar({ asset, proporcion: 1, destino: 'avatar' });
    else setPendingAvatar(asset);
    setBanner(null);
  };

  // ---- Galería (cada foto se sube de inmediato; es independiente del formulario) ----
  const handleAddGalleryPhoto = async () => {
    if (uploadingGallery || !userId) return;
    if (galleryPhotos.length >= MAX_PHOTOS) {
      setBanner({ type: 'info', title: 'Límite alcanzado', message: `Máximo ${MAX_PHOTOS} fotos por perfil.` });
      return;
    }
    const { ok, asset, reason } = await pickImage({ aspect: [1, 1], quality: 0.9, base64: false });
    if (!ok) {
      if (reason && reason !== 'Cancelado') {
        setBanner({ type: 'error', title: 'No pude abrir tus fotos', message: reason });
      }
      return;
    }
    const { ok: valid, reason: invalidReason } = validarImagenElegida(asset);
    if (!valid) {
      setBanner({ type: 'error', title: 'Imagen no válida', message: invalidReason });
      return;
    }
    setUploadingGallery(true);
    const { data, error } = await uploadGalleryPhoto(asset, userId);
    setUploadingGallery(false);
    if (error) {
      setBanner({ type: 'error', title: 'No pude subir la foto', message: error.message || '' });
      return;
    }
    setGalleryPhotos((prev) => [data, ...prev]);
    const aviso = { type: 'success', title: 'Foto agregada', message: '' };
    setBanner(aviso);
    setTimeout(() => setBanner((b) => (b === aviso ? null : b)), 2500);
  };

  const handleDeleteGalleryPhoto = (photo) => {
    const doDelete = async () => {
      const { error } = await deleteProfilePhoto(photo.id, photo.photo_url, userId);
      if (error) {
        setBanner({ type: 'error', title: 'No pude eliminar la foto', message: error.message || '' });
        return;
      }
      setGalleryPhotos((prev) => prev.filter((p) => p.id !== photo.id));
    };

    // Un solo diálogo para los dos lados: `window.confirm` no abre nada en
    // web, así que ahí la foto no se borraba nunca y no se decía por qué.
    confirmar('Eliminar foto', '¿Seguro que quieres eliminar esta foto de tu galería?',
      doDelete, { confirmar: 'Eliminar' });
  };

  const comunasOfRegion = region ? getComunasOfRegion(region) : [];

  const togglePosicion = (val) => {
    // «Sin definir» y una posición real se excluyen.
    if (val === 'sin_definir') { setPosiciones(['sin_definir']); return; }
    setPosiciones((prev) => {
      // Si solo queda 1 y la deseleccionan, dejamos 'sin_definir'
      if (prev.includes(val)) {
        const next = prev.filter((x) => x !== val);
        return next.length === 0 ? ['sin_definir'] : next;
      }
      // Si tenemos solo 'sin_definir' y agregan otra real, sacamos 'sin_definir'
      const cleaned = prev.filter((x) => x !== 'sin_definir');
      // Tope razonable de 4 posiciones simultáneas
      if (cleaned.length >= 4) return prev;
      return [...cleaned, val];
    });
  };

  const quitaFoto = !pendingAvatar && !fotoUrl && !!initialProfile?.foto_url;
  const quitaPortada = !pendingBanner && !bannerUrl && !!initialProfile?.banner_url;

  const validate = () => {
    // Las reglas son para un @ nuevo: el que ya tiene no le impide guardar.
    if (username.trim() !== (initialProfile?.username || '')) {
      if (!username.trim()) return 'El @usuario no puede estar vacío';
      if (username.length < 3) return 'El @usuario debe tener al menos 3 caracteres';
      if (username.length > 20) return 'El @usuario no puede tener más de 20 caracteres';
      if (!/^[a-zA-Z0-9_]+$/.test(username))
        return 'El @usuario solo puede tener letras, números y guion bajo';
    }
    // Es opcional acá: sólo se valida si empezó a escribirla.
    if (escribioFecha) {
      const r = validarFechaNacimiento(nacimiento.dd, nacimiento.mm, nacimiento.yyyy);
      if (!r.ok) return r.reason;
    }
    if (!posiciones || posiciones.length === 0) return 'Elige al menos una posición';
    return null;
  };

  const handleSave = async () => {
    setBanner(null);
    const err = validate();
    if (err) {
      setBanner({ type: 'error', title: 'Revisa el formulario', message: err });
      return;
    }

    if (!isSupabaseConfigured) {
      setBanner({
        type: 'info',
        title: 'Modo demo',
        message: 'Sin Supabase no podemos guardar.',
      });
      return;
    }

    setSaving(true);
    // Primero la fecha: si el servidor no la acepta, no queda nada a medias.
    if (escribioFecha) {
      const { fecha } = validarFechaNacimiento(nacimiento.dd, nacimiento.mm, nacimiento.yyyy);
      const { edad: nueva, error: errFecha } = await guardarFechaNacimiento(fecha);
      if (errFecha) {
        setSaving(false);
        setBanner({ type: 'error', title: 'No pudimos guardar tu fecha de nacimiento', message: errFecha.message });
        return;
      }
      setFechaGuardada(fecha);
      setNacimiento(FECHA_VACIA);
      setInitialProfile((prev) => (prev ? { ...prev, edad: nueva } : prev));
    }
    const { error, newAvatarUrl, newBannerUrl } = await commitProfileSave({
      pendingAvatar,
      pendingBanner,
      quitarAvatar: quitaFoto,
      quitarBanner: quitaPortada,
      oldAvatarPath: pathFromPublicUrl(initialProfile?.foto_url, 'avatars'),
      oldBannerPath: pathFromPublicUrl(initialProfile?.banner_url, 'avatars'),
      uploadAvatarFile,
      uploadBannerFile,
      updateProfile: ({ foto_url, banner_url }) => {
        const patch = {
          // Sólo si cambió: el servidor asignó alguno que hoy no pasaría la regla.
          ...(username.trim() !== (initialProfile?.username || '') ? { username: username.trim() } : {}),
          bio: bio.trim() || null,
          posicion_preferida: posiciones,
          flanco: flanco || null,
          region: region || null,
          comuna: comuna || null,
          modalidad: modalidad || null,
          nivel: nivel || null,
        };
        // Solo se incluyen si hay una foto/portada nueva: así no se toca la
        // columna existente cuando el usuario no cambió esa imagen.
        if (foto_url !== undefined) patch.foto_url = foto_url;
        if (banner_url !== undefined) patch.banner_url = banner_url;
        // Cambió de región: la preferencia de búsqueda guardada en Ajustes era
        // de la anterior y Partidos seguía abriendo allá.
        if (region && initialProfile?.region && region !== initialProfile.region && initialProfile.pref_region) {
          patch.pref_region = null;
          patch.pref_comuna = null;
        }
        return updateMyProfile(patch);
      },
      removeFile: removeAvatarBucketFile,
    });
    setSaving(false);

    if (error) {
      const code = error.code || '';
      const msg = error.message || '';
      let userMsg = 'No pudimos guardar';
      // Postgres unique violation
      if (code === '23505' || /duplicate|unique/i.test(msg)) {
        if (/username|profiles_username_ci_idx/i.test(msg)) {
          userMsg = 'Ese @usuario ya está tomado, elige otro.';
        } else {
          userMsg = 'Hay un valor duplicado en el formulario.';
        }
      } else if (msg) {
        userMsg = msg;
      }
      // El perfil anterior no se tocó y los archivos huérfanos ya se
      // limpiaron dentro de commitProfileSave; el asset local elegido queda
      // disponible para reintentar sin tener que elegirlo de nuevo.
      setBanner({ type: 'error', title: 'No pudimos guardar', message: userMsg });
      return;
    }

    // Recién ahora, con el guardado confirmado, se reemplaza lo que se veía.
    if (newAvatarUrl) {
      setFotoUrl(newAvatarUrl);
      setPendingAvatar(null);
    }
    if (newBannerUrl) {
      setBannerUrl(newBannerUrl);
      setPendingBanner(null);
    }
    setInitialProfile((prev) => (prev ? { ...prev, foto_url: newAvatarUrl || (quitaFoto ? null : prev.foto_url), banner_url: newBannerUrl || (quitaPortada ? null : prev.banner_url) } : prev));

    // El nombre va aparte (metadatos de la cuenta) y sólo si cambió.
    if (limpiarNombre(nombre) !== nombreGuardado) {
      const { error: errNombre } = await guardarMiNombre(nombre);
      if (errNombre) {
        setBanner({
          type: 'error',
          title: 'Guardamos tu perfil, pero no tu nombre',
          message: 'Revisa tu conexión e inténtalo de nuevo.',
        });
        return;
      }
    }

    setBanner({
      type: 'success',
      title: '¡Perfil actualizado!',
      message: 'Tus cambios quedaron guardados.',
    });
    salirSinPreguntar();
    setTimeout(() => navigation.goBack(), 800);
  };

  // «Atrás», el gesto de iOS o el atrás del navegador cerraban la pantalla y
  // se perdía todo lo escrito (y la foto o portada elegidas, que aún no se
  // suben). Se compara con el perfil tal como se cargó.
  const hayCambios = (() => {
    if (loadStatus !== 'ready' || !initialProfile) return false;
    if (pendingAvatar || pendingBanner || quitaFoto || quitaPortada) return true;
    const p = initialProfile;
    const posIniciales = Array.isArray(p.posicion_preferida) && p.posicion_preferida.length
      ? p.posicion_preferida
      : typeof p.posicion_preferida === 'string' ? [p.posicion_preferida] : ['sin_definir'];
    return (
      username !== (p.username || '')
      || limpiarNombre(nombre) !== nombreGuardado
      || escribioFecha
      || bio !== (p.bio || '')
      || posiciones.join('|') !== posIniciales.join('|')
      || (flanco || null) !== (p.flanco || null)
      || region !== (p.region || '')
      || comuna !== (p.comuna || '')
      || (modalidad || null) !== (p.modalidad || null)
      || (nivel || null) !== (p.nivel || null)
    );
  })();
  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: hayCambios && !saving,
    confirmar,
    titulo: '¿Salir sin guardar?',
    mensaje: 'Tienes cambios en tu perfil que aún no se guardan.',
  });

  const posTope = posiciones.filter((p) => p !== 'sin_definir').length >= 4;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.root}
    >
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Editar perfil</Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>Así te ven los demás jugadores</Text>
          </View>
          <NotificationBell />
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {banner && (
            <Banner
              type={banner.type}
              title={banner.title}
              message={banner.message}
              onClose={() => setBanner(null)}
            />
          )}

          {loadStatus === 'loading' ? (
            <View style={styles.center}>
              <ActivityIndicator color={C.green} />
            </View>
          ) : loadStatus === 'error' ? (
            <View style={styles.center}>
              <AlertTriangle color={C.red} size={30} strokeWidth={1.8} />
              <Text style={styles.errorTitle}>No pudimos cargar tu perfil</Text>
              <Text style={styles.errorMsg}>
                {textoDeFalloDeCarga(loadError)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={loadProfile}
                style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.85 }]}
              >
                <Text style={styles.retryLabel}>Reintentar</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {/* Portada + avatar */}
              <View style={styles.identityCard}>
                <Pressable
                  onPress={handlePickBanner}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel={bannerUrl || pendingBanner ? 'Cambiar la portada' : 'Subir una portada'}
                  style={styles.bannerTap}
                >
                  {pendingBanner ? (
                    <Image source={{ uri: pendingBanner.uri }} style={styles.bannerImg} resizeMode="cover" />
                  ) : bannerUrl ? (
                    <Image source={{ uri: bannerUrl }} style={styles.bannerImg} resizeMode="cover" />
                  ) : (
                    <BannerBackdrop variant="empty" />
                  )}
                  {(bannerUrl || pendingBanner) ? (
                    <View style={styles.bannerChip}>
                      <Camera color="#D2D8D3" size={13} strokeWidth={2} />
                      <Text style={styles.bannerChipText}>Cambiar portada</Text>
                    </View>
                  ) : (
                    <View style={styles.bannerChip}>
                      <Camera color="#D2D8D3" size={15} strokeWidth={1.9} />
                      <Text style={styles.bannerChipText}>Subir portada</Text>
                    </View>
                  )}
                </Pressable>

                <View style={styles.avatarWrap}>
                  <Pressable
                    onPress={handlePickAvatar}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel="Cambiar tu foto de perfil"
                    style={({ pressed }) => [styles.avatarBig, pressed && { opacity: 0.88 }]}
                  >
                    {pendingAvatar ? (
                      <Image source={{ uri: pendingAvatar.uri }} style={styles.avatarImage} />
                    ) : fotoUrl ? (
                      <Image source={{ uri: fotoUrl }} style={styles.avatarImage} />
                    ) : (
                      <Text style={styles.avatarInitial}>{inicialDe({ username })}</Text>
                    )}
                    <View style={styles.avatarEditBtn}>
                      {saving && pendingAvatar ? (
                        <ActivityIndicator color={C.textOnGreen} size="small" />
                      ) : (
                        <Camera color={C.textOnGreen} size={14} strokeWidth={2.2} />
                      )}
                    </View>
                  </Pressable>
                  <Text style={styles.avatarHint}>
                    {pendingAvatar
                      ? 'Foto lista — pulsa «Guardar cambios» para aplicarla'
                      : quitaFoto || quitaPortada
                      ? 'Pulsa «Guardar cambios» para quitarla'
                      : 'Toca el avatar para cambiar tu foto'}
                  </Text>
                  {fotoUrl || pendingAvatar || bannerUrl || pendingBanner ? (
                    <View style={styles.quitarFila}>
                      {fotoUrl || pendingAvatar ? (
                        <Pressable
                          onPress={() => { setPendingAvatar(null); if (!pendingAvatar) setFotoUrl(null); }}
                          disabled={saving}
                          accessibilityRole="button"
                          hitSlop={8}
                        >
                          <Text style={styles.quitarTexto}>{pendingAvatar ? 'Descartar foto nueva' : 'Quitar foto'}</Text>
                        </Pressable>
                      ) : null}
                      {bannerUrl || pendingBanner ? (
                        <Pressable
                          onPress={() => { setPendingBanner(null); if (!pendingBanner) setBannerUrl(null); }}
                          disabled={saving}
                          accessibilityRole="button"
                          hitSlop={8}
                        >
                          <Text style={styles.quitarTexto}>{pendingBanner ? 'Descartar portada nueva' : 'Quitar portada'}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Identidad */}
              <SectionLabel>Identidad</SectionLabel>
              <Card>
                <FieldLabel>Tu nombre</FieldLabel>
                <TextInput
                  style={styles.input}
                  value={nombre}
                  onChangeText={(v) => setNombre(v.slice(0, 60))}
                  autoCapitalize="words"
                  maxLength={60}
                />
                <Text style={styles.fieldHint}>
                  Solo lo ves tú: lo usamos para saludarte. Los demás ven tu @usuario.
                </Text>

                <FieldLabel>@usuario</FieldLabel>
                <TextInput
                  style={styles.input}
                  placeholder="@usuario"
                  placeholderTextColor={C.textMuted}
                  value={username}
                  onChangeText={(v) => setUsername(v.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={20}
                />
                <Text style={styles.fieldHint}>
                  Letras, números y guion bajo. No distingue mayúsculas al detectar duplicados.
                </Text>

                <View style={{ marginTop: 16 }}>
                  <FieldLabel>Fecha de nacimiento</FieldLabel>
                  {fechaGuardada ? (
                    <>
                      <Text style={styles.fechaFija}>
                        {fechaLegible(fechaGuardada)}{edad != null ? ` · ${edad} años` : ''}
                      </Text>
                      <Text
                        style={styles.fieldHint}
                        accessibilityRole="link"
                        onPress={() => navigation.navigate('ReportarProblema')}
                      >
                        Solo la ves tú; los demás ven tu edad. ¿Está mal?{' '}
                        <Text style={{ color: C.green }}>Escríbenos</Text>
                      </Text>
                    </>
                  ) : fechaFallo ? (
                    <>
                      <Text style={styles.fieldHint}>No pudimos cargar tu fecha de nacimiento.</Text>
                      <Text style={styles.reintentar} accessibilityRole="button" onPress={cargarFecha}>
                        Reintentar
                      </Text>
                    </>
                  ) : (
                    <>
                      <CampoFechaNacimiento valor={nacimiento} onCambio={setNacimiento} inputStyle={styles.input} />
                      <Text style={styles.fieldHint}>
                        {edad != null
                          ? `Hoy tu perfil dice ${edad} años. Con tu fecha, la edad se actualiza sola en cada cumpleaños. `
                          : ''}
                        Se guarda una sola vez y solo la ves tú; los demás ven tu edad.
                      </Text>
                    </>
                  )}
                </View>

                <View style={styles.row2}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <FieldLabel>Flanco preferido</FieldLabel>
                    <View style={styles.pillRow}>
                      {FLANCOS.map((f) => (
                        <Pill
                          key={f.value}
                          label={f.label}
                          active={flanco === f.value}
                          onPress={() => setFlanco((v) => (v === f.value ? null : f.value))}
                          flex
                        />
                      ))}
                    </View>
                  </View>
                </View>
              </Card>

              {/* Juego */}
              <SectionLabel>Juego</SectionLabel>
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.blockTitle}>Posiciones preferidas</Text>
                  <View style={[styles.countBadge, posTope && styles.countBadgeFull]}>
                    <Text style={[styles.countBadgeText, posTope && styles.countBadgeTextFull]}>
                      {posiciones.filter((p) => p !== 'sin_definir').length} de 4
                    </Text>
                  </View>
                </View>
                <View style={styles.wrapPills}>
                  {POSICIONES.map((p) => {
                    const selected = posiciones.includes(p.value);
                    return (
                      <Pill
                        key={p.value}
                        label={p.label}
                        active={selected}
                        disabled={!selected && posTope}
                        onPress={() => togglePosicion(p.value)}
                      />
                    );
                  })}
                </View>

                <Divider />

                <Text style={styles.blockTitle}>Modalidad que juegas</Text>
                <View style={styles.wrapPills}>
                  {OPCIONES_MODALIDAD.map((op) => (
                    <Pill
                      key={op.value}
                      label={op.label}
                      active={modalidadesDe(modalidad).includes(op.value)}
                      onPress={() => setModalidad(alternarModalidad(modalidad, op.value))}
                    />
                  ))}
                </View>
                <Text style={styles.fieldHint}>
                  Marca una o varias. Se muestra en tu perfil.
                </Text>

                <Divider />

                <Text style={styles.blockTitle}>Tu nivel</Text>
                <View style={{ gap: 8, marginTop: 11 }}>
                  {OPCIONES_NIVEL.map((op) => (
                    <NivelRow
                      key={op.value}
                      label={op.label}
                      sub={op.hint}
                      active={nivel === op.value}
                      onPress={() => setNivel(nivel === op.value ? null : op.value)}
                    />
                  ))}
                </View>
                <Text style={styles.fieldHint}>
                  Lo declaras tú; no es un ranking calculado. Si no eliges, tu perfil dice «Sin nivel».
                </Text>
              </Card>

              {/* Descripción */}
              <SectionLabel>Descripción</SectionLabel>
              <Card>
                <TextInput
                  style={styles.textarea}
                  placeholder="Cuenta tu trayectoria, en qué ligas jugaste, qué buscas en un partido…"
                  placeholderTextColor={C.textMuted}
                  value={bio}
                  onChangeText={setBio}
                  multiline
                  numberOfLines={4}
                  maxLength={400}
                  textAlignVertical="top"
                />
                <Text style={styles.charCount}>{bio.length}/400</Text>
              </Card>

              {/* Ubicación */}
              <SectionLabel>Ubicación habitual</SectionLabel>
              <Card>
                <Text style={styles.locationHint}>
                  Te ayuda a encontrar partidos cerca de donde sueles jugar.
                </Text>

                <FieldLabel>Región</FieldLabel>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { setRegionOpen(!regionOpen); setComunaOpen(false); }}
                  style={styles.pickerRow}
                >
                  <Text style={styles.pickerText} numberOfLines={1}>
                    {region || 'Selecciona una región'}
                  </Text>
                  <ChevronDown color={C.textMuted} size={17} />
                </Pressable>
                {regionOpen && (
                  <View style={styles.pickerList}>
                    <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
                      {REGIONES.map((r) => (
                        <Pressable
                          accessibilityRole="button" accessibilityState={{ selected: r.nombre === region }}
                          key={r.nombre}
                          onPress={() => {
                            setRegion(r.nombre);
                            if (!r.comunas.includes(comuna)) setComuna('');
                            setRegionOpen(false);
                          }}
                          style={[styles.pickerOption, r.nombre === region && styles.pickerOptionActive]}
                        >
                          <Text
                            style={[styles.pickerOptionText, r.nombre === region && styles.pickerOptionTextActive]}
                            numberOfLines={1}
                          >
                            {r.nombre} ({r.codigo})
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                )}

                <FieldLabel>Comuna</FieldLabel>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { if (!region) return; setComunaOpen(!comunaOpen); setRegionOpen(false); }}
                  style={[styles.pickerRow, !region && { opacity: 0.5 }]}
                >
                  <Text style={styles.pickerText}>
                    {comuna || (region ? 'Selecciona una comuna' : 'Primero elige una región')}
                  </Text>
                  <ChevronDown color={C.textMuted} size={17} />
                </Pressable>
                {comunaOpen && region && (
                  <View style={styles.pickerList}>
                    <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
                      {comunasOfRegion.map((c) => (
                        <Pressable
                          accessibilityRole="button" accessibilityState={{ selected: c === comuna }}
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
              </Card>

              {/* Galería */}
              <View onLayout={irALaGaleria} />
              <View style={styles.rowBetween}>
                <SectionLabel>Galería de fotos</SectionLabel>
                {fotosFallo ? null : (
                  <Text style={styles.galleryCount}>{galleryPhotos.length} de {MAX_PHOTOS}</Text>
                )}
              </View>
              <Card>
                {fotosFallo ? (
                  <>
                    <Text style={styles.fieldHint}>No pudimos cargar tus fotos.</Text>
                    <Text style={styles.reintentar} accessibilityRole="button" onPress={() => cargarFotos(userId)}>
                      Reintentar
                    </Text>
                  </>
                ) : (
                <>
                <View style={editGalleryStyles.grid}>
                  {galleryPhotos.map((photo) => (
                    <View key={photo.id} style={editGalleryStyles.thumbWrap}>
                      <Image source={{ uri: photo.photo_url }} style={editGalleryStyles.thumb} resizeMode="cover" />
                      <Pressable
                        onPress={() => handleDeleteGalleryPhoto(photo)}
                        style={editGalleryStyles.deleteBtn}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel="Eliminar esta foto"
                      >
                        <XIcon color="#D2D8D3" size={12} strokeWidth={2.6} />
                      </Pressable>
                    </View>
                  ))}
                  {galleryPhotos.length < MAX_PHOTOS && (
                    <Pressable
                      onPress={handleAddGalleryPhoto}
                      disabled={uploadingGallery}
                      accessibilityRole="button"
                      accessibilityLabel="Añadir foto a la galería"
                      style={({ pressed }) => [
                        editGalleryStyles.addTile,
                        pressed && { opacity: 0.75 },
                        uploadingGallery && { opacity: 0.5 },
                      ]}
                    >
                      {uploadingGallery ? (
                        <ActivityIndicator color={C.green} size="small" />
                      ) : (
                        <>
                          <Plus color={C.green} size={20} strokeWidth={2} />
                          <Text style={editGalleryStyles.addLabel}>Añadir foto</Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>
                {galleryPhotos.length === 0 && (
                  <View style={editGalleryStyles.emptyRow}>
                    <Images color={C.textMuted} size={14} />
                    <Text style={editGalleryStyles.emptyText}>Aún no subes fotos a tu galería</Text>
                  </View>
                )}
                </>
                )}
              </Card>

              <View style={styles.footerSpace} />
            </>
          )}
        </ScrollView>

        {loadStatus === 'ready' && (
          <View style={styles.footer}>
            <Button
              label={saving ? 'Guardando…' : 'Guardar cambios'}
              onPress={handleSave}
              loading={saving}
              disabled={saving}
            />
          </View>
        )}
      </SafeAreaView>

      <AjustarFotoSheet
        visible={!!porAjustar}
        asset={porAjustar?.asset}
        proporcion={porAjustar?.proporcion}
        redonda={porAjustar?.destino === 'avatar'}
        titulo={porAjustar?.destino === 'avatar' ? 'Ajusta tu foto' : 'Ajusta tu portada'}
        maxDimension={porAjustar?.destino === 'avatar' ? 800 : 1600}
        onCancelar={() => setPorAjustar(null)}
        onListo={(foto) => {
          if (porAjustar?.destino === 'avatar') setPendingAvatar(foto);
          else setPendingBanner(foto);
          setPorAjustar(null);
        }}
      />

      {dialogo}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 19, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },

  scroll: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8, gap: 11 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60, paddingHorizontal: 24, gap: 12 },
  errorTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 16, textAlign: 'center' },
  errorMsg: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  retryBtn: {
    marginTop: 4, height: 44, paddingHorizontal: 24, borderRadius: R.pill,
    backgroundColor: C.green, alignItems: 'center', justifyContent: 'center',
  },
  retryLabel: { fontFamily: F.extraBold, color: C.textOnGreen, fontSize: 14 },

  identityCard: {
    borderRadius: R.card, overflow: 'hidden', borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
  },
  bannerTap: { height: 104, alignItems: 'center', justifyContent: 'center' },
  bannerImg: { ...StyleSheet.absoluteFillObject },
  bannerChip: {
    flexDirection: 'row', alignItems: 'center', gap: 8, height: 34, paddingHorizontal: 13,
    borderRadius: R.pill, backgroundColor: 'rgba(8,10,8,0.8)', borderWidth: 1, borderColor: '#3A4139',
  },
  bannerChipText: { fontFamily: F.bold, color: '#D2D8D3', fontSize: 12 },

  avatarWrap: { paddingHorizontal: 16, paddingBottom: 18, marginTop: -34, alignItems: 'center' },
  avatarBig: {
    width: 84, height: 84, borderRadius: 42, backgroundColor: C.surfaceAlt,
    borderWidth: 3, borderColor: C.green, alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden', position: 'relative',
  },
  avatarImage: { width: '100%', height: '100%' },
  avatarInitial: { fontFamily: F.extraBold, color: C.textSecondary, fontSize: 26 },
  avatarEditBtn: {
    position: 'absolute', bottom: -2, right: -2, width: 30, height: 30, borderRadius: 15,
    backgroundColor: C.green, borderWidth: 3, borderColor: C.surface, alignItems: 'center', justifyContent: 'center',
  },
  quitarFila: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 18, marginTop: 12 },
  quitarTexto: { fontFamily: F.bold, color: C.textSecondary, fontSize: 12.5, textDecorationLine: 'underline' },
  avatarHint: { fontFamily: F.medium, color: C.textMuted, fontSize: 11.5, marginTop: 10, textAlign: 'center' },

  fieldLabel: { fontFamily: F.bold, color: C.textSecondary, fontSize: 12, marginTop: 14 },
  input: {
    height: 48, marginTop: 9, paddingHorizontal: 14, borderRadius: R.iconBtn,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
    color: C.textPrimary, fontFamily: F.bold, fontSize: 14.5,
  },
  fieldHint: { fontFamily: F.medium, color: C.textMuted, fontSize: 11, lineHeight: 15, marginTop: 8 },
  reintentar: { fontFamily: F.bold, color: C.green, fontSize: 12.5, marginTop: 8 },
  fechaFija: { fontFamily: F.semiBold, color: C.textPrimary, fontSize: 15, marginTop: 9 },
  row2: { flexDirection: 'row', gap: 11, marginTop: 16 },

  pillRow: { flexDirection: 'row', gap: 6, marginTop: 9 },
  wrapPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 11 },
  pill: {
    height: 36, paddingHorizontal: 13, borderRadius: 12, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  pillActive: { backgroundColor: C.shieldBg, borderColor: C.green },
  pillIdle: { backgroundColor: C.surfaceAlt, borderColor: C.border },
  pillDisabled: { opacity: 0.4 },
  pillText: { fontFamily: F.extraBold, color: C.textSecondary, fontSize: 12.5 },
  pillTextActive: { color: C.green },

  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  blockTitle: { fontFamily: F.bold, color: C.textPrimary, fontSize: 13.5 },
  countBadge: {
    height: 24, paddingHorizontal: 9, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  countBadgeFull: { backgroundColor: C.shieldBg, borderColor: C.greenDeepBorder },
  countBadgeText: { fontFamily: F.extraBold, color: C.textSecondary, fontSize: 11 },
  countBadgeTextFull: { color: C.green },

  divider: { height: 1, backgroundColor: C.dividerInner, marginVertical: 17 },

  nivelRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, width: '100%',
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: R.iconBtn,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  nivelRowActive: { backgroundColor: C.selectedBg, borderColor: C.green },
  nivelDot: {
    width: 18, height: 18, borderRadius: 999, flexShrink: 0,
    borderWidth: 2, borderColor: '#3A4139', backgroundColor: 'transparent',
    alignItems: 'center', justifyContent: 'center',
  },
  nivelDotActive: { borderColor: C.green, backgroundColor: C.green },
  // Punto interior más oscuro: imita el box-shadow inset del handoff (un
  // aro verde con el centro del color de la tarjeta seleccionada).
  nivelDotInner: { width: 8, height: 8, borderRadius: 999, backgroundColor: C.selectedBg },
  nivelLabel: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 13.5 },
  nivelSub: { fontFamily: F.medium, color: C.textSecondary, fontSize: 11.5, marginTop: 2 },

  textarea: {
    height: 104, padding: 13, borderRadius: R.row, backgroundColor: C.surfaceAlt,
    borderWidth: 1, borderColor: C.border, color: C.textPrimary, fontFamily: F.medium, fontSize: 13.5, lineHeight: 20,
  },
  charCount: { fontFamily: F.semiBold, color: C.textMuted, fontSize: 11, textAlign: 'right', marginTop: 7 },

  locationHint: { fontFamily: F.medium, color: C.textSecondary, fontSize: 11.5, lineHeight: 17 },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, marginTop: 9,
    paddingHorizontal: 14, borderRadius: R.iconBtn, backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  pickerText: { flex: 1, fontFamily: F.bold, color: C.textPrimary, fontSize: 14 },
  pickerList: {
    marginTop: 6, backgroundColor: C.bg, borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, overflow: 'hidden',
  },
  pickerOption: { paddingVertical: 10, paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: C.dividerInner },
  pickerOptionActive: { backgroundColor: C.selectedBg },
  pickerOptionText: { fontFamily: F.medium, color: C.textPrimary, fontSize: 13 },
  pickerOptionTextActive: { fontFamily: F.bold, color: C.green },

  galleryCount: { fontFamily: F.semiBold, color: C.textMuted, fontSize: 11.5 },

  footerSpace: { height: 4 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, backgroundColor: C.bg },
});

// Constantes y estilos para la galería de edición
const EDIT_SCREEN_W = Dimensions.get('window').width;
// scroll paddingHorizontal: 16 → card padding: 16 → útil = screenW - 32 - 32
// 2 columnas con gap de 10, más la tarjeta "Añadir foto"
const EDIT_THUMB = Math.floor((EDIT_SCREEN_W - 32 - 32 - 10) / 2);

const editGalleryStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  thumbWrap: {
    width: EDIT_THUMB, height: EDIT_THUMB, borderRadius: 16, overflow: 'hidden',
    backgroundColor: C.surfaceAlt, position: 'relative', borderWidth: 1, borderColor: C.border,
  },
  thumb: { width: '100%', height: '100%' },
  deleteBtn: {
    position: 'absolute', top: 7, right: 7, width: 24, height: 24, borderRadius: 999,
    backgroundColor: 'rgba(8,10,8,0.85)', borderWidth: 1, borderColor: '#3A4139',
    alignItems: 'center', justifyContent: 'center',
  },
  addTile: {
    width: EDIT_THUMB, height: EDIT_THUMB, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed',
    borderColor: '#3A4139', alignItems: 'center', justifyContent: 'center', gap: 7,
  },
  addLabel: { fontFamily: F.bold, color: C.green, fontSize: 12 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  emptyText: { fontFamily: F.medium, color: C.textMuted, fontSize: 12 },
});

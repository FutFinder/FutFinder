import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, Shield, ChevronDown, Camera } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import { TEMA_CLUB_POR_DEFECTO } from '../theme/clubThemes';
import Banner from '../components/Banner';
import ClubThemePicker from '../components/club/ClubThemePicker';
import NivelSelector from '../components/club/NivelSelector';
import { Button, IconButton, Chip } from '../components/reservas/ui';
import { FieldLabel, TextField } from '../components/reservas/recintoUi';
import { createClub, getMyClubIds, MAX_CLUBES_POR_JUGADOR } from '../services/clubs';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { guardarClubActivo } from '../contexts/ClubsHomeContext';
import { irAPestana } from '../utils/navigation';
import { pickImage, uploadClubLogo, uploadClubBanner } from '../services/storage';
import AjustarFotoSheet, { AJUSTE_PROPIO } from '../components/AjustarFotoSheet';
import { NOMBRES_REGIONES, PRIMERA_REGION, getComunasOfRegion } from '../data/regiones-chile';
import { shorten } from '../components/partidos/FiltersSheet';
import { OPCIONES_MODALIDAD } from '../utils/clubMeta';
import { CATEGORIAS } from '../services/matchRules';
import { regionParaFormulario } from '../utils/filtrosIniciales.js';
import { getMyProfile } from '../services/profile';
import { alternarModalidad, modalidadesDe } from '../utils/clubModalidad';
import { enumerar } from '../utils/passwordStrength';

/**
 * Crear un club nuevo (modal sobre las tabs, como CreateMatch).
 * El creador queda automáticamente como administrador.
 */
export default function CreateClubScreen({ navigation }) {
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  // Parte en la región de la persona. `regionInicial` es la propuesta: sólo
  // cambiarla a mano cuenta como haber escrito algo (`sucio`).
  const [regionInicial, setRegionInicial] = useState(PRIMERA_REGION);
  const [regionElegida, setRegion] = useState(null);
  const region = regionElegida || regionInicial;
  useEffect(() => {
    let vivo = true;
    getMyProfile().then((p) => {
      if (vivo) setRegionInicial(regionParaFormulario(p, NOMBRES_REGIONES, PRIMERA_REGION));
    }).catch(() => {});
    return () => { vivo = false; };
  }, []);
  const [comuna, setComuna] = useState(null);
  // MODALIDAD CON VALOR DE PARTIDA (2026-10-19). Empezaba en `null` y es uno
  // de los cuatro datos que exige `listo`, así que el botón quedaba
  // apagado sin que nada lo dijera: región y comuna traen su «Selecciona
  // una…», pero las tres fichas de modalidad se quedan quietas y no se
  // leen como obligatorias. Pasó al crear un club de prueba — formulario
  // lleno, botón apretado, no pasaba nada. «Publicar partido», que es la
  // otra pantalla larga de la app, arranca con `futbol7` por lo mismo.
  const [modalidad, setModalidad] = useState('futbol7');
  const [tema, setTema] = useState(TEMA_CLUB_POR_DEFECTO);
  const [nivel, setNivel] = useState(null);
  const [showRegiones, setShowRegiones] = useState(false);
  const [showComunas, setShowComunas] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);
  const [logoAsset, setLogoAsset] = useState(null);
  const [bannerAsset, setBannerAsset] = useState(null);
  // En la web la foto pasa por «Ajusta la foto» (agrandar, achicar y mover)
  // antes de quedar elegida; en la app nativa ya la recortó el selector.
  const [porAjustar, setPorAjustar] = useState(null);

  const comunas = region ? getComunasOfRegion(region) : [];
  // Masculino, mixto o femenino (migración 232): se pide, como la modalidad.
  const [categoria, setCategoria] = useState(null);
  const listo = nombre.trim().length >= 3 && !!modalidad && !!categoria && !!region && !!comuna;
  const falta = [
    nombre.trim().length >= 3 ? null : 'el nombre (3 letras o más)',
    modalidad ? null : 'la modalidad',
    categoria ? null : 'la categoría',
    region ? null : 'la región',
    comuna ? null : 'la comuna',
  ].filter(Boolean);

  // «¿Salir sin guardar?»: la X, el gesto de iOS y el atrás de Android o del
  // navegador cerraban el formulario y se perdía todo (auditoría 2026-12-20).
  const sucio =
    nombre.trim() !== '' ||
    descripcion.trim() !== '' ||
    region !== regionInicial ||
    !!comuna ||
    !!logoAsset ||
    !!bannerAsset;
  const { confirmar, dialogo } = useConfirmacion();
  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio,
    confirmar,
    titulo: '¿Descartar el club?',
  });

  // El aviso de error vive arriba del formulario y el botón está abajo: sin
  // subir, el error quedaba fuera de la vista y parecía que no pasó nada.
  const scrollRef = useRef(null);
  const mostrarError = (b) => {
    setBanner(b);
    scrollRef.current?.scrollTo?.({ y: 0, animated: true });
  };

  // EL TOPE DE CLUBES SE AVISA ANTES DE LLENAR EL FORMULARIO. El servidor lo
  // rechaza recién al crear, después de haber escrito todo; las entradas a
  // esta pantalla ya esconden «Crear club» con el tope, pero con datos viejos
  // se podía llegar igual. Es la misma cuenta que hace `createClub`.
  const [enElTope, setEnElTope] = useState(false);
  useEffect(() => {
    let vivo = true;
    getMyClubIds().then(({ data, error }) => {
      if (vivo && !error && (data || []).length >= MAX_CLUBES_POR_JUGADOR) setEnElTope(true);
    });
    return () => { vivo = false; };
  }, []);
  const creandoRef = useRef(false);

  const handlePickLogo = async () => {
    const result = await pickImage({ aspect: [1, 1], quality: 0.8 });
    if (result.ok) {
      if (AJUSTE_PROPIO) setPorAjustar({ asset: result.asset, proporcion: 1, destino: 'logo' });
      else setLogoAsset(result.asset);
    } else if (result.reason !== 'Cancelado') {
      mostrarError({ type: 'error', title: 'No se pudo abrir la galería', message: result.reason });
    }
  };

  const handlePickBanner = async () => {
    const result = await pickImage({ aspect: [16, 9], quality: 0.8 });
    if (result.ok) {
      if (AJUSTE_PROPIO) setPorAjustar({ asset: result.asset, proporcion: 16 / 9, destino: 'banner' });
      else setBannerAsset(result.asset);
    } else if (result.reason !== 'Cancelado') {
      mostrarError({ type: 'error', title: 'No se pudo abrir la galería', message: result.reason });
    }
  };

  const handleCreate = async () => {
    // El botón ya queda deshabilitado sin estos cuatro datos (`listo`); esta
    // comprobación es sólo la segunda barrera, no la que informa al usuario
    // qué falta — para eso está el botón inactivo, no un cartel.
    if (!listo || creandoRef.current) return;
    creandoRef.current = true;
    setSaving(true);
    const { data, error } = await createClub({ nombre, descripcion, region, comuna, modalidad, tema, nivel, categoria });

    if (error) {
      creandoRef.current = false;
      setSaving(false);
      mostrarError({ type: 'error', title: 'No se pudo crear el club', message: error.message });
      return;
    }

    // Los dos se intentan siempre, aunque el primero falle: antes, si sólo
    // el logo fallaba, se volvía atrás sin ni probar el banner —aunque el
    // usuario hubiera elegido los dos y el banner no tuviera ningún
    // problema— y el aviso sólo mencionaba el logo, dejando creer que el
    // banner sí había quedado.
    const fallos = [];
    if (logoAsset && data?.id) {
      const { error: logoErr } = await uploadClubLogo(data.id, logoAsset);
      if (logoErr) fallos.push('el escudo');
    }
    if (bannerAsset && data?.id) {
      const { error: bannerErr } = await uploadClubBanner(data.id, bannerAsset);
      if (bannerErr) fallos.push('la portada');
    }

    // El club recién creado pasa a ser el activo ANTES de volver: quien ya
    // estaba en otro (por una invitación, por ejemplo) volvía a ver ese otro,
    // sin ninguna señal de que el suyo se había creado. Se guarda directo: esta
    // pantalla está fuera de `ClubsHomeProvider`, y la pestaña lo lee al
    // recargarse cuando recibe el foco.
    if (data?.id) await guardarClubActivo(data.id);

    setSaving(false);
    salirSinPreguntar();
    // El aviso viaja a la pestaña (ClubsScreen lo lee de `successTitle`):
    // puesto acá, la pantalla se cierra en el mismo instante y no se ve.
    irAPestana(
      navigation,
      'ClubsTab',
      fallos.length > 0
        ? {
          successTitle: 'Club creado, pero algo falló',
          successMessage: `Falló subir ${fallos.join(' y ')}. Puedes volver a subirlo desde «Editar club».`,
        }
        : { successTitle: 'Club creado', successMessage: 'Ahora invita a tu equipo.' }
    );
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Crear club</Text>
          <Text style={styles.headerSubtitle}>Quedarás como administrador</Text>
        </View>
        <IconButton icon={X} onPress={() => navigation.goBack()} accessibilityLabel="Cerrar" />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {enElTope && (
            <Banner
              type="info"
              title={`Ya estás en ${MAX_CLUBES_POR_JUGADOR} clubes`}
              message="Es el máximo por jugador. Para crear uno nuevo, primero sal de alguno de tus clubes."
            />
          )}
          {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

          <Pressable
            onPress={handlePickBanner}
            accessibilityRole="button"
            accessibilityLabel={bannerAsset ? 'Cambiar la portada del club' : 'Subir la portada del club'}
            style={({ pressed }) => [styles.bannerTap, pressed && { opacity: 0.85 }]}
          >
            {bannerAsset ? (
              <Image source={{ uri: bannerAsset.uri }} style={styles.bannerImg} resizeMode="cover" />
            ) : (
              <View style={styles.bannerPlaceholder}>
                <Camera color={C.textMuted} size={20} strokeWidth={2} />
                <Text style={styles.bannerHint}>Subir portada</Text>
              </View>
            )}
            {bannerAsset && (
              <View style={styles.bannerEditChip}>
                <Camera color={C.textPrimary} size={13} strokeWidth={2} />
                <Text style={styles.bannerEditChipText}>Cambiar portada</Text>
              </View>
            )}
          </Pressable>

          <Pressable
            onPress={handlePickLogo}
            accessibilityRole="button"
            accessibilityLabel={logoAsset ? 'Cambiar el escudo del club' : 'Subir el escudo del club'}
            style={({ pressed }) => [styles.logoTap, pressed && { opacity: 0.8 }]}
          >
            {logoAsset ? (
              <Image source={{ uri: logoAsset.uri }} style={styles.logoImg} />
            ) : (
              <View style={styles.logoPlaceholder}>
                <Shield color={C.green} size={40} strokeWidth={1.5} />
              </View>
            )}
            <View style={styles.logoHintRow}>
              <Camera color={C.textSecondary} size={14} strokeWidth={2} />
              <Text style={styles.logoHint}>
                {logoAsset ? 'Cambiar escudo' : 'Subir escudo'}
              </Text>
            </View>
          </Pressable>

          <View style={styles.grupo}>
            <FieldLabel>Nombre del club</FieldLabel>
            <TextField
              placeholder="Ej: Atlético La Reina"
              value={nombre}
              onChangeText={setNombre}
              maxLength={40}
            />
          </View>

          <View style={styles.grupo}>
            <FieldLabel>Descripción</FieldLabel>
            <TextField
              placeholder="Cuenta de qué se trata tu club, dónde juegan, qué buscan..."
              value={descripcion}
              onChangeText={setDescripcion}
              multiline
              maxLength={500}
            />
          </View>

          <View style={styles.grupo}>
            <FieldLabel>Modalidad</FieldLabel>
            <Text style={styles.ayudaModalidad}>Puedes marcar más de una.</Text>
            <View style={styles.modalidadRow}>
              {OPCIONES_MODALIDAD.map((op) => {
                const marcadas = modalidadesDe(modalidad);
                const activa = marcadas.includes(op.value);
                return (
                  <Chip
                    key={op.value}
                    label={op.label}
                    active={activa}
                    // Se marcan varias (migración 201), pero NO se queda sin
                    // ninguna: desmarcar la última dejaba el formulario en el
                    // estado que apaga el botón sin decir por qué.
                    onPress={() => {
                      if (activa && marcadas.length === 1) return;
                      setModalidad(alternarModalidad(modalidad, op.value));
                    }}
                    style={styles.modalidadChip}
                  />
                );
              })}
            </View>
          </View>

          <View style={styles.grupo}>
            <FieldLabel>Categoría</FieldLabel>
            <Text style={styles.ayudaModalidad}>Para que te encuentren quienes buscan un club como el tuyo.</Text>
            <View style={styles.modalidadRow}>
              {CATEGORIAS.map((c) => (
                <Chip
                  key={c.value}
                  label={c.label}
                  active={categoria === c.value}
                  onPress={() => setCategoria(c.value)}
                  style={styles.modalidadChip}
                />
              ))}
            </View>
          </View>

          <View style={styles.grupo}>
            <FieldLabel>Región</FieldLabel>
            <Pressable
              onPress={() => {
                setShowRegiones((v) => !v);
                setShowComunas(false);
              }}
              accessibilityRole="button"
              accessibilityLabel="Elegir región"
              style={({ pressed }) => [styles.select, pressed && { opacity: 0.85 }]}
            >
              <Text style={region ? styles.selectValue : styles.selectPlaceholder}>
                {region ? shorten(region) : 'Selecciona una región'}
              </Text>
              <ChevronDown color={C.textSecondary} size={18} strokeWidth={2} />
            </Pressable>
            {showRegiones && (
              <View style={styles.optionsBox}>
                {NOMBRES_REGIONES.map((r) => (
                  <Pressable
                    key={r}
                    onPress={() => {
                      setRegion(r);
                      setComuna(null);
                      setShowRegiones(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: r === region }}
                    style={({ pressed }) => [
                      styles.option,
                      r === region && styles.optionActive,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.optionText,
                        r === region && styles.optionTextActive,
                      ]}
                    >
                      {r}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {region && (
            <View style={styles.grupo}>
              <FieldLabel>Comuna</FieldLabel>
              <Pressable
                onPress={() => {
                  setShowComunas((v) => !v);
                  setShowRegiones(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Elegir comuna"
                style={({ pressed }) => [styles.select, pressed && { opacity: 0.85 }]}
              >
                <Text style={comuna ? styles.selectValue : styles.selectPlaceholder}>
                  {comuna || 'Selecciona una comuna'}
                </Text>
                <ChevronDown color={C.textSecondary} size={18} strokeWidth={2} />
              </Pressable>
              {showComunas && (
                <View style={styles.optionsBox}>
                  {comunas.map((c) => (
                    <Pressable
                      key={c}
                      onPress={() => {
                        // Fija la región: el perfil puede llegar después.
                      setRegion(region);
                      setComuna(c);
                        setShowComunas(false);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: c === comuna }}
                      style={({ pressed }) => [
                        styles.option,
                        c === comuna && styles.optionActive,
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          c === comuna && styles.optionTextActive,
                        ]}
                      >
                        {c}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )}

          <View style={styles.grupo}>
            <FieldLabel>Nivel del club (opcional)</FieldLabel>
            <Text style={styles.temaHelp}>Lo puedes cambiar después desde Editar club.</Text>
            <NivelSelector value={nivel} onChange={setNivel} disabled={saving} />
          </View>

          <View style={styles.grupo}>
            <FieldLabel>Color del tema</FieldLabel>
            <Text style={styles.temaHelp}>
              Es solo un acento: se usa en el aro del escudo, la línea de la portada y los
              enlaces. Los botones principales y el resultado de los partidos no cambian.
            </Text>
            <ClubThemePicker value={tema} onChange={setTema} disabled={saving} />
          </View>

          <Button
            label="Crear club"
            onPress={handleCreate}
            loading={saving}
            disabled={!listo || enElTope}
            style={styles.submitBtn}
          />
          {/* Todo lo que falta, para que el botón apagado no quede mudo ni
              nombre sólo una de las cosas (ver crearClubListo.test.js). */}
          {falta.length ? (
            <Text style={styles.faltaCategoria}>Falta {enumerar(falta)}.</Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <AjustarFotoSheet
        visible={!!porAjustar}
        asset={porAjustar?.asset}
        proporcion={porAjustar?.proporcion}
        titulo={porAjustar?.destino === 'logo' ? 'Ajusta el escudo' : 'Ajusta la portada'}
        maxDimension={porAjustar?.destino === 'logo' ? 800 : 1600}
        onCancelar={() => setPorAjustar(null)}
        onListo={(foto) => {
          if (porAjustar?.destino === 'logo') setLogoAsset(foto);
          else setBannerAsset(foto);
          setPorAjustar(null);
        }}
      />
      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 12,
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },

  content: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },
  grupo: { marginTop: 16 },

  bannerTap: { width: '100%', height: 132, borderRadius: R.row, overflow: 'hidden', marginBottom: 16 },
  bannerImg: { width: '100%', height: '100%' },
  // Neutro a propósito: la portada es una foto, no un acento del club — el
  // color elegido en «Tema del club» se previsualiza en el escudo, no acá.
  bannerPlaceholder: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.border,
    borderStyle: 'dashed',
    borderRadius: R.row,
  },
  bannerHint: { color: C.textSecondary, fontFamily: F.semiBold, fontSize: 13 },
  bannerEditChip: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  bannerEditChipText: { color: C.textPrimary, fontFamily: F.semiBold, fontSize: 12 },

  temaHelp: { color: C.textSecondary, fontSize: 12, lineHeight: 17, marginTop: -3, marginBottom: 12 },

  logoTap: { alignItems: 'center', marginBottom: 4 },
  logoPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: R.cardSm,
    backgroundColor: C.shieldBg,
    borderWidth: 1.5,
    borderColor: C.greenDeepBorder,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 9,
  },
  logoImg: {
    width: 84,
    height: 84,
    borderRadius: R.cardSm,
    marginBottom: 9,
    borderWidth: 1,
    borderColor: C.border,
  },
  logoHintRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  logoHint: { fontFamily: F.semiBold, fontSize: 12, color: C.textSecondary },

  select: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  selectValue: { fontFamily: F.semiBold, fontSize: 14.5, color: C.textPrimary },
  selectPlaceholder: { fontFamily: F.medium, fontSize: 14.5, color: C.textSecondary },

  optionsBox: {
    marginTop: 8,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceAlt,
    overflow: 'hidden',
  },
  option: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.dividerInner,
  },
  optionActive: { backgroundColor: C.shieldBg },
  optionText: { fontFamily: F.medium, fontSize: 14, color: C.textPrimary },
  optionTextActive: { fontFamily: F.extraBold, color: C.green },

  modalidadRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  faltaCategoria: { color: C.textSecondary, fontSize: 13, textAlign: 'center', marginTop: -8, marginBottom: 16 },
  ayudaModalidad: { color: C.textSecondary, fontSize: 12, marginBottom: 8, marginTop: -2 },
  // El kit dibuja el chip a 33 de alto porque allá son filtros; acá son la
  // única forma de elegir modalidad, así que suben al mínimo táctil.
  modalidadChip: { minHeight: 44, paddingHorizontal: 15 },

  submitBtn: { marginTop: 24 },
});

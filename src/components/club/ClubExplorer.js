import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  FlatList,
  ActivityIndicator,
  Modal,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  Search as SearchIcon,
  X,
  SlidersHorizontal,
  Plus,
  ArrowLeft,
  ChevronDown,
  Check,
  Shield,
  AlertCircle,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../../theme/colors';
import Banner from '../Banner';
import BrandMark from '../BrandMark';
import ClubExplorerCard from './ClubExplorerCard';
import RivalClubCard from './RivalClubCard';
import NotificationBell from '../NotificationBell';
import {
  searchClubs, listUbicacionesDeClubes,
  getMyClubs,
  listMyInvitations,
  respondToRequest,
  listRivalCandidates,
  requestToJoin,
  listMyRequests,
  MAX_CLUBES_POR_JUGADOR,
} from '../../services/clubs';
import useConfirmacion from '../useConfirmacion';
import { desafiosAbiertosDe } from '../../services/clubChallenges';
import { clubLleno } from '../../utils/clubAvisos';
import { estadoDelExplorador } from '../../utils/rivalClubsQuery';
import { NOMBRES_REGIONES } from '../../data/regiones-chile';
import { CATEGORIAS } from '../../services/matchRules';

/**
 * Explorador de clubes (handoff `Clubes.dc.html`): buscador + filtros por
 * región/comuna + listado de todos los clubes de FutFinder, con estados de
 * carga, vacío (sin clubes / sin resultados) y error.
 *
 * Se usa en dos contextos:
 *  - Embebido como raíz de la pestaña «Clubes» cuando el usuario no
 *    pertenece a ningún club (`ClubsScreen`).
 *  - Empujado sobre el stack cuando un integrante quiere conocer otros
 *    clubes (`ExploreClubsScreen`, botón «Buscar rivales», etc.).
 */
const PAGINA = 30;

export default function ClubExplorer({
  navigation,
  showBackButton = false,
  onBack,
  extraBottomClearance = 0,
  initialBanner = null,
  onMembershipChanged,
  // Modo «elegir rival»: la lista deja de ser el catálogo de clubes y pasa a
  // ser sólo la de candidatos válidos. Los clubes propios y el que reta no
  // aparecen — no basta con esconderles el botón «Desafiar», porque entonces
  // siguen ocupando la lista y el usuario cree que puede desafiarlos.
  modoRival = false,
  retadorClubId = null,
  // Día que se eligió en la agenda del club (AAAA-MM-DD): viaja hasta el
  // formulario del desafío para no perderlo en el camino (auditoría C7).
  fechaPropuesta = null,
}) {
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [clubs, setClubs] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [misClubIds, setMisClubIds] = useState(new Set());
  const [hasMaxClubs, setHasMaxClubs] = useState(false);
  // Los desafíos vivos de mi club, por rival.
  const [desafiosPorRival, setDesafiosPorRival] = useState({});
  const [banner, setBanner] = useState(initialBanner);
  // Clubes a los que pedí unirme en esta visita: en vez del botón, el estado.
  const [solicitudes, setSolicitudes] = useState(() => new Set());
  // Clubes con la solicitud en vuelo: dos toques seguidos en «Unirme»
  // mandaban dos pedidos (el segundo volvía con error). La referencia
  // bloquea en el mismo frame; el estado tarda un render.
  const uniendoRef = useRef(new Set());
  const { confirmar, dialogo } = useConfirmacion();
  const unirme = async (club) => {
    if (uniendoRef.current.has(club.id)) return;
    uniendoRef.current.add(club.id);
    let err;
    try {
      ({ error: err } = await requestToJoin(club.id));
    } finally {
      uniendoRef.current.delete(club.id);
    }
    // Ya la había pedido antes: no es un error para el jugador, es el estado.
    if (err && /solicitud pendiente/.test(err.message || '')) {
      setSolicitudes((s) => new Set(s).add(club.id));
      setBanner({
        type: 'info',
        title: 'Solicitud enviada',
        message: `Ya la habías pedido. Un administrador de ${club.nombre} la va a revisar.`,
      });
      return;
    }
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo enviar', message: err.message });
      return;
    }
    setSolicitudes((s) => new Set(s).add(club.id));
    setBanner({
      type: 'success',
      title: 'Solicitud enviada',
      message: `Un administrador de ${club.nombre} la va a revisar. Te avisamos cuando responda.`,
    });
  };

  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [regionSel, setRegionSel] = useState('');
  const [comunaSel, setComunaSel] = useState('');
  // Masculino, mixto o femenino (migración 232); '' = todas.
  const [categoriaSel, setCategoriaSel] = useState('');
  const [picker, setPicker] = useState(null); // null | 'region' | 'comuna'
  // Si alguna vez, SIN filtros, hubo al menos un club — para distinguir «no
  // hay ningún club en FutFinder» de «no hay resultados para esta búsqueda».
  // OJO CON EL NOMBRE: esto NO es «la persona tiene club». Es «la consulta
  // SIN filtros trajo algo», o sea si el catálogo que esta pantalla mira
  // está vacío. Se llamaba `hasAnyClub` y ese nombre equivocado se filtró al
  // texto que ve la gente — ver el estado vacío de más abajo.
  const [catalogoConClubes, setCatalogoConClubes] = useState(true);
  const [catalogo, setCatalogo] = useState([]);
  const [limite, setLimite] = useState(PAGINA);
  const limiteRef = useRef(limite);
  limiteRef.current = limite;

  // `fetchClubs` lee el texto/región/comuna vigentes por referencia, igual
  // que `PartidosScreen`: así no se reconstruye (ni dispara el efecto de
  // abajo) en cada tecla, y el buscador puede leer el valor MÁS RECIENTE sin
  // esperar a que el estado se propague.
  const queryRef = useRef(query);
  const regionRef = useRef(regionSel);
  const comunaRef = useRef(comunaSel);
  const categoriaRef = useRef(categoriaSel);
  categoriaRef.current = categoriaSel;
  queryRef.current = query;
  regionRef.current = regionSel;
  comunaRef.current = comunaSel;

  /**
   * Sólo el listado de clubes — con la búsqueda y los filtros YA dentro de
   * la consulta al servidor, no aplicados después sobre una foto vieja de
   * 30 clubes. Antes `ClubExplorer` pedía el catálogo una sola vez y
   * filtraba nombre/región/comuna en el cliente sobre esa misma página: con
   * más de 30 clubes en la base, uno real y bien escrito podía no aparecer
   * nunca al buscarlo, porque ni siquiera había llegado al teléfono.
   */
  // Número de la consulta vigente: al escribir rápido, la respuesta de
  // «fu» podía llegar DESPUÉS que la de «futbol» y dejar en pantalla
  // resultados que no corresponden a lo escrito (auditoría 2026-12-20).
  const consultaRef = useRef(0);
  const fetchClubs = useCallback(async () => {
    const consulta = ++consultaRef.current;
    const filtros = {
      query: queryRef.current,
      region: regionRef.current || null,
      comuna: comunaRef.current || null,
      categoria: categoriaRef.current || null,
      limit: limiteRef.current,
    };
    const { data: found, error: err } = modoRival
      ? // En modo rival la exclusión viaja dentro de la consulta, no como un
        // filtro posterior: un club propio no debe llegar ni a la respuesta.
        await listRivalCandidates({ retadorClubId, ...filtros })
      : await searchClubs(filtros);
    if (consulta !== consultaRef.current) return found || [];
    setError(Boolean(err));
    setClubs(found || []);
    if (!filtros.query.trim() && !filtros.region && !filtros.comuna && !filtros.categoria) {
      setCatalogoConClubes((found || []).length > 0);
    }
    return found || [];
  }, [modoRival, retadorClubId]);

  const load = useCallback(async () => {
    // Las opciones de región y comuna salen de todo el catálogo, no de la
    // lista filtrada ni de su primera página.
    listUbicacionesDeClubes().then(({ data }) => setCatalogo(data || []));
    const [, { data: mine }, { data: pendientes }] = await Promise.all([
      fetchClubs(),
      getMyClubs(),
      // Los que ya tienen un desafío vivo con el mío (modo rival).
      desafiosAbiertosDe(retadorClubId),
    ]);
    setDesafiosPorRival(pendientes || {});
    const misIds = new Set((mine || []).map((m) => m.club?.id).filter(Boolean));
    setMisClubIds(misIds);
    setHasMaxClubs((mine || []).length >= MAX_CLUBES_POR_JUGADOR);
    // Elegir rival no es momento de responder invitaciones a otros clubes.
    // Con el tope de clubes se muestran igual: no se pueden aceptar, pero sí
    // rechazar, y antes desaparecían sin explicación.
    if (!modoRival) {
      const [{ data: invs }, { data: pedidas }] = await Promise.all([
        listMyInvitations(),
        // Las que pedí en otra visita: sin esto el club vuelve a decir «Unirme».
        listMyRequests(),
      ]);
      setInvitations(invs || []);
      setSolicitudes(new Set((pedidas || []).map((r) => r.club_id)));
    } else {
      setInvitations([]);
    }
    setLoading(false);
  }, [fetchClubs, modoRival, retadorClubId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Cambiar el texto o los filtros vuelve a preguntarle al servidor. La
  // primera vuelta se salta: `load()` en el foco inicial ya pidió lo mismo,
  // y sin esto entrar a la pantalla disparaba dos consultas idénticas.
  const yaPregunto = useRef(false);
  useEffect(() => {
    if (!yaPregunto.current) {
      yaPregunto.current = true;
      return undefined;
    }
    const t = setTimeout(() => fetchClubs(), query.trim() ? 350 : 0);
    return () => clearTimeout(t);
  }, [query, regionSel, comunaSel, categoriaSel, limite, fetchClubs]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const respondiendoRef = useRef(false);
  const responderInvitacion = async (inv, accept) => {
    if (respondiendoRef.current) return;
    respondiendoRef.current = true;
    let err;
    try {
      ({ error: err } = await respondToRequest(inv.request_id, accept));
    } finally {
      respondiendoRef.current = false;
    }
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo responder', message: err.message });
      return;
    }
    if (accept) {
      // Al aceptar, el estado de membresía cambió: si un padre nos pasó
      // onMembershipChanged (ClubsScreen embebido), lo avisamos para que
      // salte directo al detalle del nuevo club sin esperar a un cambio de
      // foco de navegación. Ese re-render reemplaza esta pantalla, así que
      // no hace falta un banner local: no llegaría a verse.
      if (onMembershipChanged) {
        await onMembershipChanged();
        return;
      }
      setBanner({
        type: 'success',
        title: '¡Bienvenido al club!',
        message: `Ahora eres parte de ${inv.club.nombre}.`,
      });
    }
    await load();
  };

  // Aceptar va directo; rechazar se confirma: la invitación desaparece y
  // no hay cómo recuperarla sin que el club vuelva a invitar.
  const handleInvitation = (inv, accept) => {
    if (accept) {
      responderInvitacion(inv, true);
      return;
    }
    confirmar(
      `¿Rechazar la invitación de ${inv.club?.nombre || 'este club'}?`,
      'La invitación se descarta. Para entrar, el club tendría que invitarte de nuevo o tú solicitarlo.',
      () => responderInvitacion(inv, false),
      { confirmar: 'Rechazar', cancelar: 'Cancelar' }
    );
  };

  // Opciones de filtro derivadas de los clubes reales cargados, no de la
  // lista completa de regiones/comunas de Chile: así nunca se ofrece un
  // filtro que garantizadamente deja la lista vacía.
  const baseOpciones = catalogo.length ? catalogo : clubs;
  const regionOptions = useMemo(() => {
    const set = new Set(baseOpciones.map((c) => c.region).filter(Boolean));
    return NOMBRES_REGIONES.filter((r) => set.has(r));
  }, [baseOpciones]);

  const comunaOptions = useMemo(() => {
    const pool = regionSel ? baseOpciones.filter((c) => c.region === regionSel) : baseOpciones;
    const set = new Set(pool.map((c) => c.comuna).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es-CL'));
  }, [baseOpciones, regionSel]);

  // `clubs` ya viene filtrado por el servidor (texto + región + comuna): no
  // hace falta volver a filtrarlo acá encima.
  const filteredClubs = clubs;

  const filtersActive = Boolean(regionSel || comunaSel || categoriaSel);
  const hasQuery = query.length > 0;
  // La decisión vive en `utils/rivalClubsQuery.js`, no acá: ya se equivocó
  // una vez y el componente no es el lugar donde eso se puede probar.
  const estadoVacio = estadoDelExplorador({
    cargando: loading,
    error,
    cantidad: clubs.length,
    hayTexto: hasQuery,
    hayFiltros: filtersActive,
    modoRival,
    catalogoConClubes,
  });
  const showEmptyNoRivals = estadoVacio === 'sin-rivales';
  const showEmptyNoClubs = estadoVacio === 'sin-clubes';
  const showEmptyNoResults = estadoVacio === 'sin-resultados';

  const clearFilters = () => {
    setRegionSel('');
    setComunaSel('');
    setCategoriaSel('');
  };
  const clearAll = () => {
    setQuery('');
    clearFilters();
  };

  const fabBottom = extraBottomClearance + insets.bottom + 20;

  return (
    <View style={styles.root}>
      <View style={styles.glow} pointerEvents="none" />

      <SafeAreaView edges={['top']} style={styles.safe}>
        <FlatList
          data={loading || error ? [] : filteredClubs}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={C.green}
              colors={[C.green]}
            />
          }
          contentContainerStyle={[styles.listContent, { paddingBottom: fabBottom + 80 }]}
          ListHeaderComponent={
            <View>
              <View style={styles.topRow}>
                {showBackButton ? (
                  <Pressable
                    onPress={onBack}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Volver"
                    style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
                  >
                    <ArrowLeft color={C.textPrimary} size={20} strokeWidth={2.2} />
                  </Pressable>
                ) : (
                  <BrandMark />
                )}
                <View style={styles.topRowSpacer} />
                {!showBackButton && <NotificationBell />}
              </View>

              <Text style={styles.title}>Clubes</Text>

              {banner && (
                <View style={styles.bannerWrap}>
                  <Banner {...banner} onClose={() => setBanner(null)} />
                </View>
              )}

              {invitations.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Invitaciones</Text>
                  {hasMaxClubs ? (
                    <Text style={styles.invNota}>
                      Ya estás en {MAX_CLUBES_POR_JUGADOR} clubes, el máximo. Para aceptar una, sal antes de un club.
                    </Text>
                  ) : null}
                  {invitations.map((inv) => (
                    <ClubExplorerCard
                      key={inv.request_id}
                      club={inv.club}
                      onPress={() => navigation.navigate('ClubDetail', { clubId: inv.club_id })}
                      rightAccessory={
                        <View style={styles.invActions}>
                          {hasMaxClubs ? null : <Pressable
                            onPress={() => handleInvitation(inv, true)}
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel="Aceptar invitación"
                            style={({ pressed }) => [styles.invBtn, styles.invAccept, pressed && { opacity: 0.7 }]}
                          >
                            <Check color={C.bg} size={16} strokeWidth={2.6} />
                          </Pressable>}
                          <Pressable
                            onPress={() => handleInvitation(inv, false)}
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel="Rechazar invitación"
                            style={({ pressed }) => [styles.invBtn, styles.invReject, pressed && { opacity: 0.7 }]}
                          >
                            <X color={C.red} size={16} strokeWidth={2.6} />
                          </Pressable>
                        </View>
                      }
                    />
                  ))}
                </View>
              )}

              <View style={[styles.searchRow, { marginBottom: filterOpen ? 12 : 24 }]}>
                <View style={styles.searchBox}>
                  <SearchIcon color={C.textSecondary} size={18} strokeWidth={2} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Buscar clubes por nombre..."
                    placeholderTextColor={C.textSecondary}
                    style={styles.searchInput}
                    autoCapitalize="none"
                  />
                  {hasQuery && (
                    <Pressable
                      onPress={() => setQuery('')}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Limpiar búsqueda"
                      style={({ pressed }) => [styles.clearBtn, pressed && { backgroundColor: C.border }]}
                    >
                      <X color={C.textSecondary} size={13} strokeWidth={2.4} />
                    </Pressable>
                  )}
                </View>
                <Pressable
                  onPress={() => setFilterOpen((v) => !v)}
                  accessibilityRole="button"
                  accessibilityLabel="Filtros"
                  style={({ pressed }) => [
                    styles.filterBtn,
                    (filterOpen || filtersActive) && styles.filterBtnActive,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <SlidersHorizontal color={C.textPrimary} size={18} strokeWidth={2} />
                  {filtersActive && <View style={styles.filterDot} />}
                </Pressable>
              </View>

              {filterOpen && (
                <View style={styles.filterPanel}>
                  <FilterField
                    label="Región"
                    value={regionSel}
                    placeholder="Todas las regiones"
                    onPress={() => setPicker('region')}
                  />
                  <FilterField
                    label="Comuna"
                    value={comunaSel}
                    placeholder="Todas las comunas"
                    onPress={() => setPicker('comuna')}
                  />
                  <Text style={styles.categoriaLabel}>Categoría</Text>
                  <View style={styles.categoriaRow}>
                    {[{ value: '', label: 'Todas' }, ...CATEGORIAS].map((c) => {
                      const activa = categoriaSel === c.value;
                      return (
                        <Pressable
                          key={c.value || 'todas'}
                          onPress={() => setCategoriaSel(c.value)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: activa }}
                          style={[styles.categoriaChip, activa && styles.categoriaChipOn]}
                        >
                          <Text style={[styles.categoriaChipText, activa && styles.categoriaChipTextOn]}>{c.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {filtersActive && (
                    <Pressable accessibilityRole="button" onPress={clearFilters} hitSlop={6}>
                      <Text style={styles.clearFiltersText}>Limpiar filtros</Text>
                    </Pressable>
                  )}
                </View>
              )}

              {!loading && !error && filteredClubs.length > 0 && (
                <Text style={styles.sectionLabel}>
                  {modoRival ? 'Clubes que puedes desafiar' : 'Clubes en FutFinder'}
                </Text>
              )}
              {!modoRival && hasMaxClubs && !loading && !error && filteredClubs.length > 0 ? (
                <Text style={styles.invNota}>
                  Ya estás en {MAX_CLUBES_POR_JUGADOR} clubes, el máximo. Para unirte a otro, sal antes de uno.
                </Text>
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            // En modo rival la lista ya viene depurada por el servicio, así que
            // todo lo que se ve es desafiable.
            // El catálogo es para unirse; desafiar es el modo rival, al que
            // llevan «Desafiar a un club» del Inicio y del «+» (2026-11-30).
            const puedoDesafiar = modoRival;
            const puedoUnirme = !modoRival && !misClubIds.has(item.id) && !hasMaxClubs
              && (solicitudes.has(item.id) || !clubLleno(item, item.total_miembros));
            // Ya hay uno vivo entre los dos: el servidor rechazaría otro
            // recién al final del formulario, así que se ofrece ir a verlo.
            const desafioVivo = desafiosPorRival[item.id];
            // Rediseño de Clubes (2026-11-26): la misma tarjeta que los rivales
            // de la ficha —nivel, «Desafiar» y «Ver club»—, a todo el ancho.
            return (
              <View style={styles.tarjetaFila}>
                <RivalClubCard
                  club={item}
                  ancho="100%"
                  distanciaKm={item.distanciaKm}
                  puedeDesafiar={puedoDesafiar}
                  onVerDesafio={desafioVivo
                    ? () => navigation.navigate('ChatThread', { threadKey: `challenge:${desafioVivo}` })
                    : undefined}
                  onJoin={puedoUnirme ? () => unirme(item) : undefined}
                  solicitudEnviada={solicitudes.has(item.id)}
                  onPress={() => navigation.navigate('ClubDetail', { clubId: item.id })}
                  onChallenge={() =>
                    navigation.navigate('ClubChallenge', {
                      rivalClubId: item.id,
                      rivalNombre: item.nombre,
                      rivalFotoUrl: item.foto_url || null,
                      // Con qué club se desafía y qué día: sin esto el
                      // formulario elegía otro club propio y olvidaba el día.
                      ...(retadorClubId ? { retadorClubId } : {}),
                      ...(fechaPropuesta ? { fechaPropuesta } : {}),
                    })
                  }
                />
              </View>
            );
          }}
          ListFooterComponent={
            !loading && !error && filteredClubs.length >= limite ? (
              <Pressable onPress={() => setLimite((n) => n + PAGINA)} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.clearFiltersText}>Ver más clubes</Text>
              </Pressable>
            ) : null
          }
          ListEmptyComponent={
            loading ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={C.green} />
              </View>
            ) : error ? (
              <View style={styles.stateBox}>
                <View style={styles.stateIconWrap}>
                  <AlertCircle color={C.red} size={30} strokeWidth={1.8} />
                </View>
                <Text style={styles.stateTitle}>No se pudo cargar</Text>
                <Text style={styles.stateText}>Revisa tu conexión e inténtalo de nuevo.</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={load}
                  style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.retryText}>Reintentar</Text>
                </Pressable>
              </View>
            ) : showEmptyNoRivals ? (
              <View style={styles.stateBox}>
                <View style={styles.stateIconWrap}>
                  <Shield color={C.green} size={34} strokeWidth={2} />
                </View>
                <Text style={styles.stateTitle}>No hay clubes para desafiar</Text>
                <Text style={styles.stateText}>
                  Por ahora no encontramos otros clubes. Los tuyos no cuentan como rival, y
                  los que se creen van a aparecer acá.
                </Text>
              </View>
            ) : showEmptyNoClubs ? (
              <View style={styles.stateBox}>
                <View style={styles.stateIconWrap}>
                  <Shield color={C.green} size={34} strokeWidth={2} />
                </View>
                <Text style={styles.stateTitle}>Todavía no tienes clubes</Text>
                <Text style={styles.stateText}>
                  Crea tu club para organizar partidos e invitar a tus compañeros.
                </Text>
              </View>
            ) : showEmptyNoResults ? (
              <View style={styles.stateBox}>
                <View style={styles.stateIconWrap}>
                  <SearchIcon color={C.textMuted} size={28} strokeWidth={2} />
                </View>
                <Text style={styles.stateTitle}>Sin resultados</Text>
                <Text style={styles.stateText}>
                  {query.trim()
                    ? `No encontramos clubes que coincidan con "${query.trim()}".`
                    : 'No encontramos clubes con los filtros seleccionados.'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={clearAll}
                  style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.retryText}>
                    {query.trim() ? 'Limpiar búsqueda' : 'Limpiar filtros'}
                  </Text>
                </Pressable>
              </View>
            ) : null
          }
        />
      </SafeAreaView>

      {!hasMaxClubs && (
        <Pressable
          onPress={() => navigation.navigate('CreateClub')}
          accessibilityRole="button"
          accessibilityLabel="Crear club"
          style={({ pressed }) => [
            styles.createFab,
            { bottom: fabBottom },
            pressed && { backgroundColor: C.greenActive },
          ]}
        >
          <Plus color={C.greenInk} size={20} strokeWidth={2.6} />
          <Text style={styles.createFabText}>Crear club</Text>
        </Pressable>
      )}

      <OptionPickerModal
        visible={picker === 'region'}
        title="Región"
        options={regionOptions}
        value={regionSel}
        allowClear
        clearLabel="Todas las regiones"
        onClose={() => setPicker(null)}
        onSelect={(v) => {
          setRegionSel(v || '');
          setComunaSel('');
        }}
      />
      <OptionPickerModal
        visible={picker === 'comuna'}
        title="Comuna"
        options={comunaOptions}
        value={comunaSel}
        allowClear
        clearLabel="Todas las comunas"
        onClose={() => setPicker(null)}
        onSelect={(v) => setComunaSel(v || '')}
      />
      {dialogo}
    </View>
  );
}

function FilterField({ label, value, placeholder, onPress }) {
  return (
    <View style={styles.filterField}>
      <Text style={styles.filterLabel}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.filterSelect, pressed && { borderColor: C.green }]}
      >
        <Text style={value ? styles.filterValue : styles.filterPlaceholder} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <ChevronDown color={C.textSecondary} size={16} strokeWidth={2.2} />
      </Pressable>
    </View>
  );
}

function OptionPickerModal({ visible, title, options, value, onSelect, onClose, allowClear, clearLabel }) {
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        <Pressable accessibilityRole="button" style={styles.modalSheet} onPress={() => {}}>
          <Text style={styles.modalTitle}>{title}</Text>
          <FlatList
            data={options}
            keyExtractor={(item) => item}
            style={{ maxHeight: 360 }}
            ListHeaderComponent={
              allowClear ? (
                <OptionRow
                  label={clearLabel}
                  selected={!value}
                  onPress={() => {
                    onSelect(null);
                    onClose();
                  }}
                />
              ) : null
            }
            renderItem={({ item }) => (
              <OptionRow
                label={item}
                selected={value === item}
                onPress={() => {
                  onSelect(item);
                  onClose();
                }}
              />
            )}
            ListEmptyComponent={
              <Text style={styles.modalEmpty}>No hay opciones disponibles.</Text>
            }
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function OptionRow({ label, selected, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.optionRow, pressed && { backgroundColor: C.surfaceAlt }]}
    >
      <Text style={[styles.optionText, selected && styles.optionTextActive]} numberOfLines={1}>
        {label}
      </Text>
      {selected && <Check color={C.green} size={16} strokeWidth={2.6} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  glow: {
    position: 'absolute',
    top: -160,
    left: '10%',
    right: '10%',
    height: 260,
    borderRadius: 999,
    backgroundColor: C.headerGlowFrom,
    opacity: 0.35,
  },
  safe: { flex: 1 },
  listContent: { paddingHorizontal: 20 },

  topRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, marginBottom: 8 },
  topRowSpacer: { flex: 1 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 32,
    lineHeight: 38,
    fontFamily: F.extraBold,
    color: C.textPrimary,
    letterSpacing: -0.5,
    paddingTop: 8,
    paddingBottom: 20,
  },

  bannerWrap: { marginBottom: 12 },

  section: { marginBottom: 20 },
  sectionLabel: {
    fontSize: 12,
    fontFamily: F.bold,
    letterSpacing: 1,
    color: C.textMuted,
    marginBottom: 12,
    textTransform: 'uppercase',
  },
  invNota: { color: C.textSecondary, fontSize: 12.5, lineHeight: 17, marginBottom: 8 },
  invActions: { flexDirection: 'row', gap: 8 },
  invBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  invAccept: { backgroundColor: C.green },
  invReject: {
    backgroundColor: alfa(C.red, 0.12),
    borderWidth: 1,
    borderColor: C.red,
  },

  searchRow: { flexDirection: 'row', gap: 10 },
  searchBox: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.row,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, color: C.textPrimary, fontSize: 15, fontFamily: F.medium },
  clearBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtn: {
    width: 48,
    height: 48,
    borderRadius: R.row,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: { borderColor: C.green },
  filterDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.green,
  },

  filterPanel: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.row,
    padding: 16,
    gap: 12,
    marginBottom: 24,
  },
  filterField: { gap: 6 },
  filterLabel: { fontSize: 12, fontFamily: F.semiBold, color: C.textSecondary },
  filterSelect: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    paddingHorizontal: 12,
  },
  filterValue: { color: C.textPrimary, fontSize: 14, fontFamily: F.medium, flex: 1 },
  filterPlaceholder: { color: C.textSecondary, fontSize: 14, fontFamily: F.medium, flex: 1 },
  clearFiltersText: { color: C.green, fontSize: 13, fontFamily: F.semiBold },
  categoriaLabel: { color: C.textSecondary, fontSize: 12, fontFamily: F.semiBold },
  categoriaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoriaChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoriaChipOn: { borderColor: C.green, backgroundColor: C.green },
  categoriaChipText: { color: C.textPrimary, fontSize: 13, fontFamily: F.semiBold },
  categoriaChipTextOn: { color: C.textOnGreen },

  tarjetaFila: { paddingHorizontal: 0, marginBottom: 10 },
  desafiarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: C.green,
    borderRadius: R.iconBtn,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  desafiarText: { color: C.greenInk, fontSize: 12, fontFamily: F.extraBold },

  // El mismo tamaño que el botón, apagado: la fila no cambia de alto cuando
  // un club pasa de «Desafiar» a «Ver desafío».
  pendienteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pendienteText: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold },

  stateBox: { alignItems: 'center', textAlign: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 4 },
  stateIconWrap: {
    width: 72,
    height: 72,
    borderRadius: R.hero,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  stateTitle: { fontSize: 19, fontFamily: F.bold, color: C.textPrimary, marginBottom: 8 },
  stateText: {
    fontSize: 14,
    color: C.textSecondary,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 280,
    marginBottom: 4,
  },
  retryBtn: {
    marginTop: 12,
    height: 40,
    paddingHorizontal: 20,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: { color: C.textPrimary, fontSize: 14, fontFamily: F.semiBold },

  createFab: {
    position: 'absolute',
    left: 20,
    right: 20,
    height: 56,
    borderRadius: R.row,
    backgroundColor: C.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
    elevation: 10,
  },
  createFabText: { color: C.greenInk, fontSize: 16, fontFamily: F.bold },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
  },
  modalTitle: {
    color: C.textPrimary,
    fontSize: 16,
    fontFamily: F.extraBold,
    marginBottom: 8,
  },
  modalEmpty: {
    color: C.textMuted,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  optionText: { color: C.textSecondary, fontSize: 14, fontFamily: F.semiBold, flex: 1 },
  optionTextActive: { color: C.green },
});

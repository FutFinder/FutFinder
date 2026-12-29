import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  RefreshControl,
  ActivityIndicator,
  Image,
  Platform,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { espacioBajoLaBarra } from '../navigation/barraDePestanas';
import {
  ArrowDownUp,
  ChevronRight,
  Filter,
  Map as MapIcon,
  MapPin,
  List as ListIcon,
  Search as SearchIcon,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../theme/colors';
import { Pill, Tag, Avatar, PrimaryButton, SurfaceButton } from '../components/partidos/ui';
import PartidoCard from '../components/partidos/PartidoCard';
import ClubMatchCard from '../components/partidos/ClubMatchCard';
import { esPartidoDeClubes } from '../services/clubMatchRules';
import FiltersSheet, {
  EMPTY_FILTERS,
  countActiveFilters,
  shorten,
} from '../components/partidos/FiltersSheet';
import PickerSheet from '../components/partidos/PickerSheet';
import BrandMark from '../components/BrandMark';
import NotificationBell from '../components/NotificationBell';
import WalletButton from '../components/WalletButton';
import {
  EmptyByFilters,
  EmptyByRegion,
  ErrorState,
  LoadingList,
  OfflineNotice,
} from '../components/partidos/StateViews';
import MatchMap from '../components/MatchMap';
import {
  buscarPartidos,
  contarPartidos,
  filterMatches,
  listMatchesInBounds,
} from '../services/matches';
import {
  zonaSigueVigente,
  crearSecuencia,
  cursorDePagina,
  resultadoDeCargarMas,
} from '../utils/paginacionPartidos';
import { getCurrentLocation, requestLocationPermission } from '../services/location';
import { getCurrentProfile, getCurrentUser } from '../services/auth';
import { getMyClubIds } from '../services/clubs';
import { getMyAccountStatus, searchPlayers, saveMyLocation } from '../services/profile';
import { lugarParaJugadores } from '../utils/buscarJugadoresParams.js';
import { isSupabaseConfigured } from '../services/supabase';
import {
  cacheRead,
  cacheWrite,
  isNetworkError,
  markOffline,
  markOnline,
  useOnline,
} from '../services/connectivity';
import { REGIONES, getComunasOfRegion } from '../data/regiones-chile';
import { filtrosTrasReleerPreferencia } from '../utils/filtrosIniciales';
import { DIST_OPTS, modalidadLabel, nivelLabel } from '../services/matchRules';
import { useTrueScoreAjustes } from '../services/trueScore';
import { nombrePuntajeDe } from '../utils/trueScore';
import { notify } from '../utils/notify';
import { etiquetaPosiciones } from '../utils/playerMeta';

const CACHE_KEY = 'partidos/open';

/** Partidos por página. La siguiente se pide con «Ver más partidos». */
const PAGINA = 50;
// Volver a Partidos antes de esto no repite la consulta (ver el `focus`).
const REFRESCO_AL_VOLVER_MS = 60 * 1000;

const POS_OPTS = [
  { label: 'Cualquier posición', value: null },
  { label: 'Arquero', value: 'arquero' },
  { label: 'Defensa', value: 'defensa' },
  { label: 'Lateral', value: 'lateral' },
  { label: 'Volante', value: 'volante' },
  { label: 'Mediocampista', value: 'medio' },
  { label: 'Delantero', value: 'delantero' },
];
const EDAD_JUG_OPTS = [
  { label: 'Cualquier edad', value: null },
  { label: '14–17', value: { min: 14, max: 17 } },
  { label: '18–25', value: { min: 18, max: 25 } },
  { label: '26–35', value: { min: 26, max: 35 } },
  { label: '36–45', value: { min: 36, max: 45 } },
  { label: '46+', value: { min: 46, max: 99 } },
];

/**
 * «Descubrir partidos» — pantalla principal del módulo (sección 1 del handoff).
 *
 * Mantiene todo lo que ya hacía la pantalla anterior (selector
 * Partidos/Jugadores, buscador, filtros, orden por cercanía, mapa con «buscar
 * en esta zona», aviso de cuenta suspendida) con la estética y la jerarquía
 * nuevas, y agrega los estados diferenciados que faltaban: carga con
 * skeletons, error de servidor con reintento, sin conexión con caché, sin
 * ubicación con alternativa manual y dos vacíos distintos (por filtros vs.
 * porque nadie publicó en la zona).
 */
const NOMBRES_DE_REGION = REGIONES.map((r) => r.nombre);

/*
 * «Partidos cerca de ti» del Inicio usa la ubicación GUARDADA (`mi_ubicacion`),
 * que sólo se escribía en el alta: quien la negó ahí y la activó después acá
 * seguía viendo en el Inicio los partidos de todo Chile, y una guardada vieja
 * filtraba alrededor de un punto antiguo. Se guarda una vez por sesión.
 */
let ubicacionGuardadaEnEstaSesion = false;
function guardarUbicacionUnaVez(loc) {
  if (ubicacionGuardadaEnEstaSesion) return;
  ubicacionGuardadaEnEstaSesion = true;
  saveMyLocation({ latitud: loc.latitude, longitud: loc.longitude }).catch(() => {
    ubicacionGuardadaEnEstaSesion = false;
  });
}

export default function PartidosScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  // Cómo se llama el puntaje, según el flag que responde el servidor.
  const nombreTS = nombrePuntajeDe(!!useTrueScoreAjustes().fase1);

  const online = useOnline();
  const scrollRef = useRef(null);

  const [mode, setMode] = useState(route.params?.initialMode || 'matches');
  const [view, setView] = useState('lista'); // 'lista' | 'mapa'

  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [fromCache, setFromCache] = useState(null); // timestamp del caché
  const [myUserId, setMyUserId] = useState(null);
  // Los clubes a los que pertenezco, con cualquier rol: deciden si un partido
  // de clubes me muestra «cupos para tu club» y la dirección exacta.
  const [misClubIds, setMisClubIds] = useState([]);
  const [suspended, setSuspended] = useState(null);

  const [text, setText] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // Parte en la región (y comuna) que la persona eligió en Ajustes. Antes esa
  // preferencia se guardaba y nadie la leía.
  // Se relee al volver a la pestaña: si cambió en Ajustes, los filtros la siguen.
  const preferenciaRef = useRef(null);
  useFocusEffect(
    useCallback(() => {
      let vivo = true;
      getCurrentProfile()
        .then((perfil) => {
          if (!vivo) return;
          const anterior = preferenciaRef.current;
          const siguiente = (f) => filtrosTrasReleerPreferencia(f, perfil, anterior, NOMBRES_DE_REGION);
          preferenciaRef.current = siguiente(filtrosRef.current).clave;
          setFilters((f) => siguiente(f).filtros);
        })
        .catch(() => {});
      return () => { vivo = false; };
    }, []),
  );
  const [hayMas, setHayMas] = useState(false);
  const [cargandoMas, setCargandoMas] = useState(false);
  // Un fallo al pedir la página siguiente NO es «se acabaron los partidos»:
  // se conserva el botón y se muestra el error con su reintento.
  const [errorMas, setErrorMas] = useState(null);
  // Sólo la búsqueda vigente puede escribir el listado, la caché y la
  // paginación. Sin esto, una respuesta lenta de los filtros anteriores
  // llegaba después y pisaba los resultados de los filtros actuales.
  const secuencia = useRef(crearSecuencia()).current;
  // `load` no depende de los filtros para no reconstruirse en cada tecla: lee
  // el valor vigente por referencia.
  const filtrosRef = useRef(filters);
  const textoRef = useRef(text);
  filtrosRef.current = filters;
  textoRef.current = text;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [picker, setPicker] = useState(null); // 'region' | 'comuna'
  // ¿La región o la comuna las eligió la persona, o llegaron solas del perfil?
  const [lugarAMano, setLugarAMano] = useState(false);

  // Ubicación
  const [userCoords, setUserCoords] = useState(null);
  const [locationDenied, setLocationDenied] = useState(false);

  // Mapa
  const [mapRegion, setMapRegion] = useState(null);
  const [pendingRegion, setPendingRegion] = useState(null);
  const [showSearchHere, setShowSearchHere] = useState(false);
  const [selectedMarkerId, setSelectedMarkerId] = useState(null);

  // Jugadores
  const [players, setPlayers] = useState([]);
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [playersError, setPlayersError] = useState(null);
  const [intentoJugadores, setIntentoJugadores] = useState(0);
  const [posIdx, setPosIdx] = useState(0);
  const [edadIdx, setEdadIdx] = useState(0);

  useEffect(() => {
    if (route.params?.initialMode) {
      setMode(route.params.initialMode);
      navigation.setParams({ initialMode: undefined });
    }
  }, [route.params?.initialMode, navigation]);

  // Quien llega desde «Ver partidos sin mínimo» tiene que aterrizar con ese
  // filtro puesto, no en el buscador general con los mismos partidos que
  // acaban de rechazarlo.
  useEffect(() => {
    if (route.params?.initialFilters) {
      setFilters((prev) => ({ ...prev, ...route.params.initialFilters }));
      navigation.setParams({ initialFilters: undefined });
    }
  }, [route.params?.initialFilters, navigation]);

  // ------------------------------------------------------------- carga

  /**
   * La ubicación, por su cuenta y sin bloquear a nadie.
   *
   * Escribe la distancia y el encuadre inicial del mapa. Si no llega —permiso
   * denegado, o un navegador que no contesta— la pantalla se queda con el
   * encuadre de Santiago y marca `locationDenied`, que es lo que ya hacía.
   * `getCurrentLocation()` siempre termina desde G01, pero aun así no se
   * espera: el listado no tiene por qué depender de ella.
   */
  const pedirUbicacion = useCallback(() => {
    getCurrentLocation()
      .then((loc) => {
        if (loc?.ok) {
          guardarUbicacionUnaVez(loc);
          setUserCoords({ lat: loc.latitude, lng: loc.longitude });
          setLocationDenied(false);
          setMapRegion((prev) =>
            prev || {
              latitude: loc.latitude,
              longitude: loc.longitude,
              latitudeDelta: 0.08,
              longitudeDelta: 0.08,
            }
          );
        } else {
          setUserCoords(null);
          setLocationDenied(true);
          setMapRegion((prev) =>
            prev || {
              latitude: -33.4489,
              longitude: -70.6693,
              latitudeDelta: 0.2,
              longitudeDelta: 0.2,
            }
          );
        }
      })
      .catch(() => {});
  }, []);

  // Qué está mostrando la lista, para que el refresco al volver a la pestaña
  // pida LO MISMO: antes cada foco traía sólo la primera página de la búsqueda
  // general, así que se perdían las páginas de «Ver más» y la zona buscada en
  // el mapa (auditoría de flujos, 2026-12-20). `zonaRef` es la región de
  // «Buscar en esta zona» vigente; `cuantosRef`, cuántos partidos hay a la vista.
  const zonaRef = useRef(null);
  // Con una zona del mapa a la vista, la región y la comuna no filtran: se
  // movía el mapa a otra región y la lista quedaba vacía.
  const [porZona, setPorZona] = useState(false);
  const cuantosRef = useRef(0);

  const load = useCallback(async ({ silent = false, limite = PAGINA } = {}) => {
    if (!silent) setLoadError(null);
    // Una búsqueda general reemplaza a la de zona.
    zonaRef.current = null;
    // Una búsqueda nueva reemplaza el listado entero, así que el error de la
    // página siguiente deja de tener a qué referirse.
    setErrorMas(null);
    const turno = secuencia.abrir();
    /*
     * La ubicación va FUERA del `Promise.all` (G01). Sólo alimenta la
     * distancia y el encuadre del mapa: ningún partido depende de ella para
     * aparecer. Dentro, era lo único que podía no contestar nunca y dejaba la
     * pantalla en «Buscando…» para siempre. Ahora el listado no la espera.
     */
    pedirUbicacion();

    const [res, user, status, misClubes] = await Promise.all([
      // Los filtros que la base sabe resolver van EN la consulta: antes se
      // traían los N partidos más próximos y se filtraba después, así que uno
      // que calzaba pero caía fuera de esos N era invisible. `lleno` también
      // viene, porque el filtro «Todos» los promete y es donde se descubre la
      // lista de espera.
      buscarPartidos({ filtros: filtrosRef.current, texto: textoRef.current, limite }).catch(
        (e) => ({ data: [], hayMas: false, error: e })
      ),
      getCurrentUser(),
      getMyAccountStatus().catch(() => null),
      getMyClubIds().catch(() => ({ data: [] })),
    ]);

    // Llegó tarde: entremedio se cambió un filtro (o se pidió otra página) y
    // esta respuesta ya no corresponde a lo que la pantalla está mostrando.
    // Se descarta entera, incluida la escritura de la caché. Los indicadores
    // sí se sueltan: la búsqueda vigente es la que manda en el contenido, pero
    // nadie más va a apagar estos dos.
    if (!secuencia.vigente(turno)) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setPorZona(false);
    setMyUserId(user?.id || null);
    setMisClubIds(misClubes?.data || []);
    setSuspended(status?.suspended ? status : null);

    if (res.error) {
      const net = isNetworkError(res.error);
      if (net) markOffline();
      const cached = await cacheRead(CACHE_KEY);
      if (cached?.value) {
        setMatches(cached.value);
        setFromCache(cached.at);
        setLoadError(net ? null : res.error);
      } else {
        setMatches([]);
        setFromCache(null);
        setLoadError(res.error);
      }
    } else {
      markOnline();
      setMatches(res.data || []);
      setHayMas(!!res.hayMas);
      setFromCache(null);
      setLoadError(null);
      cacheWrite(CACHE_KEY, res.data || []);
    }

    setLoading(false);
    setRefreshing(false);
  }, [secuencia, pedirUbicacion]);

  /** La página siguiente, sin perder lo que ya está en pantalla. */
  const cargarMas = useCallback(async () => {
    if (cargandoMas || !hayMas) return;
    setCargandoMas(true);
    setErrorMas(null);
    const turno = secuencia.abrir();
    // El cursor es el par (hora, id) del último partido: con sólo la hora, un
    // partido que empataba con él en el corte entre páginas se perdía.
    const res = await buscarPartidos({
      filtros: filtrosRef.current,
      texto: textoRef.current,
      limite: PAGINA,
      despuesDe: cursorDePagina(matches),
    }).catch((e) => ({ data: [], hayMas: false, error: e }));

    if (!secuencia.vigente(turno)) {
      setCargandoMas(false);
      return;
    }

    // Por id: dos páginas pueden solaparse si alguien publica entremedio. Y un
    // error conserva la lista, el cursor y el botón, en vez de disfrazarse de
    // «no hay más partidos».
    const siguiente = resultadoDeCargarMas({ previos: matches, hayMasPrevio: hayMas, res });
    setMatches(siguiente.matches);
    setHayMas(siguiente.hayMas);
    setErrorMas(siguiente.error);
    setCargandoMas(false);
  }, [cargandoMas, hayMas, matches, secuencia]);

  // Actualizar lo que se está mirando: la zona del mapa si hay una, o la
  // búsqueda general. `load` suelta la zona, así que al deslizar o al cambiar
  // un filtro se volvía a la región (auditoría 75).
  const buscarEnZonaRef = useRef(null);
  const recargar = async (opciones = { silent: true }) => {
    if (!zonaRef.current) return load(opciones);
    await buscarEnZonaRef.current(zonaRef.current);
    setRefreshing(false);
  };
  const lugarRef = useRef({ region: filters.region, comuna: filters.comuna });

  // Cambiar un filtro o el texto vuelve a preguntarle a la base. El texto se
  // deja reposar: si no, cada letra sería una consulta. La primera vuelta se
  // salta: la carga inicial ya pidió lo mismo, y sin esto entrar al buscador
  // disparaba dos consultas idénticas.
  const yaPregunto = useRef(false);
  useEffect(() => {
    if (!yaPregunto.current) {
      yaPregunto.current = true;
      return undefined;
    }
    // Elegir otra región o comuna sí es pedir otra búsqueda.
    if (!zonaSigueVigente(lugarRef.current, filters)) zonaRef.current = null;
    lugarRef.current = { region: filters.region, comuna: filters.comuna };
    const t = setTimeout(() => recargar(), text.trim() ? 350 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, text]);

  // Cuándo se pidió el listado por última vez. El `focus` también se dispara
  // al montar (doble carga) y en cada vuelta desde un detalle, donde rehacer
  // la consulta movía la lista bajo el dedo sin ganar nada: sólo se refresca
  // al volver si pasó un rato (auditoría de flujos, 2026-12-20).
  const ultimoRefrescoRef = useRef(0);
  useEffect(() => {
    ultimoRefrescoRef.current = Date.now();
    load();
  }, [load]);

  cuantosRef.current = matches.length;

  /** Partidos dentro de una región del mapa. Devuelve `true` si cargó. */
  const buscarEnZona = useCallback(async (r) => {
    const turno = secuencia.abrir();
    const { data, error } = await listMatchesInBounds({
      minLat: r.latitude - r.latitudeDelta / 2,
      maxLat: r.latitude + r.latitudeDelta / 2,
      minLng: r.longitude - r.longitudeDelta / 2,
      maxLng: r.longitude + r.longitudeDelta / 2,
      limit: 200,
      estados: ['abierto', 'lleno'],
    }).catch((e) => ({ data: null, error: e }));
    if (!secuencia.vigente(turno)) return false;
    if (error) {
      // Antes el fallo se tragaba: el botón no hacía nada y no se sabía por qué.
      notify('No pudimos buscar en esta zona', 'Revisa tu conexión e inténtalo de nuevo.', 'error');
      return false;
    }
    zonaRef.current = r;
    setPorZona(true);
    setMatches(data || []);
    // Este resultado es por zona del mapa, no por la búsqueda general
    // paginada: sin esto, «Ver más partidos» seguía ofreciendo la página
    // siguiente de la búsqueda anterior con un offset que ya no
    // correspondía a nada, mezclando partidos de acá con los de allá.
    setHayMas(false);
    return true;
  }, [secuencia]);
  buscarEnZonaRef.current = buscarEnZona;

  // Al volver de publicar/gestionar, el listado se refresca solo, con la
  // misma vista que había: la zona del mapa, o todas las páginas ya abiertas.
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (Date.now() - ultimoRefrescoRef.current < REFRESCO_AL_VOLVER_MS) return;
        ultimoRefrescoRef.current = Date.now();
        if (zonaRef.current) {
          buscarEnZona(zonaRef.current);
          return;
        }
        load({ silent: true, limite: Math.max(PAGINA, cuantosRef.current) });
      }),
    [navigation, load, buscarEnZona]
  );

  const handleEnableLocation = async () => {
    const { granted } = await requestLocationPermission();
    if (!granted) {
      setLocationDenied(true);
      // Con el permiso ya negado el sistema no vuelve a preguntar: tocar acá
      // no hacía nada a la vista.
      notify(
        'No pudimos usar tu ubicación',
        Platform.OS === 'web'
          ? 'Actívala en los permisos de este sitio, en tu navegador, y vuelve a intentarlo.'
          : 'Actívala para FutFinder en los ajustes del teléfono y vuelve a intentarlo.',
        'error'
      );
      return;
    }
    const loc = await getCurrentLocation();
    if (loc?.ok) {
      guardarUbicacionUnaVez(loc);
      setUserCoords({ lat: loc.latitude, lng: loc.longitude });
      setLocationDenied(false);
    }
  };

  const handleSearchHere = useCallback(async () => {
    const r = pendingRegion || mapRegion;
    if (!r) return;
    if (await buscarEnZona(r)) {
      setMapRegion(r);
      setShowSearchHere(false);
      setSelectedMarkerId(null);
    }
  }, [pendingRegion, mapRegion, buscarEnZona]);

  // ------------------------------------------------------------ filtros

  const applyFilterSet = useCallback(
    (f) => filterMatches(
      matches,
      { ...f, text, ...(porZona ? { region: null, comuna: null } : {}) },
      userCoords,
      // Con páginas pendientes, «cercanos» sería sólo entre las primeras.
      { porCercania: !hayMas }
    ),
    [matches, text, userCoords, porZona, hayMas]
  );

  const filtered = useMemo(() => applyFilterSet(filters), [applyFilterSet, filters]);
  const activeCount = countActiveFilters(filters);
  const hasQuery = text.trim().length > 0;

  /**
   * Sugerencias reales: qué pasaría si suelto un filtro.
   *
   * Antes se contaban sobre la lista en memoria, que traía TODOS los partidos
   * próximos. Ahora la consulta ya viene filtrada, así que la lista no tiene
   * los partidos que el filtro dejó fuera: cada sugerencia se cuenta con su
   * propia consulta de conteo, y solo cuando la búsqueda quedó vacía. La
   * distancia es la excepción: se calcula en el teléfono, así que esa se
   * sigue contando acá.
   */
  const [suggestions, setSuggestions] = useState([]);
  useEffect(() => {
    if (mode !== 'matches' || loading || filtered.length > 0) {
      setSuggestions([]);
      return undefined;
    }
    let vivo = true;
    (async () => {
      const out = [];

      if (filters.maxKm != null) {
        const wider = DIST_OPTS.filter((d) => d.value == null || d.value > filters.maxKm);
        for (const d of wider) {
          const f = { ...filters, maxKm: d.value };
          const n = applyFilterSet(f).length;
          if (n > 0) {
            out.push({
              label: d.value == null ? 'Quitar el límite de distancia' : `Ampliar a ${d.label}`,
              count: n,
              filtros: f,
              texto: text,
            });
            break;
          }
        }
      }

      const candidatos = [
        filters.nivel && [{ ...filters, nivel: null }, `Quitar «${nivelLabel(filters.nivel)}»`],
        filters.modalidad && [{ ...filters, modalidad: null }, 'Aceptar todas las modalidades'],
        filters.categoria && [{ ...filters, categoria: null }, 'Ver todas las categorías'],
        filters.fecha !== 'todos' && [{ ...filters, fecha: 'todos' }, 'Incluir otros días'],
        filters.comuna && [
          { ...filters, comuna: null },
          `Buscar en toda ${shorten(filters.region || '')}`.trim(),
        ],
        filters.sinMinimoTrust && [
          { ...filters, sinMinimoTrust: false },
          `Incluir partidos con ${nombreTS} mínimo`,
        ],
        // «Con cupos» viene puesto por defecto: el primer día, el único
        // partido de la zona puede estar lleno y la lista quedaba vacía.
        filters.disponibilidad === 'con_cupos' && [
          { ...filters, disponibilidad: 'todos' },
          'Incluir partidos completos (lista de espera)',
        ],
        // La región llega sola desde el perfil.
        filters.region && [{ ...filters, region: null, comuna: null }, 'Ver todas las regiones'],
        text.trim() && [filters, `Quitar la búsqueda «${text.trim()}»`, ''],
      ].filter(Boolean);

      for (const [f, label, texto = text] of candidatos) {
        if (out.length >= 3) break;
        const n = await contarPartidos({ filtros: f, texto });
        if (!vivo) return;
        if (n > 0) out.push({ label, count: n, filtros: f, texto });
      }

      if (vivo) setSuggestions(out.slice(0, 3));
    })();
    return () => {
      vivo = false;
    };
  }, [mode, loading, filtered.length, filters, text, applyFilterSet, nombreTS]);

  // ---------------------------------------------------------- jugadores

  const lugarJug = lugarParaJugadores({
    texto: text, region: filters.region, comuna: filters.comuna, elegidoAMano: lugarAMano,
  });
  useEffect(() => {
    if (mode !== 'players') return;
    let cancelled = false;
    setLoadingPlayers(true);
    const edad = EDAD_JUG_OPTS[edadIdx].value;
    const t = setTimeout(async () => {
      const { data, error } = await searchPlayers(text, {
        limit: 30,
        filters: {
          posicion: POS_OPTS[posIdx].value,
          region: lugarJug.region,
          comuna: lugarJug.comuna,
          edadMin: edad?.min ?? null,
          edadMax: edad?.max ?? null,
        },
      });
      if (!cancelled) {
        setPlayers(data || []);
        setPlayersError(error || null);
        setLoadingPlayers(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [mode, text, posIdx, edadIdx, lugarJug.region, lugarJug.comuna, intentoJugadores]);

  // ----------------------------------------------------------- navegación

  const openMatch = (id) => navigation.getParent()?.navigate('MatchDetail', { matchId: id });
  const openPublish = () => navigation.getParent()?.navigate('CreateMatch');

  const zoneLabel = porZona
    ? 'En la zona del mapa'
    : filters.comuna
    ? `${filters.comuna} · ${shorten(filters.region)}`
    : filters.region
    ? shorten(filters.region)
    : userCoords
    ? 'Todo Chile, los más cercanos primero'
    : 'Elige tu zona para ver partidos cerca';

  // Qué está achicando la búsqueda de jugadores, además del texto.
  const filtrosDeJugadores = [
    lugarJug.comuna || (lugarJug.region ? shorten(lugarJug.region) : null),
    POS_OPTS[posIdx].value !== null ? POS_OPTS[posIdx].label.toLowerCase() : null,
    EDAD_JUG_OPTS[edadIdx].value !== null ? `${EDAD_JUG_OPTS[edadIdx].label} años` : null,
  ].filter(Boolean).join(' · ');

  // Va bajo la lista y también en el vacío por filtros: sin él ahí, con un
  // filtro de distancia sólo se revisaba la primera página.
  const verMas = hayMas ? (
    <>
      {/* Un fallo de la página siguiente no borra el botón: lo que ya está en
          pantalla se conserva y se puede volver a pedir la MISMA página, sin
          recargar la búsqueda. */}
      {errorMas ? (
        <Text style={styles.errorMas}>
          {filtered.length > 0
            ? `No pudimos cargar más partidos. Los ${filtered.length} de arriba siguen acá; vuelve a intentarlo.`
            : 'No pudimos cargar más partidos. Vuelve a intentarlo.'}
        </Text>
      ) : null}
      <SurfaceButton
        label={cargandoMas ? 'Buscando más…' : errorMas ? 'Reintentar' : 'Ver más partidos'}
        onPress={cargarMas}
        height={48}
        disabled={cargandoMas}
        style={{ marginTop: 12 }}
      />
    </>
  ) : null;

  // ------------------------------------------------------------- render

  if (suspended) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <Header />
          <View style={{ paddingHorizontal: 16, paddingTop: 20 }}>
            <View style={styles.suspended}>
              <Text style={styles.suspendedTitle}>Tu cuenta tiene una restricción activa</Text>
              {/*
                * El motivo NO se lee de ninguna parte: `profiles` guarda
                * `estado` y `suspended_until`, y nada más. Decir «tu Trust
                * Score llegó a 0» era adivinar —y con TrueScore (fase 1) es
                * derechamente falso: el disparador `tg_auto_suspend` no
                * suspende por puntaje. Una restricción puede venir de un
                * reporte o de una revisión, así que el texto dice lo único
                * que sabemos y deja la fecha cuando existe.
                */}
              <Text style={styles.suspendedText}>
                Por ahora no puedes buscar ni unirte a partidos.
                {suspended.suspended_until
                  ? ` Se reactiva el ${new Date(suspended.suspended_until).toLocaleDateString('es-CL', { day: '2-digit', month: 'long' })}.`
                  : ' Escríbenos desde Ajustes si no sabes por qué.'}
              </Text>
            </View>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <Header />

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.scroll, { paddingBottom: espacioBajoLaBarra(insets.bottom) }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                recargar({});
              }}
              tintColor={C.green}
              colors={[C.green]}
            />
          }
        >
          {/* Título de la pantalla */}
          <View style={styles.titleBlock}>
            <Text style={styles.h1}>Partidos</Text>
            <Text style={styles.h1sub} numberOfLines={1}>
              {mode === 'matches' ? zoneLabel : 'Encuentra jugadores para tu partido'}
            </Text>
          </View>

          {/* Selector Partidos / Jugadores */}
          <View style={styles.modeRow}>
            <ModeTab
              label="Partidos"
              icon={Users}
              active={mode === 'matches'}
              onPress={() => setMode('matches')}
            />
            <ModeTab
              label="Jugadores"
              icon={UserIcon}
              active={mode === 'players'}
              onPress={() => setMode('players')}
            />
          </View>

          {/* Buscador */}
          <View style={[styles.search, hasQuery && styles.searchActive]}>
            <SearchIcon color={hasQuery ? C.green : C.textSecondary} size={16} strokeWidth={2} />
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={
                mode === 'matches'
                  ? 'Buscar por comuna, cancha o nombre…'
                  : 'Buscar jugador por nombre de usuario…'
              }
              placeholderTextColor={C.textPlaceholder}
              style={styles.searchInput}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {hasQuery ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setText('')}
                hitSlop={10}
                accessibilityLabel="Limpiar búsqueda"
                style={styles.clearBtn}
              >
                <X color={C.textSoft} size={11} strokeWidth={3} />
              </Pressable>
            ) : null}
          </View>

          {/* ===================== PARTIDOS ===================== */}
          {mode === 'matches' ? (
            <>
              {/* Pills de filtro */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pills}
              >
                <Pill
                  icon={MapPin}
                  label={porZona ? 'Zona del mapa' : filters.region ? shorten(filters.region) : 'Región'}
                  active={porZona || !!filters.region}
                  onPress={() => setPicker('region')}
                />
                {filters.region && !porZona ? (
                  <Pill
                    label={filters.comuna || 'Comuna'}
                    active={!!filters.comuna}
                    onPress={() => setPicker('comuna')}
                  />
                ) : null}
                <Pill
                  label={(userCoords && DIST_OPTS.find((d) => d.value === filters.maxKm)?.label) || 'Cualquier dist.'}
                  active={!!userCoords && filters.maxKm != null}
                  onPress={() => setFiltersOpen(true)}
                />
                <Pill
                  label={
                    { todos: 'Cualquier día', hoy: 'Hoy', manana: 'Mañana', finde: 'Fin de semana' }[
                      filters.fecha
                    ]
                  }
                  active={filters.fecha !== 'todos'}
                  onPress={() => setFiltersOpen(true)}
                />
                <Pill
                  label={modalidadLabel(filters) || 'Modalidad'}
                  active={!!filters.modalidad}
                  onPress={() => setFiltersOpen(true)}
                />
                <Pill
                  label={filters.nivel ? nivelLabel(filters.nivel) : 'Nivel'}
                  active={!!filters.nivel}
                  onPress={() => setFiltersOpen(true)}
                />
                <Pill
                  label="Más filtros"
                  icon={Filter}
                  active={activeCount > 0}
                  onPress={() => setFiltersOpen(true)}
                />
              </ScrollView>

              {/* Contador + orden + vista */}
              <View style={styles.statusRow}>
                <View style={styles.statusLeft}>
                  <Text style={styles.count}>
                    {loading
                      ? 'Buscando…'
                      : `${filtered.length}${hayMas ? '+' : ''} ${
                          filtered.length === 1 ? 'partido' : 'partidos'
                        }`}
                  </Text>
                  {activeCount > 0 || hasQuery ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setFilters(EMPTY_FILTERS);
                        setText('');
                      }}
                      hitSlop={8}
                    >
                      <Text style={styles.clearLink}>Limpiar</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={styles.statusRight}>
                  <ArrowDownUp color={C.green} size={13} strokeWidth={2} />
                  <Text style={styles.sort}>{userCoords && !hayMas ? 'Más cercanos' : 'Próximos en hora'}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setView(view === 'lista' ? 'mapa' : 'lista')}
                    hitSlop={8}
                    accessibilityLabel={view === 'lista' ? 'Ver en el mapa' : 'Ver como lista'}
                    style={styles.viewToggle}
                  >
                    {view === 'lista' ? (
                      <MapIcon color={C.textStrong} size={14} strokeWidth={2} />
                    ) : (
                      <ListIcon color={C.textStrong} size={14} strokeWidth={2} />
                    )}
                  </Pressable>
                </View>
              </View>

              {/* Sin conexión → contenido en caché */}
              {fromCache && !online ? (
                <View style={{ marginBottom: 10 }}>
                  <OfflineNotice at={fromCache} onRetry={() => load()} />
                </View>
              ) : null}

              {/* Mapa */}
              {view === 'mapa' && mapRegion ? (
                <View style={{ marginBottom: 12 }}>
                  <MatchMap
                    initialRegion={mapRegion}
                    matches={filtered}
                    selectedId={selectedMarkerId}
                    onSelectMarker={(m) => setSelectedMarkerId(m.id)}
                    onRegionChange={(r) => {
                      setPendingRegion(r);
                      setShowSearchHere(true);
                    }}
                    onSearchHere={handleSearchHere}
                    showSearchHere={showSearchHere}
                    userCoords={userCoords}
                  />
                  {selectedMarkerId
                    ? (() => {
                        const sel = filtered.find((m) => m.id === selectedMarkerId);
                        if (!sel) return null;
                        return (
                          <View style={{ marginTop: 10 }}>
                            {esPartidoDeClubes(sel) ? (
                              <ClubMatchCard
                                match={sel}
                                misClubIds={misClubIds}
                                onPress={() => openMatch(sel.id)}
                              />
                            ) : (
                              <PartidoCard
                                match={sel}
                                distanceKm={sel._distanciaKm}
                                isMine={sel.id_organizador === myUserId}
                                onPress={() => openMatch(sel.id)}
                              />
                            )}
                          </View>
                        );
                      })()
                    : null}
                </View>
              ) : null}

              {/* Contenido */}
              {loading ? (
                <LoadingList />
              ) : loadError ? (
                <ErrorState
                  onRetry={() => {
                    setLoading(true);
                    load();
                  }}
                  detail={loadError.message}
                />
              ) : filtered.length === 0 ? (
                /*
                  Dos vacíos distintos, nunca el mismo mensaje:
                  · hay partidos publicados pero los filtros los dejaron fuera
                  · no hay ningún partido publicado en la zona
                */
                /*
                  La consulta ya viene filtrada desde el servidor, así que
                  `matches` vacío no dice si hay partidos en otra parte: lo
                  dicen las sugerencias, que cuentan soltando un filtro. Antes
                  cualquier búsqueda sin resultados decía «nadie ha publicado».
                */
                (activeCount > 0 || hasQuery) && (matches.length > 0 || suggestions.length > 0) ? (
                  <>
                    {/* La distancia y la edad se filtran en el teléfono, sobre
                        las páginas ya pedidas: que ninguno calce acá no dice
                        que no haya más adelante. */}
                    {hayMas ? (
                      <Text style={styles.sinCalce}>
                        Ninguno de los {matches.length} partidos más próximos calza con tus filtros.
                        Puede haber otros más adelante.
                      </Text>
                    ) : null}
                    {verMas}
                    <EmptyByFilters
                      suggestions={suggestions}
                      onAplicar={(s) => {
                        setFilters(s.filtros);
                        setText(s.texto);
                      }}
                      onClearFilters={() => {
                        setFilters(EMPTY_FILTERS);
                        setText('');
                      }}
                      onPublish={openPublish}
                    />
                  </>
                ) : (
                  /*
                    Sin partidos, el vacío dice que no hay partidos: antes, con
                    el GPS apagado, decía «Ubicación desactivada» y el jugador
                    creía que encendiéndolo iban a aparecer. La lista no
                    depende de la ubicación (G01); la pista va aparte.
                  */
                  <>
                    {locationDenied ? (
                      <Pressable accessibilityRole="button" onPress={handleEnableLocation} style={styles.locHint}>
                        <MapPin color={C.gold} size={14} strokeWidth={2} />
                        <Text style={styles.locHintText}>
                          Sin ubicación no calculamos la distancia. Toca para activarla.
                        </Text>
                      </Pressable>
                    ) : null}
                    <EmptyByRegion
                      regionLabel={filters.region ? shorten(filters.region) : null}
                      onPublish={openPublish}
                      onChangeRegion={() => setPicker('region')}
                    />
                  </>
                )
              ) : (
                <>
                  {locationDenied ? (
                    <Pressable accessibilityRole="button" onPress={handleEnableLocation} style={styles.locHint}>
                      <MapPin color={C.gold} size={14} strokeWidth={2} />
                      <Text style={styles.locHintText}>
                        Sin ubicación no calculamos la distancia. Toca para activarla.
                      </Text>
                    </Pressable>
                  ) : null}
                  <View style={{ gap: 9 }}>
                    {filtered.map((m) =>
                      esPartidoDeClubes(m) ? (
                        <ClubMatchCard
                          key={m.id}
                          match={m}
                          misClubIds={misClubIds}
                          onPress={() => openMatch(m.id)}
                        />
                      ) : (
                        <PartidoCard
                          key={m.id}
                          match={m}
                          distanceKm={m._distanciaKm}
                          isMine={m.id_organizador === myUserId}
                          onPress={() => openMatch(m.id)}
                        />
                      )
                    )}
                  </View>
                  {verMas}
                  <PrimaryButton
                    label="Publicar un partido"
                    onPress={openPublish}
                    height={50}
                    style={{ marginTop: 16 }}
                  />
                </>
              )}

              {!isSupabaseConfigured ? (
                <Text style={styles.demo}>
                  Modo demo — sin Supabase configurado los partidos son de ejemplo y las
                  acciones no se guardan.
                </Text>
              ) : null}
            </>
          ) : (
            /* ===================== JUGADORES ===================== */
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pills}
              >
                <Pill
                  icon={MapPin}
                  label={lugarJug.region ? shorten(lugarJug.region) : 'Región'}
                  active={!!lugarJug.region}
                  onPress={() => setPicker('region')}
                />
                {lugarJug.region ? (
                  <Pill
                    label={filters.comuna || 'Comuna'}
                    active={!!filters.comuna}
                    onPress={() => setPicker('comuna')}
                  />
                ) : null}
                <Pill
                  label={POS_OPTS[posIdx].label}
                  active={POS_OPTS[posIdx].value !== null}
                  onPress={() => setPosIdx((posIdx + 1) % POS_OPTS.length)}
                />
                <Pill
                  label={EDAD_JUG_OPTS[edadIdx].label}
                  active={EDAD_JUG_OPTS[edadIdx].value !== null}
                  onPress={() => setEdadIdx((edadIdx + 1) % EDAD_JUG_OPTS.length)}
                />
              </ScrollView>

              <View style={styles.statusRow}>
                <Text style={styles.count}>
                  {loadingPlayers
                    ? 'Buscando…'
                    : hasQuery
                    ? `${players.length} ${players.length === 1 ? 'jugador' : 'jugadores'}`
                    : 'Sugeridos por reputación'}
                </Text>
              </View>

              {loadingPlayers ? (
                <View style={{ paddingVertical: 34 }}>
                  <ActivityIndicator color={C.green} />
                </View>
              ) : playersError ? (
                <ErrorState
                  title="No pudimos buscar jugadores"
                  onRetry={() => setIntentoJugadores((n) => n + 1)}
                  detail={playersError.message}
                />
              ) : players.length === 0 ? (
                <View style={{ paddingVertical: 30, paddingHorizontal: 20, alignItems: 'center' }}>
                  <Text style={styles.emptyTitle}>Sin resultados</Text>
                  <Text style={styles.emptyText}>
                    {filtrosDeJugadores
                      ? `No encontramos jugadores${hasQuery ? ` con «${text.trim()}»` : ''} en ${filtrosDeJugadores}.`
                      : hasQuery
                      ? `No encontramos jugadores con «${text.trim()}». Revisa el nombre de usuario.`
                      : 'Escribe el nombre de usuario de un jugador para encontrarlo.'}
                  </Text>
                  {/* La región llega sola desde el perfil: sin decirlo, un amigo
                      de otra región bien escrito «no existía». */}
                  {filtrosDeJugadores ? (
                    <SurfaceButton
                      label="Buscar en todo Chile"
                      onPress={() => {
                        setFilters((f) => ({ ...f, region: null, comuna: null }));
                        setPosIdx(0);
                        setEdadIdx(0);
                      }}
                      height={44}
                      style={{ marginTop: 14, paddingHorizontal: 18 }}
                    />
                  ) : null}
                </View>
              ) : (
                <View style={{ gap: 9 }}>
                  {players.map((p) => (
                    <Pressable
                      accessibilityRole="button"
                      key={p.id}
                      onPress={() => navigation.getParent()?.navigate('UserProfile', { userId: p.id })}
                      style={({ pressed }) => [styles.playerCard, pressed && { opacity: 0.85 }]}
                    >
                      {p.foto_url ? (
                        <Image source={{ uri: p.foto_url }} style={styles.playerAvatar} />
                      ) : (
                        <Avatar name={p.username} size={44} />
                      )}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={styles.playerName}>
                          @{p.username || 'jugador'}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                          {etiquetaPosiciones(p.posicion_preferida) ? (
                            <Tag label={etiquetaPosiciones(p.posicion_preferida).split(' · ')[0]} />
                          ) : null}
                          {p.comuna ? <Tag label={p.comuna} /> : null}
                          <Tag
                            label={
                              p.rating_count > 0
                                ? `★ ${Number(p.rating_nivel_avg || 0).toFixed(1)} (${p.rating_count})`
                                : `${nombreTS} ${p.trust_score ?? '—'}`
                            }
                            tone="green"
                          />
                        </View>
                      </View>
                      <ChevronRight color={C.textSecondary} size={17} />
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}

        </ScrollView>
      </SafeAreaView>

      <FiltersSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={filters}
        onApply={setFilters}
        tieneUbicacion={!!userCoords}
        onActivarUbicacion={handleEnableLocation}
        // Contar en el teléfono sólo sirve para lo que se ACHICA o para la
        // distancia: lo demás lo resuelve el servidor y la lista no trae lo que
        // el filtro dejó fuera («Mostrar 0» al ampliar la región).
        previewCount={(f) =>
          Object.keys(f).some((k) => k !== 'maxKm' && JSON.stringify(f[k]) !== JSON.stringify(filters[k]))
            ? null
            : applyFilterSet(f).length
        }
      />
      <PickerSheet
        visible={picker === 'region'}
        onClose={() => setPicker(null)}
        title="Región"
        options={REGIONES.map((r) => ({ value: r.nombre, label: r.nombre }))}
        value={filters.region}
        searchPlaceholder="Buscar región…"
        allowClear
        clearLabel="Cualquier región"
        onSelect={(v) => {
          // Elegir la misma región también saca de «Zona del mapa».
          zonaRef.current = null;
          setLugarAMano(!!v);
          setFilters((f) => ({ ...f, region: v, comuna: null }));
        }}
      />
      <PickerSheet
        visible={picker === 'comuna'}
        onClose={() => setPicker(null)}
        title="Comuna"
        subtitle={
          filters.region
            ? `${getComunasOfRegion(filters.region).length} en ${shorten(filters.region)}`
            : ''
        }
        options={filters.region ? getComunasOfRegion(filters.region) : []}
        value={filters.comuna}
        searchPlaceholder="Buscar comuna…"
        allowClear
        clearLabel="Cualquier comuna"
        onSelect={(v) => {
          if (v) setLugarAMano(true);
          setFilters((f) => ({ ...f, comuna: v }));
        }}
      />
    </View>
  );
}

function Header() {
  // Sin botón de filtros: abría la misma hoja que el chip «Más filtros», y con
  // él la cabecera no cabía en un teléfono de 375 px.
  return (
    <View style={styles.header}>
      <BrandMark />
      <View style={styles.headerActions}>
        <WalletButton />
        <NotificationBell />
      </View>
    </View>
  );
}

function ModeTab({ label, icon: Icon, active, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.modeTab,
        active ? styles.modeTabOn : styles.modeTabOff,
        pressed && { opacity: 0.85 },
      ]}
    >
      <Icon color={active ? C.greenInk : C.textSecondary} size={16} strokeWidth={active ? 2.3 : 1.9} />
      <Text style={[styles.modeTabText, active && styles.modeTabTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 16 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  titleBlock: { marginBottom: 14 },
  h1: { fontSize: 31, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -1, lineHeight: 34 },
  h1sub: { fontSize: 12.5, fontFamily: F.medium, color: C.textFaint, marginTop: 4 },

  modeRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  modeTab: {
    flex: 1,
    height: 42,
    borderRadius: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  modeTabOn: { backgroundColor: C.green },
  modeTabOff: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.hairline },
  modeTabText: { fontSize: 13.5, fontFamily: F.semiBold, color: C.textSecondary },
  modeTabTextOn: { color: C.greenInk, fontFamily: F.bold },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    height: 46,
    paddingHorizontal: 13,
    borderRadius: R.row,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  searchActive: { borderColor: alfa(C.green, 0.45) },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontFamily: F.medium,
    color: C.textPrimary,
    ...({ outlineStyle: 'none' }),
  },
  clearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: C.track,
    alignItems: 'center',
    justifyContent: 'center',
  },

  pills: { flexDirection: 'row', gap: 5, paddingTop: 11, paddingRight: 16 },

  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    paddingBottom: 8,
    gap: 10,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  count: { fontSize: 12, fontFamily: F.semiBold, color: C.textSecondary },
  clearLink: { fontSize: 12, fontFamily: F.semiBold, color: C.red },
  sort: { fontSize: 12, fontFamily: F.semiBold, color: C.green },
  viewToggle: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },

  locHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.goldSoft,
    borderWidth: 1,
    borderColor: C.goldBorder,
    borderRadius: R.row,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  locHintText: { flex: 1, fontSize: 11.5, fontFamily: F.semiBold, color: C.gold },

  playerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.cardSm,
    padding: 12,
  },
  playerAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.chip },
  playerName: { fontSize: 14.5, fontFamily: F.bold, color: C.textPrimary },

  emptyTitle: { fontSize: 16, fontFamily: F.bold, color: C.textPrimary },
  emptyText: {
    fontSize: 12.5,
    lineHeight: 19,
    color: C.textFaint,
    textAlign: 'center',
    marginTop: 6,
  },

  suspended: {
    backgroundColor: C.redSoft,
    borderWidth: 1,
    borderColor: C.redBorder,
    borderRadius: R.cardSm,
    padding: 20,
  },
  suspendedTitle: { fontSize: 17, fontFamily: F.bold, color: C.red },
  suspendedText: { fontSize: 13, lineHeight: 20, color: C.textSoft, marginTop: 8 },

  demo: {
    fontSize: 11,
    lineHeight: 16,
    color: C.textGhost,
    textAlign: 'center',
    marginTop: 18,
  },
  errorMas: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: F.medium,
    color: C.textMuted,
    textAlign: 'center',
    marginTop: 14,
  },
  sinCalce: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: F.medium,
    color: C.textMuted,
    textAlign: 'center',
    marginTop: 14,
  },
});

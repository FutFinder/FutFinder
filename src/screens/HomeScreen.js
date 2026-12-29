import React, { useState, useCallback, useRef } from 'react';
import { ActivityIndicator, View, ScrollView, RefreshControl, Text, Pressable, Modal, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';

import TacticalHeader from '../components/home/TacticalHeader';
import MyClubCard from '../components/home/MyClubCard';
import MatchCard from '../components/home/MatchCard';
import EmptyMatchesCard from '../components/home/EmptyMatchesCard';
import SectionHeader from '../components/home/SectionHeader';
import Banner from '../components/Banner';
import AvisoMfaPersonal from '../components/AvisoMfaPersonal';
import MatchPreviewSheet from '../components/MatchPreviewSheet';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  listOpenMatches,
  applyFilters,
  listPartidosDeMisClubes,
  getMisInscripcionesYProximo,
} from '../services/matches';
import { getCurrentProfile, getCurrentUser } from '../services/auth';
import { getMyLocation } from '../services/profile';
import { isSupabaseConfigured } from '../services/supabase';
import { getMyClubIds } from '../services/clubs';
import { misReservas } from '../services/reservas';
import { separaReservas } from '../utils/misReservas';
import { loProximo } from '../utils/loProximo';
import ClubMatchCard from '../components/partidos/ClubMatchCard';
import { useClubsHome } from '../contexts/ClubsHomeContext';
import { useAuth } from '../contexts/AuthContext';
import { nombreParaSaludo } from '../utils/saludo';
import { miLadoEnPartido, seleccionInicio } from '../services/clubMatchRules';
import { useTrueScoreAjustes } from '../services/trueScore';
import { nombrePuntajeDe } from '../utils/trueScore';
import { etiquetaAdminDeClubes, vistaDePartidosCerca } from '../utils/clubsHomeSources';
import { crearSecuencia } from '../utils/paginacionPartidos';
import { proximosPrimeroEnTuZona, zonaDelPerfil } from '../utils/partidosDeTuZona';
import { REGIONES } from '../data/regiones-chile';

function greetingFor(d = new Date()) {
  const h = d.getHours();
  if (h < 6) return 'Buenas noches';
  if (h < 12) return 'Buenos días';
  if (h < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

const NOMBRES_DE_REGION = REGIONES.map((r) => r.nombre);

export default function HomeScreen({ navigation }) {
  const { user } = useAuth();
  // Los niveles y sus umbrales los manda el servidor; la portada los pinta.
  const ajustesTS = useTrueScoreAjustes();
  const ts = !!ajustesTS.fase1;
  const nombreTS = nombrePuntajeDe(ts);

  // `window.confirm` no abre nada en web: diálogo propio de la app.
  /**
   * EL CLUB DE INICIO ES EL CLUB ACTIVO, el mismo que marca el selector de la
   * pestaña Clubes. Antes salía de `getMyClub()`, que devuelve la membresía
   * MÁS ANTIGUA y nada más: quien tenía tres clubes elegía uno en Clubes y en
   * Inicio seguía viendo otro, sin manera de cambiarlo desde acá. El contexto
   * ya está montado en `MainTabs` y lo comparten la portada de Clubes y el
   * badge de la barra, así que leerlo no cuesta ninguna consulta nueva — y de
   * paso se va la de permisos delegados, que `can.responderDesafios` ya
   * resuelve.
   */
  const {
    clubs: misMembresias,
    activeClubId,
    club: clubActivo,
    role: rolEnClubActivo,
    can,
  } = useClubsHome();
  const [matches, setMatches] = useState([]);
  // «Lo próximo»: mi próximo partido y mi próxima reserva (lo que pase antes).
  const [proximoPartido, setProximoPartido] = useState(null);
  const [reservaProxima, setReservaProxima] = useState(null);
  const [profile, setProfile] = useState(null);
  const [myUserId, setMyUserId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  // Inicio ya no inscribe por su cuenta (lo hace el detalle): nada queda «procesando».
  const busyMatchId = null;
  const [previewMatchId, setPreviewMatchId] = useState(null);
  // El fallo de la última carga de partidos (I02), o null.
  const [errorPartidos, setErrorPartidos] = useState(null);
  // `null` es «no se pudo contar»: la tarjeta lo omite en vez de decir 0.
  // Los partidos de MIS clubes, pedidos club por club a la base. No salen de
  // la tanda general de `listOpenMatches()`: esa trae los N partidos abiertos
  // más próximos de toda la app, así que con la app llena los partidos ajenos
  // se comían la ventana y el de tu club desaparecía de Inicio sin decir por
  // qué; y como pide sólo `'abierto'`, el partido se esfumaba también al
  // llenarse la nómina, justo cuando el club terminaba de armarse.
  const [partidosDeClub, setPartidosDeClub] = useState([]);
  const [misClubIds, setMisClubIds] = useState([]);
  const [banner, setBanner] = useState(null);
  // Id del club para el que se está por crear un partido — abre la hoja
  // «Buscar rival» / «Desafío abierto»; `null` la mantiene cerrada.
  const [crearPartidoClubId, setCrearPartidoClubId] = useState(null);

  // Sin ubicación guardada la lista trae los próximos de todo el país:
  // titularla «cerca de ti» era falso.
  const [hayUbicacion, setHayUbicacion] = useState(true);
  // ¿Ya llegó la primera respuesta? Antes de eso no hay «sin partidos».
  const [cargado, setCargado] = useState(false);

  // Una carga por turno (I04): load corre al enfocar, al refrescar y tras
  // inscribirse, y una respuesta vieja que llega tarde no pisa a la nueva.
  const secuenciaCarga = useRef(crearSecuencia()).current;

  const load = useCallback(async () => {
    const turno = secuenciaCarga.abrir();
    const [prof, user, misClubes, userCoords] = await Promise.all([
      getCurrentProfile(),
      getCurrentUser(),
      getMyClubIds().catch(() => ({ data: [] })),
      getMyLocation().catch(() => null),
    ]);
    if (!secuenciaCarga.vigente(turno)) return;
    setHayUbicacion(!!userCoords);
    const userId = user?.id || null;
    const radiusKm = prof?.search_radius_km ?? 10;
    // Con ubicación, la consulta ya trae sólo lo que cae cerca: pedir 20 del
    // país y filtrar después dejaba fuera al partido cercano (I01).
    // Sin ubicación, primero los de la comuna y región guardadas.
    const { data: list, error: errorLista } = await (userCoords
      ? listOpenMatches({ limit: 20, cerca: { ...userCoords, km: radiusKm } })
      : proximosPrimeroEnTuZona({
          zona: zonaDelPerfil(prof, NOMBRES_DE_REGION),
          listar: listOpenMatches,
          limit: 20,
        }));
    if (!secuenciaCarga.vigente(turno)) return;
    const filtered = userCoords
      ? applyFilters(list || [], { maxKm: radiusKm }, userCoords)
      : list || [];

    let joinedIds = new Set();
    if (userId && isSupabaseConfigured) {
      // La próxima reserva no frena la portada.
      misReservas()
        .then(({ data }) => {
          if (secuenciaCarga.vigente(turno)) setReservaProxima(separaReservas(data || []).proximas[0] || null);
        })
        .catch(() => {});
      const { inscritos, proximo } = await getMisInscripcionesYProximo(userId);
      if (!secuenciaCarga.vigente(turno)) return;
      joinedIds = new Set(inscritos);
      setProximoPartido(proximo);
    }

    const clubIds = misClubes?.data || [];
    setMisClubIds(clubIds);
    // Con error no se pisa la lista: quedan los de la carga anterior y la
    // vista avisa (I02). Antes el fallo se leía como «sin partidos».
    if (errorLista) {
      setErrorPartidos(errorLista);
    } else {
      setErrorPartidos(null);
      setMatches(filtered.map((m) => ({ ...m, _joined: joinedIds.has(m.id) })));
    }
    setProfile(prof);
    setMyUserId(userId);
    setCargado(true);

    // Después del resto: necesita los ids de mis clubes, y nada de lo de
    // arriba necesita esperarla.
    const { data: deClub, error: errorClub } = await listPartidosDeMisClubes(clubIds).catch((e) => ({
      data: null,
      error: e,
    }));
    if (!secuenciaCarga.vigente(turno)) return;
    // Igual que arriba: un fallo conserva los partidos de club que había.
    if (errorClub) setErrorPartidos((prev) => prev || errorClub);
    else setPartidosDeClub(deClub || []);

    setRefreshing(false);
  }, [secuenciaCarga]);

  // Al volver a Inicio, no sólo al montarlo. El navegador de pestañas deja
  // esta pantalla montada, así que un partido de club publicado durante la
  // sesión no aparecía hasta recargar la app entera: se veía en Buscar y no
  // en Inicio, que es exactamente lo que se reportó.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = () => { setRefreshing(true); load(); };

  // «Unirme» desde Inicio (tarjeta u hoja de vista previa) lleva al detalle
  // del partido y se confirma ahí. Antes inscribía directo y se saltaba lo
  // que el detalle sí hace: las condiciones a aceptar (llegar, cuota, aviso),
  // el choque de horario con otro partido y el aviso de que cambiarse cancela
  // el propio (auditoría de flujos, 2026-12-20).
  const handleJoin = useCallback(
    (matchId) => navigation.navigate('MatchDetail', { matchId }),
    [navigation],
  );

  /*
   * ACÁ VIVÍAN `handleDelete` y `handleConfirmGPS`, Y NO LOS LLAMABA NADIE.
   * Quedaron colgados de un rediseño anterior: el lint los marcaba como
   * asignados y nunca usados, y el de GPS además prometía «+1 Trust Score»
   * pase lo que pase — la frase que la migración 132 vino a corregir.
   *
   * No se pierde ninguna función: eliminar un partido está en
   * `ManageMatchScreen` y confirmar por GPS en `MatchDetailScreen`,
   * `MatchSpotScreen` y el hilo del partido, los tres con las reglas de
   * `matchRules` aplicadas. Dejarlos acá era mantener una cuarta copia que
   * nadie ejecutaba y que ya se había desincronizado del resto.
   */

  // ── computed props para el diseño ──────────────────────────────────────────

  /*
   * El puntaje, o null si no hay perfil cargado.
   *
   * Acá decía `?? 100`: si el perfil no había llegado —o su carga falló— la
   * portada le daba al jugador un 100 perfecto, la barra llena y la etiqueta
   * «ÉLITE». Un hueco de datos se leía como la mejor reputación posible.
   * Ahora null baja hasta la tarjeta, que dibuja el hueco como hueco.
   */
  const trustScore = Number.isFinite(Number(profile?.trust_score))
    ? Number(profile.trust_score)
    : null;
  // «¡Hola, Diego!» con el nombre privado de la cuenta; sin él, el @usuario.
  const saludo = nombreParaSaludo(user, profile?.username);
  /*
   * «VERIFICADO» sólo cuando algo está verificado de verdad. Con TrueScore el
   * puntaje es una reputación, no una verificación: el sello colgaba de
   * `trustScore >= 70`, así que toda cuenta nueva nacía «VERIFICADA» por
   * empezar en 75. Con fase 1 el nivel del servidor ocupa ese lugar.
   */
  const verified = !ts && trustScore !== null && trustScore >= 70;

  // El club activo, en el shape que esperan los sub-componentes.
  const membresiaActiva = (misMembresias || []).find((m) => m?.club?.id === activeClubId);
  const club = clubActivo
    ? {
        id: clubActivo.id,
        nombre: clubActivo.nombre,
        foto_url: clubActivo.foto_url,
        role: rolEnClubActivo === 'admin' ? 'admin' : 'member',
        // `?? 1` sólo cubre el hueco imposible: `clubs` y `club` salen del
        // mismo `setState`. Sin él, «undefined miembros».
        totalMiembros: membresiaActiva?.totalMiembros ?? 1,
        modalidad: clubActivo.modalidad,
        // `can.responderDesafios` ya contempla el permiso `pubChallenge` /
        // `answerChallenge` delegado (migración 119), no sólo el rol.
        puedeCrearPartido: !!can?.responderDesafios,
        puedeDesafiar: !!can?.publicarDesafios,
      }
    : null;

  /**
   * «ADMIN · 2 CLUBES»: cuenta sólo los clubes que administro, no todas mis
   * membresías (I06). Ver `etiquetaAdminDeClubes`.
   */
  const clubRoleLabel = etiquetaAdminDeClubes(club?.role, misMembresias);

  // Lo que se hace, no a dónde se va: «Buscar partido» y «Explorar clubes»
  // repetían las pestañas de abajo.
  const quickActions = [
    { label: 'Reservar cancha', hint: 'Horas libres hoy y esta semana', onPress: () => navigation.navigate('Main', { screen: 'ReservasTab' }) },
    { label: 'Publicar partido', hint: 'Te falta gente para jugar', onPress: () => navigation.navigate('CreateMatch') },
    // Sin club no hay con quién desafiar: lo que sirve es unirse a uno.
    // Desafiar es cosa del admin o de quien tenga el permiso delegado: a un
    // integrante sin permiso el botón lo mandaba al catálogo entero de
    // clubes, sin forma de desafiar a ninguno (auditoría de flujos,
    // 2026-12-20). A él se le ofrece su club, donde ve lo que viene.
    !club
      ? { label: 'Únete a un club', hint: 'Juega con un equipo', onPress: () => navigation.navigate('ExploreClubs', {}) }
      : club.role === 'admin' || club.puedeDesafiar
        ? { label: 'Desafiar a un club', hint: `Con ${club.nombre}`, onPress: () => navigation.navigate('ExploreClubs', { modoRival: true, retadorClubId: club.id }) }
        : { label: 'Ver mi club', hint: 'Los desafíos los arma el admin', onPress: () => navigation.navigate('ClubDetail', { clubId: club.id }) },
    { label: 'Mis reservas', hint: 'Las que reservaste o te invitaron', onPress: () => navigation.navigate('MisReservas') },
  ];
  const proximo = loProximo({ partido: proximoPartido, reserva: reservaProxima });

  // Los destacados y la lista se deciden a la vez: los partidos que suben a
  // «Tu club juega» son los que hay que quitar de «Partidos cerca de ti», o
  // saldrían dos veces en la misma pantalla.
  const { destacados: partidosDeMiClub, resto: partidosCerca } = seleccionInicio(
    partidosDeClub,
    matches,
    misClubIds
  );
  // «Ver agenda» abre el calendario de UN club: el activo si juega alguno de
  // los destacados; si no, el mío del primer partido. Antes abría la pestaña
  // Clubes y no la agenda (auditoría de flujos, 2026-12-20).
  const clubDeLaAgenda = (() => {
    const lados = partidosDeMiClub
      .map((m) => {
        const lado = miLadoEnPartido(m, misClubIds);
        if (!lado) return null;
        const c = lado === 'local' ? m.club_local : m.club_visitante;
        return { id: lado === 'local' ? m.club_local_id : m.club_visitante_id, nombre: c?.nombre || null };
      })
      .filter((x) => x?.id);
    return lados.find((x) => x.id === club?.id) || lados[0] || null;
  })();

  // Lista, vacío o error: un fallo de red no se dibuja como «sin partidos» (I02).
  const vistaCerca = vistaDePartidosCerca({
    cuantos: partidosCerca.length,
    error: errorPartidos,
    destacados: partidosDeMiClub.length,
    cargado,
  });

  const renderMatch = useCallback(
    (m) => (
      <MatchCard
        key={m.id}
        match={m}
        onJoin={handleJoin}
        onPress={(id) => setPreviewMatchId(id)}
      />
    ),
    [handleJoin],
  );

  // ── render ─────────────────────────────────────────────────────────────────

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
        <ScrollView
          style={{ backgroundColor: C.bg }}
          contentContainerStyle={{ paddingBottom: 120 }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={C.green}
              colors={[C.green]}
            />
          }
        >
          <TacticalHeader
            userName={saludo}
            comuna={profile?.comuna}
            greeting={greetingFor()}
            trustScore={trustScore}
            trustLabel={nombreTS.toUpperCase()}
            verified={verified}
            clubRoleLabel={clubRoleLabel}
          />

          <AvisoMfaPersonal navigation={navigation} />

          {banner && (
            <View style={{ paddingHorizontal: 18, marginBottom: 4 }}>
              <Banner
                type={banner.type}
                title={banner.title}
                message={banner.message}
                onClose={() => setBanner(null)}
              />
            </View>
          )}

          <View className="gap-5 px-[18px] pt-[18px]">
            {/* Va primero a propósito: si mi club juega, es lo más importante
                que tengo en pantalla y quien abre la app tiene que enterarse
                sin desplazarse. Sin partido de club, la sección no se dibuja
                — no hay estado vacío que ocupe sitio por nada.

                EL PRIMERO VA EN TARJETA COMPLETA. La compacta de antes lo
                dejaba pesando menos que un partido cualquiera de la fila de
                abajo, que es al revés de lo que tiene que pasar. Los
                siguientes sí van compactos: son agenda, no la noticia. */}
            {/* Lo próximo: lo primero que se busca al abrir la app. */}
            {proximo ? (
              <View>
                <SectionHeader title="Lo próximo" />
                <Pressable
                  onPress={() => navigation.navigate(proximo.destino.screen, proximo.destino.params)}
                  accessibilityRole="button"
                  accessibilityLabel={`${proximo.tipo === 'reserva' ? 'Tu reserva' : 'Tu partido'}: ${proximo.titulo}, ${proximo.cuando}`}
                  className="rounded-2xl border border-verde/30 bg-verde/8 px-4 py-3.5 active:opacity-80"
                >
                  <Text className="text-[11px] font-bold uppercase tracking-[0.18em] text-verde">
                    {proximo.tipo === 'reserva' ? 'Tu reserva' : 'Tu partido'} · {proximo.cuando}
                  </Text>
                  <Text className="mt-1 text-[16px] font-bold text-white" numberOfLines={1}>{proximo.titulo}</Text>
                  {proximo.lugar ? (
                    <Text className="mt-0.5 text-[13px] text-white/60" numberOfLines={1}>{proximo.lugar}</Text>
                  ) : null}
                </Pressable>
              </View>
            ) : null}

            {partidosDeMiClub.length ? (
              <View>
                <SectionHeader
                  title="Tu club juega"
                  actionLabel={partidosDeMiClub.length > 1 ? 'Ver agenda' : undefined}
                  onAction={() =>
                    clubDeLaAgenda
                      ? navigation.navigate('ClubMatchCalendar', {
                        clubId: clubDeLaAgenda.id,
                        clubNombre: clubDeLaAgenda.nombre || (clubDeLaAgenda.id === club?.id ? club.nombre : undefined),
                      })
                      : navigation.navigate('Main', { screen: 'ClubsTab' })
                  }
                />
                <View className="gap-2.5">
                  {partidosDeMiClub.map((p, i) => (
                    <ClubMatchCard
                      key={p.id}
                      match={p}
                      misClubIds={misClubIds}
                      variant={i === 0 ? 'completa' : 'compacta'}
                      onPress={() => navigation.navigate('MatchDetail', { matchId: p.id })}
                    />
                  ))}
                </View>
              </View>
            ) : null}

            {club ? (
              <View>
                <SectionHeader
                  title="Mi club"
                  actionLabel="Ver club"
                  onAction={() => navigation.navigate('ClubDetail', { clubId: club.id })}
                />
                {/* Sin fila de chips ni selector: el club activo se cambia
                    sólo desde la pestaña Clubes (decisión del 2026-12-07). */}
                <MyClubCard
                  club={club}
                  onPressClub={() => navigation.navigate('ClubDetail', { clubId: club.id })}
                  onCreateMatch={(id) => setCrearPartidoClubId(id)}
                />
              </View>
            ) : null}

            <View>
              <SectionHeader
                title={hayUbicacion ? 'Partidos cerca de ti' : 'Próximos partidos'}
                actionLabel="Ver todos"
                onAction={() => navigation.navigate('Main', { screen: 'SearchTab' })}
              />
              {vistaCerca === 'error' || vistaCerca === 'lista-con-error' ? (
                <View className="mb-3 flex-row items-center gap-3 rounded-[16px] border border-rojo/30 bg-rojo/8 px-4 py-3">
                  <Text className="flex-1 text-[13px] leading-5 text-white/75">
                    {vistaCerca === 'error'
                      ? 'No pudimos cargar los partidos. Revisa tu conexión.'
                      : 'No pudimos actualizar los partidos; estos son los últimos que cargamos.'}
                  </Text>
                  <Pressable
                    onPress={() => { setRefreshing(true); load(); }}
                    accessibilityRole="button"
                    className="h-9 items-center justify-center rounded-[11px] bg-verde px-3 active:opacity-80"
                  >
                    <Text className="text-[12.5px] font-bold text-verde-ink">Reintentar</Text>
                  </Pressable>
                </View>
              ) : null}
              {vistaCerca === 'error' ? null : vistaCerca === 'cargando' ? (
                <View
                  className="items-center rounded-[20px] border border-white/8 bg-white/4 px-5 py-8"
                  accessibilityRole="progressbar"
                  accessibilityLabel="Buscando partidos"
                >
                  <ActivityIndicator color={C.green} />
                </View>
              ) : partidosCerca.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginHorizontal: -18 }}
                  contentContainerStyle={{ paddingHorizontal: 18, gap: 12, paddingBottom: 6 }}
                >
                  {partidosCerca.map(renderMatch)}
                </ScrollView>
              ) : (
                <EmptyMatchesCard
                  comuna={profile?.comuna}
                  conUbicacion={hayUbicacion}
                  radioKm={profile?.search_radius_km ?? 10}
                  onCambiarRadio={() => navigation.navigate('Settings')}
                  soloDestacados={vistaCerca === 'vacio-con-destacados'}
                  onCreate={() => navigation.navigate('CreateMatch', club ? { clubId: club.id } : {})}
                />
              )}
            </View>

            {quickActions.length ? (
              <View>
                <SectionHeader title="Acceso rápido" />
                <View className="flex-row flex-wrap gap-2">
                  {quickActions.map((a) => (
                    <Pressable
                      accessibilityRole="button"
                      key={a.label}
                      onPress={a.onPress}
                      className="min-w-[47%] flex-1 rounded-2xl border border-white/8 bg-white/4 px-3.5 py-3 active:opacity-70"
                    >
                      <Text className="text-[14.5px] font-bold text-white">{a.label}</Text>
                      <Text className="mt-0.5 text-[12.5px] text-white/40">{a.hint}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>

      <MatchPreviewSheet
        matchId={previewMatchId}
        myUserId={myUserId}
        busyMatchId={busyMatchId}
        onClose={() => setPreviewMatchId(null)}
        onJoin={handleJoin}
        onNavigateToDetail={(id) => navigation.navigate('MatchDetail', { matchId: id })}
      />

      {/* Hoja: crear partido de club — «Buscar rival» (1 a 1) o «Desafío
          abierto» (tablero, migración 112). Vivía en ClubDetailScreen; se
          movió acá porque «Ver club» dejó de ofrecer crear un desafío. */}
      <Modal
        visible={!!crearPartidoClubId}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setCrearPartidoClubId(null)}
      >
        <Pressable style={sheetStyles.backdrop} onPress={() => setCrearPartidoClubId(null)}>
          <Pressable style={sheetStyles.sheet} onPress={() => {}}>
            <View style={sheetStyles.handle} />
            <Text style={sheetStyles.title}>Crear partido de club</Text>
            <Text style={sheetStyles.subtitle}>Elige cómo quieres encontrar rival</Text>

            <Pressable
              onPress={() => {
                const id = crearPartidoClubId;
                setCrearPartidoClubId(null);
                navigation.navigate('ExploreClubs', { modoRival: true, retadorClubId: id });
              }}
              accessibilityRole="button"
              accessibilityLabel="Buscar rival"
              style={({ pressed }) => [sheetStyles.primary, pressed && { opacity: 0.85 }]}
            >
              <Text style={sheetStyles.primaryText}>Buscar rival</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const id = crearPartidoClubId;
                setCrearPartidoClubId(null);
                navigation.navigate('ClubChallenges', { clubId: id, abrirPublicar: true });
              }}
              accessibilityRole="button"
              accessibilityLabel="Desafío abierto"
              style={({ pressed }) => [sheetStyles.secondary, pressed && { opacity: 0.7 }]}
            >
              <Text style={sheetStyles.secondaryText}>Desafío abierto</Text>
              <Text style={sheetStyles.secondaryHint}>Publícalo en el tablero, sin elegir rival todavía</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const sheetStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: R.hero,
    borderTopRightRadius: R.hero,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 30,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 3,
    backgroundColor: alfa(C.tinta, 0.2),
    alignSelf: 'center',
    marginBottom: 14,
  },
  title: { color: C.textPrimary, fontSize: 18, fontFamily: F.extraBold, letterSpacing: -0.3 },
  subtitle: { color: C.textSecondary, fontSize: 12.5, marginTop: 4 },
  primary: {
    height: 52,
    marginTop: 14,
    borderRadius: R.iconBtn,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: C.greenInk, fontSize: 15, fontFamily: F.extraBold },
  secondary: {
    height: 'auto',
    paddingVertical: 12,
    marginTop: 8,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  secondaryHint: { color: C.textMuted, fontSize: 11, marginTop: 3, textAlign: 'center' },
});

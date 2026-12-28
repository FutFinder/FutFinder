import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  getMyClubs,
  listMyInvitations,
  listMyRequests,
  listMembers,
  listPendingRequests,
  listRivalCandidates,
} from '../services/clubs';
import { getClubEstadisticas } from '../services/clubMatches';
import { listChallengesForClub } from '../services/clubChallenges';
import { countRespuestasPendientes } from '../services/clubOpenChallenges';
import { getPropuestaVigente } from '../services/clubProposals';
import { getMisPermisosEnClub } from '../services/clubPermissions';
import { getCambiosDelPartido } from '../services/clubMatchChanges';
import { getNominaPartido } from '../services/clubRoster';
import { getSancionVigente } from '../services/clubSanctions';
import { listNotifications } from '../services/notifications';
import { listPartidosDeClub } from '../services/matches';
import { proximoPartidoDeClub, resumenNomina } from '../services/clubMatchRules';
import {
  avisoDelClub,
  cambioParaTareas,
  derivarMembresia,
  desafiosRecibidosParaTareas,
  elegirClubActivo,
  partidoAdmiteCambio,
  propuestasParaTareas,
  rivalesPorCercania,
} from '../utils/clubsHomeSources.js';
import { distanciaEntreClubesKm } from '../utils/clubMeta';
import { integrantesActivos } from '../utils/premiumClub';
import {
  normalizarTareas,
  contarConAccion,
  repartirTareas,
  cuposDelClub,
  permisosDeClub,
  plazoDePartido,
  etiquetaPlazo,
} from '../utils/clubsHomeTasks.js';

/**
 * Fuente única de verdad de la portada de Clubes.
 *
 * POR QUÉ ES UN CONTEXTO Y NO UN HOOK SUELTO. Dos consumidores necesitan lo
 * mismo: la portada («Pendiente para ti») y la barra inferior (el badge de la
 * pestaña Clubes). Con un hook por consumidor serían dos cargas completas de
 * once consultas cada una, y —peor— dos `badgeCount` calculados en momentos
 * distintos que tarde o temprano dirían números distintos en la misma
 * pantalla. `useUnreadNotifications` ya se topó con esto cuando la campana
 * pasó al header de cada pestaña, y lo resolvió compartiendo un canal; acá se
 * comparte el estado entero.
 *
 * El proveedor se monta en `MainTabs`, que es el punto más bajo que cubre a
 * los dos consumidores y ya está detrás del guard de sesión: montarlo más
 * arriba dispararía las consultas sin usuario.
 *
 * LO QUE DECIDE ALGO NO ESTÁ ACÁ. Las reglas viven en `utils/clubsHomeSources.js`
 * (a qué club pertenece un aviso, qué club queda activo, si hay membresía) y
 * en `utils/clubsHomeTasks.js` (las tareas, el badge, los cupos, los
 * permisos), que sí se prueban. Este archivo ata servicios y ordena rondas.
 *
 * DECISIONES QUE HUBO QUE VERIFICAR CONTRA EL CÓDIGO Y LAS MIGRACIONES:
 *
 * 1. DE DÓNDE SALE «PRÓXIMO PARTIDO». De `listPartidosDeClub()`, que filtra
 *    por club en la base. `listOpenMatches()` no sirve: trae los N partidos
 *    abiertos más próximos de toda la app y deja fuera los que ya se
 *    llenaron, así que el partido de tu club desaparecía de la portada por
 *    dos motivos distintos y sin avisar. Ver el comentario de esa función.
 *
 * 2. CÓMO SE FILTRA «ACTIVIDAD» POR EL CLUB ACTIVO. Los avisos son del
 *    usuario, no del club: `notifications` no tiene `club_id`. Se filtran por
 *    las marcas que el servidor sí adjunta en `data`. Ver `avisoDelClub`.
 *
 * 3. ORDEN DE LAS CONSULTAS. Primera ronda, todo lo que no depende de nada.
 *    Segunda ronda, lo que necesita los resultados de la primera: la
 *    propuesta vigente de cada desafío esperando aprobación, y el cambio
 *    pendiente y la nómina del próximo partido.
 *
 * 4. QUÉ DESAFÍOS PIDEN PROPUESTA. Los que están en `'esperando_aprobacion'`,
 *    donde vive la propuesta que espera decisión, y los que están en
 *    `'negociacion'`, que es donde CAE el desafío cuando una propuesta se
 *    rechaza (43d:130) y por tanto el único sitio donde queda el rechazo que
 *    hay que contar. `getPropuestaVigente()` devuelve la última propuesta sea
 *    cual sea su estado; cuál de ellas entra en la lista lo decide
 *    `propuestasParaTareas()`, que además distingue quién rechazó a quién.
 *
 * 4bis. QUÉ LLEGA A LA LISTA DE TAREAS, Y NO SÓLO LO ACCIONABLE. Antes este
 *    archivo filtraba `estado === 'pendiente'` en los desafíos y pedía sólo
 *    el cambio de partido en `'pendiente'`. Con eso, el estado `'vencida'`
 *    que `clubsHomeTasks.js` sabe clasificar y `PendingTaskCard` sabe dibujar
 *    —opacidad .55, sin botón, chip «Expiró»— era INALCANZABLE desde el flujo
 *    real: la portada no explicaba nunca por qué algo dejó de estar. Ahora
 *    quién entra lo deciden `desafiosRecibidosParaTareas()` y
 *    `cambioParaTareas()`, que además acotan los desenlaces a siete días
 *    —`listChallengesForClub()` devuelve el historial completo y sin límite—
 *    y son puras, así que las reglas están probadas y acá sólo se llaman.
 *
 *    Por eso el cambio de partido se pide con `getCambiosDelPartido()` y no
 *    con `getCambioPendiente()`: la segunda filtra `estado = 'pendiente'` en
 *    la base y no puede devolver un cambio caducado ni aunque se quiera.
 *    Sigue viajando UNO como máximo; lo elige `cambioParaTareas()`.
 *
 * 5. UN SOLO RELOJ. `ahora` se toma una vez y se usa para elegir el próximo
 *    partido y para redactar su plazo. Con dos relojes y una ronda de red en
 *    medio, un partido a minutos de empezar podía quedar elegido como
 *    `nextMatch` y a la vez descartado como tarea por haber empezado.
 *
 * 6. ESTADÍSTICAS DEL CLUB. Viajan colgadas de `club.estadisticas`
 *    (`{ pj, v, e, d, gf, gc }`) en vez de inventar una clave que las tareas
 *    7-10 no pidieron.
 *
 * 7. LOS RIVALES VIAJAN CON SU DISTANCIA. `listRivalCandidates()` no la
 *    calcula y ordena por «verificados primero, luego los más nuevos», pero
 *    la portada LEE `rival.distanciaKm` para la meta de la tarjeta: exponer
 *    la lista cruda dejaba «Distancia N.A.» en todas y un carrusel que no
 *    ordenaba por cercanía, mientras `ClubDetailScreen` sí mostraba
 *    kilómetros. `rivalesPorCercania()` hace las dos cosas; el cálculo entra
 *    inyectado porque `clubMeta.js` arrastra `services/matches` y con él
 *    `./supabase`, que no carga bajo `node --test`.
 */

const CLUB_ACTIVO_KEY = 'futfinder:clubActivo';

/**
 * Estados del desafío en los que hay una propuesta oficial que mirar.
 *
 * `esperando_aprobacion` es donde vive la propuesta que espera decisión.
 * `negociacion` es donde CAE el desafío cuando una propuesta se rechaza
 * (43d:130), así que es el único sitio donde se puede encontrar el rechazo
 * que hay que contar. Sin él, la tarea de propuesta no podía salir vencida
 * jamás. Qué se hace con lo que llega lo decide `propuestasParaTareas()`.
 */
const ESTADOS_CON_PROPUESTA = ['esperando_aprobacion', 'negociacion'];

/**
 * `pendingRequests` son las solicitudes que OTROS enviaron a mi club y yo
 * administro; `sentRequests` son las que YO envié y espero respuesta. Se
 * parecen en el nombre y no tienen nada que ver: la portada usa la primera
 * para la lista de tareas y la segunda para el estado «solicitud en revisión».
 */

/** Cuántos avisos entran en «Actividad reciente». */
const TOPE_ACTIVIDAD = 3;

const ESTADO_INICIAL = {
  loading: true,
  refreshing: false,
  cargado: false,
  error: false,
  membership: 'none',
  clubs: [],
  activeClubId: null,
  club: null,
  role: null,
  can: permisosDeClub(null),
  // Los nueve permisos delegables de la migración 119, tal como los devuelve
  // `getMisPermisosEnClub()`. `can` es la mitad conservadora —sólo el rol—;
  // esto es lo que de verdad tiene concedido quien mira, y de ello sale la
  // nota de los accesos rápidos.
  misPermisos: null,
  limits: cuposDelClub({}),
  tasks: [],
  // `true` desde que se toca otro club hasta que llegan SUS datos. No es lo
  // mismo que `refreshing`: acá lo que hay en pantalla ya no corresponde al
  // club que el selector marca, y enseñarlo sería mentir.
  cambiandoClub: false,
  reparto: repartirTareas([]),
  badgeCount: 0,
  nextMatch: null,
  nextMatchCupos: null,
  nextMatchPlazo: null,
  activity: [],
  suggestedRivals: [],
  // Respuestas que esperan decisión en las publicaciones del club. Es el
  // badge del acceso rápido «Desafíos», y lo único pendiente que de verdad
  // vive en la pantalla que ese tile abre.
  openChallengeReplies: 0,
  invitations: [],
  pendingRequests: [],
  sentRequests: [],
};

/** Lee el club activo guardado. Un fallo de almacenamiento no tumba la portada. */
async function leerClubActivoGuardado() {
  try {
    return await AsyncStorage.getItem(CLUB_ACTIVO_KEY);
  } catch (e) {
    console.error('[FutFinder] ClubsHome leerClubActivoGuardado:', e);
    return null;
  }
}

export async function guardarClubActivo(id) {
  try {
    await AsyncStorage.setItem(CLUB_ACTIVO_KEY, id);
  } catch (e) {
    console.error('[FutFinder] ClubsHome guardarClubActivo:', e);
  }
}

/** Envuelve una fuente secundaria: si falla, esa sección se ve vacía y ya. */
function segura(promesa, porDefecto, etiqueta) {
  return promesa.catch((e) => {
    console.error(`[FutFinder] ClubsHome ${etiqueta}:`, e);
    return porDefecto;
  });
}

const ClubsHomeContext = createContext(null);

export function ClubsHomeProvider({ children }) {
  const [state, setState] = useState(ESTADO_INICIAL);
  const [reloadToken, setReloadToken] = useState(0);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  /**
   * Cambiar de club activo.
   *
   * EL CHIP SE ENCIENDE YA. Recargar la portada son tres rondas y catorce
   * consultas, y hasta ahora `activeClubId` sólo cambiaba al final de todas:
   * tocar otro club no producía NADA visible durante uno o dos segundos, así
   * que el selector parecía muerto y se tocaba de nuevo. Ahora el estado
   * apunta al club nuevo en el mismo gesto.
   *
   * `cambiandoClub` es la otra mitad: con el nombre ya cambiado, seguir
   * enseñando las tareas, el próximo partido y la actividad del club anterior
   * sería mentir. La pantalla lo usa para esconder ese contenido —no los
   * chips— mientras llegan los datos del club nuevo.
   */
  const setActiveClub = useCallback(async (id) => {
    if (!id) return;
    setState((s) => {
      if (s.activeClubId === id) return s;
      const nueva = (s.clubs || []).find((m) => m?.club?.id === id);
      const rol = nueva?.miRol || 'jugador';
      return {
        ...s,
        activeClubId: id,
        cambiandoClub: true,
        // La IDENTIDAD del club nuevo ya la tenemos: nombre, escudo, comuna,
        // rol y tema vienen todos de `getMyClubs()`, que es lo que llena
        // `clubs`. Por eso el nombre, el tema y el carrusel cambian en el
        // mismo gesto, sin esperar a nada.
        club: nueva?.club ? { ...nueva.club, estadisticas: null } : s.club,
        role: rol,
        can: permisosDeClub(rol),
        misPermisos: null,
        limits: ESTADO_INICIAL.limits,
        // Y LO DERIVADO SE VACÍA. Son del club anterior; dejarlos bajo el
        // nombre del nuevo es lo único peor que hacer esperar.
        tasks: [],
        reparto: repartirTareas([]),
        badgeCount: 0,
        nextMatch: null,
        nextMatchCupos: null,
        nextMatchPlazo: null,
        activity: [],
        suggestedRivals: [],
        openChallengeReplies: 0,
        pendingRequests: [],
      };
    });
    await guardarClubActivo(id);
    setReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let vivo = true;
    // PRIMERA CARGA NO ES LO MISMO QUE REFRESCO. La portada se recarga en
    // cada foco de la pestaña; si eso encendiera `loading`, el contenido
    // entero se reemplazaría por el esqueleto cada vez que el usuario vuelve
    // del detalle de un club. `refreshing` deja el contenido en pantalla
    // mientras los datos se renuevan por debajo.
    setState((s) => ({
      ...s,
      loading: !s.cargado,
      refreshing: s.cargado,
      error: false,
    }));

    (async () => {
      try {
        // ── Membresía ────────────────────────────────────────────
        const { data: misClubes, error: errClubes } = await getMyClubs();
        if (!vivo) return;
        if (errClubes) {
          console.error('[FutFinder] ClubsHome getMyClubs:', errClubes);
          // Se conserva lo que ya había: un corte de red al volver a la
          // pestaña no puede borrar una portada que estaba completa.
          setState((s) => ({
            ...s,
            loading: false,
            refreshing: false,
            cambiandoClub: false,
            error: true,
          }));
          return;
        }

        // Las dos vías por las que alguien puede estar esperando respuesta.
        // Se piden siempre: son baratas y `listMyRequests` es lo que permite
        // reconocer a quien postuló a su primer club.
        const [invitations, solicitudesEnviadas, guardado] = await Promise.all([
          segura(listMyInvitations().then((r) => r.data || []), [], 'listMyInvitations'),
          segura(listMyRequests().then((r) => r.data || []), [], 'listMyRequests'),
          leerClubActivoGuardado(),
        ]);
        if (!vivo) return;

        const membership = derivarMembresia({
          clubes: misClubes,
          invitaciones: invitations,
          solicitudes: solicitudesEnviadas,
        });

        const activeId = elegirClubActivo(misClubes, guardado);
        if (activeId && activeId !== guardado) await guardarClubActivo(activeId);
        if (!vivo) return;

        if (!activeId) {
          // SIN CLUB TAMPOCO SE MIENTE. Antes esta rama devolvía el estado
          // inicial entero, con `tasks: []` y `badgeCount: 0`: quien tenía
          // una invitación encima veía un 0 en la barra. Las invitaciones no
          // dependen de ningún club, así que se derivan igual. Quien las
          // DIBUJA en este estado es `SinClub` / `SolicitudEnRevision`, que
          // ya montan `<Invitaciones>`; acá sólo se cuentan.
          const tareasSinClub = normalizarTareas(
            { invitaciones: invitations },
            { rol: null, ahora: new Date() }
          );
          setState({
            ...ESTADO_INICIAL,
            loading: false,
            cargado: true,
            membership,
            clubs: misClubes,
            tasks: tareasSinClub,
            reparto: repartirTareas(tareasSinClub),
            badgeCount: contarConAccion(tareasSinClub),
            invitations,
            sentRequests: solicitudesEnviadas,
          });
          return;
        }

        const membresiaActiva = misClubes.find((m) => m.club?.id === activeId);
        const role = membresiaActiva?.miRol || 'jugador';
        let can = permisosDeClub(role);

        // ── Primera ronda: nada depende de nada acá ──────────────
        const [
          desafiosRes,
          solicitudesData,
          sancionData,
          estadisticasData,
          miembrosData,
          rivalesData,
          notifsData,
          partidosData,
          permisosDelegados,
          respuestasAbiertas,
        ] = await Promise.all([
          segura(
            listChallengesForClub(activeId),
            { data: { recibidos: [], enviados: [] } },
            'listChallengesForClub'
          ),
          can.gestionarMiembros
            ? segura(listPendingRequests(activeId).then((r) => r.data || []), [], 'listPendingRequests')
            : Promise.resolve([]),
          segura(getSancionVigente([activeId]).then((r) => r.data || null), null, 'getSancionVigente'),
          segura(getClubEstadisticas(activeId).then((r) => r.data || null), null, 'getClubEstadisticas'),
          segura(listMembers(activeId).then((r) => r.data || []), [], 'listMembers'),
          segura(
            listRivalCandidates({ retadorClubId: activeId }).then((r) => r.data || []),
            [],
            'listRivalCandidates'
          ),
          // Sólo los avisos del club activo, filtrados en el servidor y en el
          // número que se muestra: pedir 50 de toda la cuenta y filtrar
          // después dejaba la actividad vacía con avisos ajenos encima (C06).
          segura(
            listNotifications({ limit: TOPE_ACTIVIDAD, clubId: activeId }).then((r) => r.data || []),
            [],
            'listNotifications'
          ),
          segura(listPartidosDeClub(activeId).then((r) => r.data || []), [], 'listPartidosDeClub'),
          // Quien no es admin puede tener `pubChallenge`/`answerChallenge`
          // delegado (migración 119, Permisos de club) — `can.responderDesafios`
          // de más arriba sólo mira el rol, y sin esto la portada le escondía
          // «Desafiar» a alguien que SÍ puede, aunque ClubDetailScreen y
          // ClubChallengesScreen ya lo dejaran hacerlo por su cuenta.
          role === 'admin'
            ? Promise.resolve(null)
            : segura(getMisPermisosEnClub(activeId).then((r) => r.data?.permisos || null), null, 'getMisPermisosEnClub'),
          // El badge del acceso rápido «Desafíos» contaba los desafíos
          // DIRECTOS recibidos, que ya tienen su propia tarjeta en «Pendiente
          // para ti» y desde la migración 112 no viven en la pantalla que ese
          // tile abre. Lo que sí espera decisión ahí son las respuestas a las
          // publicaciones del club.
          segura(countRespuestasPendientes(activeId).then((r) => r.data || 0), 0, 'countRespuestasPendientes'),
        ]);
        if (!vivo) return;

        if (permisosDelegados?.pubChallenge || permisosDelegados?.answerChallenge) {
          can = { ...can, responderDesafios: true };
        }
        // Desafiar pide `pubChallenge`: con `answerChallenge` sólo se responde.
        if (role === 'admin' || permisosDelegados?.pubChallenge) {
          can = { ...can, publicarDesafios: true };
        }

        // Un solo reloj: elige el partido, redacta su plazo y mide la ventana
        // de los desenlaces. Con dos, un desafío cerrado justo en el borde
        // podría entrar en la lista y quedar fuera del conteo.
        const ahora = new Date();

        const recibidos = desafiosRes.data?.recibidos || [];
        const enviados = desafiosRes.data?.enviados || [];
        const desafiosParaTareas = desafiosRecibidosParaTareas(recibidos, { ahora });
        const desafiosConPropuesta = [...recibidos, ...enviados].filter((d) =>
          ESTADOS_CON_PROPUESTA.includes(d.estado)
        );

        const proximoPartido = proximoPartidoDeClub(partidosData, [activeId], { ahora });
        const admiteCambio = partidoAdmiteCambio(proximoPartido);
        const cuposPorClub = proximoPartido?.cupos_por_club;
        const conNomina = Number.isFinite(cuposPorClub) && cuposPorClub > 0;

        // ── Segunda ronda: depende de la primera ─────────────────
        const [propuestasRes, cambiosData, nominaData] = await Promise.all([
          Promise.all(
            desafiosConPropuesta.map((d) =>
              segura(getPropuestaVigente(d.id).then((r) => r.data), null, 'getPropuestaVigente')
            )
          ),
          admiteCambio
            ? segura(
                getCambiosDelPartido(proximoPartido.id).then((r) => r.data || []),
                [],
                'getCambiosDelPartido'
              )
            : Promise.resolve([]),
          conNomina
            ? segura(getNominaPartido(proximoPartido.id).then((r) => r.data || []), [], 'getNominaPartido')
            : Promise.resolve([]),
        ]);
        if (!vivo) return;

        const nomina = conNomina
          ? (() => {
              const resumen = resumenNomina(nominaData, activeId, cuposPorClub);
              return { matchId: proximoPartido.id, confirmados: resumen.inscritos, cupos: resumen.cupos };
            })()
          : null;

        const cambio = cambioParaTareas(cambiosData, { ahora });

        const tasks = normalizarTareas(
          {
            // No dependen del club activo: son del usuario. Quien ya tiene
            // club sólo las ve acá, porque la portada no monta el bloque
            // `<Invitaciones>` que sí tienen los estados sin club.
            invitaciones: invitations,
            desafiosRecibidos: desafiosParaTareas,
            propuestas: propuestasParaTareas(propuestasRes, { clubId: activeId, ahora }),
            cambiosDePartido: cambio ? [cambio] : [],
            nomina,
            solicitudes: solicitudesData,
            sancion: sancionData,
            proximoPartido,
          },
          // `clubId` es sólo el respaldo de las tareas que son del club y no
          // de un asunto propio (solicitud de ingreso, sanción): el resto ya
          // viaja con su challengeId, proposalId o matchId.
          //
          // `puedeNegociar` decide si el desafío y el cambio pueden abrir el
          // hilo. Es el permiso `chatClubs`, no el rol: es lo que exige
          // `chat_puede_ver_desafio` (119:844), y sin él el hilo responde
          // «este chat es solo para quienes negocian el desafío».
          {
            rol: role,
            clubId: activeId,
            puedeNegociar: role === 'admin' || !!permisosDelegados?.chatClubs,
            puedeResponder: role === 'admin' || !!permisosDelegados?.answerChallenge,
            ahora,
          }
        );

        setState({
          loading: false,
          refreshing: false,
          cambiandoClub: false,
          cargado: true,
          error: false,
          membership,
          clubs: misClubes,
          activeClubId: activeId,
          club: membresiaActiva?.club
            ? { ...membresiaActiva.club, estadisticas: estadisticasData }
            : null,
          role,
          can,
          misPermisos: permisosDelegados,
          limits: cuposDelClub({
            plan: membresiaActiva?.club?.plan,
            // Los pausados no ocupan cupo (213).
            miembrosActivos: integrantesActivos(miembrosData).length,
            admins: miembrosData.filter((m) => m.rol === 'admin').length,
          }),
          tasks,
          reparto: repartirTareas(tasks),
          badgeCount: contarConAccion(tasks),
          nextMatch: proximoPartido,
          // Los dos se calculan acá, con el MISMO `ahora` que las tareas, y
          // viajan resueltos. La pantalla no tiene que deducirlos del texto
          // que ya se redactó para otra cosa.
          nextMatchCupos: nomina,
          nextMatchPlazo: proximoPartido
            ? etiquetaPlazo(plazoDePartido(proximoPartido.hora, ahora))
            : null,
          activity: notifsData.filter((n) => avisoDelClub(n, activeId)).slice(0, TOPE_ACTIVIDAD),
          suggestedRivals: rivalesPorCercania(rivalesData, {
            club: membresiaActiva?.club,
            distancia: distanciaEntreClubesKm,
          }),
          openChallengeReplies: respuestasAbiertas,
          invitations,
          pendingRequests: solicitudesData,
          sentRequests: solicitudesEnviadas,
        });
      } catch (e) {
        if (!vivo) return;
        console.error('[FutFinder] ClubsHome:', e);
        setState((s) => ({
          ...s,
          loading: false,
          refreshing: false,
          cambiandoClub: false,
          error: true,
        }));
      }
    })();

    return () => {
      vivo = false;
    };
  }, [reloadToken]);

  return (
    <ClubsHomeContext.Provider value={{ ...state, reload, retry: reload, setActiveClub }}>
      {children}
    </ClubsHomeContext.Provider>
  );
}

/**
 * El estado de la portada de Clubes.
 *
 * Fuera del proveedor devuelve el estado inicial en vez de reventar: la barra
 * inferior se dibuja en sitios donde el proveedor podría no estar montado, y
 * un badge en cero es mejor que una pantalla en blanco.
 */
const SIN_PROVEEDOR = Object.freeze({
  ...ESTADO_INICIAL,
  loading: false,
  reload: () => {},
  retry: () => {},
  setActiveClub: async () => {},
});

export function useClubsHome() {
  return useContext(ClubsHomeContext) || SIN_PROVEEDOR;
}

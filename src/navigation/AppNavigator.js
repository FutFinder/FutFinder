import React from 'react';
import {
  NavigationContainer,
  createNavigationContainerRef,
  DarkTheme as NavDarkTheme,
  getStateFromPath,
} from '@react-navigation/native';
import { DIRECCIONES, conPantallaDeAbajo } from './direcciones';
import { tituloDeLaPestana } from './titulos';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

// Ref global para poder navegar desde fuera de las pantallas
// (la usamos en App.js para reaccionar al tap de una notif push).
export const navigationRef = createNavigationContainerRef();

// Se resuelve cuando el NavigationContainer terminó de montar (onReady).
// App.js lo espera antes de tocar navigationRef.addListener/.navigate — antes
// de eso, el ref existe pero no está "attached" y esas llamadas no son seguras.
let resolveNavigationReady;
export const navigationReadyPromise = new Promise((resolve) => {
  resolveNavigationReady = resolve;
});

import SplashScreen from '../screens/SplashScreen';
import WelcomeScreen from '../screens/WelcomeScreen';
import TutorialScreen from '../screens/TutorialScreen';
import RegisterScreen from '../screens/RegisterScreen';
import LoginScreen from '../screens/LoginScreen';
import RecuperarContrasenaScreen from '../screens/RecuperarContrasenaScreen';
import VerificationScreen from '../screens/VerificationScreen';
import LocationPermissionScreen from '../screens/LocationPermissionScreen';
import LegalScreen from '../screens/LegalScreen';
import PublishMatchScreen from '../screens/PublishMatchScreen';
import EditMatchScreen from '../screens/EditMatchScreen';
import ManageMatchScreen from '../screens/ManageMatchScreen';
import MatchRequestStatusScreen from '../screens/MatchRequestStatusScreen';
import MatchSpotScreen from '../screens/MatchSpotScreen';
import EditProfileScreen from '../screens/EditProfileScreen';
import ChatThreadScreen from '../screens/ChatThreadScreen';
import ChatDetailsScreen from '../screens/ChatDetailsScreen';
import FriendsScreen from '../screens/FriendsScreen';
import ProfileScreen from '../screens/ProfileScreen';
import MatchDetailScreen from '../screens/MatchDetailScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import RateMatchScreen from '../screens/RateMatchScreen';
import CreateClubScreen from '../screens/CreateClubScreen';
import ClubDetailScreen from '../screens/ClubDetailScreen';
import ClubMembersScreen from '../screens/ClubMembersScreen';
import ClubLineupScreen from '../screens/ClubLineupScreen';
import ClubHistoryScreen from '../screens/ClubHistoryScreen';
import ClubEstadisticasScreen from '../screens/ClubEstadisticasScreen';
import ClubNominaFinalScreen from '../screens/ClubNominaFinalScreen';
import ClubPartidoExternoScreen from '../screens/ClubPartidoExternoScreen';
import ClubCobrosScreen from '../screens/ClubCobrosScreen';
import ClubTrofeosScreen from '../screens/ClubTrofeosScreen';
import ClubPremiumScreen from '../screens/ClubPremiumScreen';
import ClubMatchCalendarScreen from '../screens/ClubMatchCalendarScreen';
import ClubGalleryScreen from '../screens/ClubGalleryScreen';
import ClubChallengeScreen from '../screens/ClubChallengeScreen';
import ClubChallengesScreen from '../screens/ClubChallengesScreen';
import ClubProposalScreen from '../screens/ClubProposalScreen';
import ClubMatchRosterScreen from '../screens/ClubMatchRosterScreen';
import ClubMatchChangeScreen from '../screens/ClubMatchChangeScreen';
import ClubResultScreen from '../screens/ClubResultScreen';
import ExploreClubsScreen from '../screens/ExploreClubsScreen';
import EditClubScreen from '../screens/EditClubScreen';
import PermisosClubScreen from '../screens/PermisosClubScreen';
import ModeracionScreen from '../screens/ModeracionScreen';
import PagosRecintosScreen from '../screens/PagosRecintosScreen';
import PagoRecintoScreen from '../screens/PagoRecintoScreen';
import ResumenMensualScreen from '../screens/ResumenMensualScreen';
import IngresosRecintoScreen from '../screens/IngresosRecintoScreen';
import LiquidacionRecintoScreen from '../screens/LiquidacionRecintoScreen';
import DatosPagoRecintoScreen from '../screens/DatosPagoRecintoScreen';
import ClubInviteScreen from '../screens/ClubInviteScreen';
import UnirseClubScreen from '../screens/UnirseClubScreen';
import PartidoPublicoView from '../screens/PartidoPublicoView';
import SettingsScreen from '../screens/SettingsScreen';
import TrustScoreHistoryScreen from '../screens/TrustScoreHistoryScreen';
import VerificarTelefonoScreen from '../screens/VerificarTelefonoScreen';
import BlockedUsersScreen from '../screens/BlockedUsersScreen';
import MfaSetupScreen from '../screens/MfaSetupScreen';
import ReservasUiGalleryScreen from '../screens/ReservasUiGalleryScreen';
import { DIRECCIONES_PROPIAS } from '../utils/direccionPublica';
import ComplejoDetailScreen from '../screens/ComplejoDetailScreen';
import ElegirCanchaScreen from '../screens/ElegirCanchaScreen';
import FechaHoraScreen from '../screens/FechaHoraScreen';
import ReservasScreen from '../screens/ReservasScreen';
import ResumenReservaScreen from '../screens/ResumenReservaScreen';
import MisReservasScreen from '../screens/MisReservasScreen';
import PagoReservaScreen from '../screens/PagoReservaScreen';
import ArmarReservaScreen from '../screens/ArmarReservaScreen';
import SaldoScreen from '../screens/SaldoScreen';
import CargarSaldoScreen from '../screens/CargarSaldoScreen';
import InvitarJugadoresScreen from '../screens/InvitarJugadoresScreen';
import ReportarProblemaScreen from '../screens/ReportarProblemaScreen';
import MisRecintosScreen from '../screens/MisRecintosScreen';
import CrearRecintoScreen from '../screens/CrearRecintoScreen';
import PanelRecintoScreen from '../screens/PanelRecintoScreen';
import AgendaRecintoScreen from '../screens/AgendaRecintoScreen';
import ReservaRecintoScreen from '../screens/ReservaRecintoScreen';
import CalendarioCanchaScreen from '../screens/CalendarioCanchaScreen';
import OcuparHorarioScreen from '../screens/OcuparHorarioScreen';
import CanchasScreen from '../screens/CanchasScreen';
import CanchaScreen from '../screens/CanchaScreen';
import HorariosScreen from '../screens/HorariosScreen';
import TarifasScreen from '../screens/TarifasScreen';
import CobrosScreen from '../screens/CobrosScreen';
import FichaRecintoScreen from '../screens/FichaRecintoScreen';
import SolicitudRecintoScreen from '../screens/SolicitudRecintoScreen';
import AdministradoresScreen from '../screens/AdministradoresScreen';
import SinConexionScreen from '../screens/SinConexionScreen';
import MainTabs from './MainTabs';
import withAuthGuard from './withAuthGuard';
import withTerminosVigentes from './withTerminosVigentes';
import withErrorBoundary from './withErrorBoundary';
import { useAuth } from '../contexts/AuthContext';

import { paleta as C } from '../theme/colors';

const Stack = createNativeStackNavigator();

// Rutas de onboarding: son las únicas que se pueden ver sin sesión. Todo lo
// demás en este stack pasa por `withAuthGuard`, que ya les pone su propio
// error boundary. Éstas no pasan por el guard, así que se les envuelve a
// mano: un fallo en Login o en Splash dejaría la app en blanco antes
// siquiera de poder iniciar sesión.
const SafeSplashScreen = withErrorBoundary(SplashScreen, 'Splash');
const SafeWelcomeScreen = withErrorBoundary(WelcomeScreen, 'Welcome');
const SafeTutorialScreen = withErrorBoundary(TutorialScreen, 'Tutorial');
const SafeRegisterScreen = withErrorBoundary(RegisterScreen, 'Register');
const SafeLoginScreen = withErrorBoundary(LoginScreen, 'Login');
const SafeVerificationScreen = withErrorBoundary(VerificationScreen, 'Verification');
// «Olvidé mi contraseña»: por definición se usa sin poder iniciar sesión.
const SafeRecuperarContrasenaScreen = withErrorBoundary(RecuperarContrasenaScreen, 'RecuperarContrasena');
const SafeLocationPermissionScreen = withErrorBoundary(LocationPermissionScreen, 'LocationPermission');
// Términos y políticas se leen antes de tener cuenta (Bienvenida, Registro),
// así que tampoco pasan por la guarda. Son texto fijo: no leen datos de nadie.
const SafeTerminosScreen = withErrorBoundary(LegalScreen, 'Terminos');
const SafePrivacidadScreen = withErrorBoundary(LegalScreen, 'Privacidad');
const SafeCookiesScreen = withErrorBoundary(LegalScreen, 'Cookies');
const SafeEliminarCuentaScreen = withErrorBoundary(LegalScreen, 'EliminarCuenta');
// Invitación a un club por enlace (233): se ve con o sin sesión.
const SafeUnirseClubScreen = withErrorBoundary(UnirseClubScreen, 'UnirseClub');
// Galería interna de QA (Fase 1 del handoff de Reservas): no muestra datos
// de usuario, así que no pasa por withAuthGuard — es la misma razón por la
// que Welcome/Login tampoco lo hacen.
const SafeReservasUiGalleryScreen = withErrorBoundary(ReservasUiGalleryScreen, 'ReservasUiGallery');

// Quien no aceptó la versión vigente de los términos la acepta antes de
// entrar (`withTerminosVigentes`).
const MainTabsConTerminosVigentes = withTerminosVigentes(MainTabs);
const GuardedMainTabs = withAuthGuard(MainTabsConTerminosVigentes, 'Main');
const GuardedPublishMatchScreen = withAuthGuard(PublishMatchScreen, 'CreateMatch');
const GuardedEditMatchScreen = withAuthGuard(EditMatchScreen, 'EditMatch');
const GuardedManageMatchScreen = withAuthGuard(ManageMatchScreen, 'ManageMatch');
const GuardedMatchRequestStatusScreen = withAuthGuard(MatchRequestStatusScreen, 'MatchRequestStatus');
const GuardedMatchSpotScreen = withAuthGuard(MatchSpotScreen, 'MatchSpot');
const GuardedEditProfileScreen = withAuthGuard(EditProfileScreen, 'EditProfile');
// Un push de otra conversación reutiliza la ruta: sin `key`, los mensajes, el
// borrador y la foto del hilo anterior pasaban al nuevo.
function ChatThreadPorHilo(props) {
  return <ChatThreadScreen key={props.route?.params?.threadKey} {...props} />;
}
const GuardedChatThreadScreen = withAuthGuard(ChatThreadPorHilo, 'ChatThread');
const GuardedChatDetailsScreen = withAuthGuard(ChatDetailsScreen, 'ChatDetails');
const GuardedFriendsScreen = withAuthGuard(FriendsScreen, 'Friends');
const GuardedProfileScreen = withAuthGuard(ProfileScreen, 'UserProfile');
// Sin sesión muestra lo público del partido (migración 234) en vez de mandar a Login.
const GuardedMatchDetailScreen = withAuthGuard(MatchDetailScreen, 'MatchDetail', { VistaSinSesion: PartidoPublicoView });
const GuardedNotificationsScreen = withAuthGuard(NotificationsScreen, 'Notifications');
const GuardedRateMatchScreen = withAuthGuard(RateMatchScreen, 'RateMatch');
const GuardedCreateClubScreen = withAuthGuard(CreateClubScreen, 'CreateClub');
const GuardedClubDetailScreen = withAuthGuard(ClubDetailScreen, 'ClubDetail');
const GuardedClubMembersScreen = withAuthGuard(ClubMembersScreen, 'ClubMembers');
const GuardedClubLineupScreen = withAuthGuard(ClubLineupScreen, 'ClubLineup');
const GuardedClubHistoryScreen = withAuthGuard(ClubHistoryScreen, 'ClubHistory');
const GuardedClubEstadisticasScreen = withAuthGuard(ClubEstadisticasScreen, 'ClubEstadisticas');
const GuardedClubNominaFinalScreen = withAuthGuard(ClubNominaFinalScreen, 'ClubNominaFinal');
const GuardedClubPartidoExternoScreen = withAuthGuard(ClubPartidoExternoScreen, 'ClubPartidoExterno');
const GuardedClubCobrosScreen = withAuthGuard(ClubCobrosScreen, 'ClubCobros');
const GuardedClubTrofeosScreen = withAuthGuard(ClubTrofeosScreen, 'ClubTrofeos');
const GuardedClubPremiumScreen = withAuthGuard(ClubPremiumScreen, 'ClubPremium');
const GuardedClubMatchCalendarScreen = withAuthGuard(ClubMatchCalendarScreen, 'ClubMatchCalendar');
const GuardedClubGalleryScreen = withAuthGuard(ClubGalleryScreen, 'ClubGallery');
const GuardedClubChallengeScreen = withAuthGuard(ClubChallengeScreen, 'ClubChallenge');
const GuardedClubChallengesScreen = withAuthGuard(ClubChallengesScreen, 'ClubChallenges');
const GuardedClubProposalScreen = withAuthGuard(ClubProposalScreen, 'ClubProposal');
const GuardedClubMatchRosterScreen = withAuthGuard(ClubMatchRosterScreen, 'ClubMatchRoster');
const GuardedClubMatchChangeScreen = withAuthGuard(ClubMatchChangeScreen, 'ClubMatchChange');
const GuardedClubResultScreen = withAuthGuard(ClubResultScreen, 'ClubResult');
const GuardedExploreClubsScreen = withAuthGuard(ExploreClubsScreen, 'ExploreClubs');
const GuardedEditClubScreen = withAuthGuard(EditClubScreen, 'EditClub');
const GuardedPermisosClubScreen = withAuthGuard(PermisosClubScreen, 'PermisosClub');
// La guarda de sesión es lo único que se aplica acá: quién MODERA lo
// decide `es_moderador()` en el servidor, y las tres RPC lo comprueban
// por su cuenta. Esconder la entrada del menú es cosmética.
const GuardedModeracionScreen = withAuthGuard(ModeracionScreen, 'Moderacion');
const GuardedPagosRecintosScreen = withAuthGuard(PagosRecintosScreen, 'PagosRecintos');
const GuardedPagoRecintoScreen = withAuthGuard(PagoRecintoScreen, 'PagoRecinto');
const GuardedPorLiquidarRecintoScreen = withAuthGuard(PagoRecintoScreen, 'PorLiquidarRecinto');
const GuardedResumenMensualScreen = withAuthGuard(ResumenMensualScreen, 'ResumenMensual');
const GuardedIngresosRecintoScreen = withAuthGuard(IngresosRecintoScreen, 'IngresosRecinto');
const GuardedLiquidacionRecintoScreen = withAuthGuard(LiquidacionRecintoScreen, 'LiquidacionRecinto');
const GuardedDatosPagoRecintoScreen = withAuthGuard(DatosPagoRecintoScreen, 'DatosPagoRecinto');
const GuardedClubInviteScreen = withAuthGuard(ClubInviteScreen, 'ClubInvite');
const GuardedSettingsScreen = withAuthGuard(SettingsScreen, 'Settings');
const GuardedTrustScoreHistoryScreen = withAuthGuard(TrustScoreHistoryScreen, 'TrustScoreHistory');
const GuardedVerificarTelefonoScreen = withAuthGuard(VerificarTelefonoScreen, 'VerificarTelefono');
const GuardedBlockedUsersScreen = withAuthGuard(BlockedUsersScreen, 'BlockedUsers');
const GuardedMfaSetupScreen = withAuthGuard(MfaSetupScreen, 'MfaSetup');
// La misma búsqueda de la pestaña Reservas, pero apilada encima de la
// propuesta o del chat de un desafío: elegir cancha ahí no los cierra (B9).
const GuardedBuscarRecintoScreen = withAuthGuard(ReservasScreen, 'BuscarRecinto');
const GuardedComplejoDetailScreen = withAuthGuard(ComplejoDetailScreen, 'ComplejoDetail');
const GuardedElegirCanchaScreen = withAuthGuard(ElegirCanchaScreen, 'ElegirCancha');
const GuardedFechaHoraScreen = withAuthGuard(FechaHoraScreen, 'FechaHora');
const GuardedResumenReservaScreen = withAuthGuard(ResumenReservaScreen, 'Resumen');
const GuardedPagoReservaScreen = withAuthGuard(PagoReservaScreen, 'PagoReserva');
const GuardedMisReservasScreen = withAuthGuard(MisReservasScreen, 'MisReservas');
const GuardedArmarReservaScreen = withAuthGuard(ArmarReservaScreen, 'ArmarReserva');
const GuardedSaldoScreen = withAuthGuard(SaldoScreen, 'Saldo');
const GuardedCargarSaldoScreen = withAuthGuard(CargarSaldoScreen, 'CargarSaldo');
const GuardedInvitarJugadoresScreen = withAuthGuard(InvitarJugadoresScreen, 'InvitarJugadores');
const GuardedReportarProblemaScreen = withAuthGuard(ReportarProblemaScreen, 'ReportarProblema');
// Administración del recinto: todas detrás del guard porque muestran datos de
// reservas de terceros (nombre y teléfono de contacto incluidos).
const GuardedMisRecintosScreen = withAuthGuard(MisRecintosScreen, 'MisRecintos');
const GuardedCrearRecintoScreen = withAuthGuard(CrearRecintoScreen, 'CrearRecinto');
const GuardedPanelRecintoScreen = withAuthGuard(PanelRecintoScreen, 'PanelRecinto');
const GuardedAgendaRecintoScreen = withAuthGuard(AgendaRecintoScreen, 'AgendaRecinto');
const GuardedReservaRecintoScreen = withAuthGuard(ReservaRecintoScreen, 'ReservaRecinto');
const GuardedCalendarioCanchaScreen = withAuthGuard(CalendarioCanchaScreen, 'CalendarioCancha');
const GuardedOcuparHorarioScreen = withAuthGuard(OcuparHorarioScreen, 'OcuparHorario');
const GuardedCanchasScreen = withAuthGuard(CanchasScreen, 'Canchas');
const GuardedCanchaScreen = withAuthGuard(CanchaScreen, 'Cancha');
const GuardedHorariosScreen = withAuthGuard(HorariosScreen, 'Horarios');
const GuardedTarifasScreen = withAuthGuard(TarifasScreen, 'Tarifas');
const GuardedCobrosScreen = withAuthGuard(CobrosScreen, 'Cobros');
const GuardedFichaRecintoScreen = withAuthGuard(FichaRecintoScreen, 'FichaRecinto');
const GuardedSolicitudRecintoScreen = withAuthGuard(SolicitudRecintoScreen, 'SolicitudRecinto');
const GuardedAdministradoresScreen = withAuthGuard(AdministradoresScreen, 'Administradores');

// Extendemos DarkTheme (que ya trae fonts + colors completos)
// y le pisamos solo los colores corporativos de FutFinder.
const navTheme = {
  ...NavDarkTheme,
  dark: true,
  colors: {
    ...NavDarkTheme.colors,
    primary: C.green,
    background: C.bg,
    card: C.bg,
    text: C.textPrimary,
    border: C.border,
    notification: C.green,
  },
};

/**
 * Deep links.
 *
 * La hoja de compartir del módulo Partidos genera enlaces
 * `futfinder.cl/p/<id>`, así que la app tiene que saber abrirlos: sin esto el
 * enlace compartido caía en la raíz. En web además hace que cada pantalla
 * tenga una URL propia, así que recargar no pierde el contexto.
 */
const linking = {
  // La dirección oficial (y las que se suman cuando exista el dominio propio)
  // viven en `utils/direccionPublica.js`.
  prefixes: ['futfinder://', ...DIRECCIONES_PROPIAS],
  config: {
    // Cada pantalla y su dirección viven en `./direcciones`, donde se pueden
    // probar sin montar la app.
    screens: {
      ...DIRECCIONES,
      // La galería de QA del vertical de Reservas, con URL propia para
      // poder revisar los componentes en el navegador sin iniciar sesión.
      // No muestra datos de nadie: son las primitivas con textos de
      // ejemplo (por eso tampoco pasa por `withAuthGuard`).
      // Sólo en desarrollo: en producción la galería de QA no existe (estaba
      // pública en la web publicada).
      ...(__DEV__ ? { ReservasUiGallery: 'ui-reservas' } : {}),
    },
  },
  // Entrar directo a una pantalla la deja sobre la que le corresponde (el
  // grupo sobre «Mis reservas», la propuesta sobre su conversación…) y todo
  // sobre Main: sin esto «volver» no tenía a dónde ir.
  getStateFromPath: (camino, opciones) => conPantallaDeAbajo(getStateFromPath(camino, opciones)),
};

/**
 * Estructura de la app:
 *
 *  RootStack
 *  ├── Splash (initial) → decide entre Welcome, LocationPermission o Main
 *  ├── Welcome / Tutorial / Register / Login / Verification /
 *  │   LocationPermission  (onboarding; LocationPermission es «¿Dónde
 *  │   juegas?», el último paso: registra los términos y cierra el alta)
 *  ├── Terminos / Privacidad / Cookies  (páginas legales públicas)
 *  ├── Main         ← BottomTabs (HomeTab, SearchTab, ClubsTab, CreateTab*,
 *  │                  ReservasTab, ChatTab, ProfileTab)
 *  └── Pantallas de detalle sobre las tabs (CreateMatch, EditProfile,
 *      MatchDetail, ChatThread…): ocultan la tab bar.
 *
 *  * CreateTab intercepta el press y navega al stack CreateMatch.
 */
export default function AppNavigator() {
  const { isReady, sinConexion, reintentarSesion } = useAuth();

  // La sesión tiene que quedar resuelta ANTES de montar el NavigationContainer:
  // es el dueño de `linking`, así que si lo montamos antes, un deep link
  // (ej. futfinder.cl/p/123) se procesaría sin saber todavía si hay sesión.
  if (!isReady) {
    return <SinConexionScreen conectando />;
  }
  // Hay sesión guardada pero no señal para renovarla: ni la portada ni Login.
  if (sinConexion) return <SinConexionScreen onReintentar={reintentarSesion} />;

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={navTheme}
      linking={linking}
      documentTitle={{ formatter: tituloDeLaPestana }}
      onReady={resolveNavigationReady}
    >
      <Stack.Navigator
        initialRouteName="Splash"
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: C.bg },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="Splash" component={SafeSplashScreen} options={{ animation: 'none' }} />
        <Stack.Screen name="Welcome" component={SafeWelcomeScreen} options={{ animation: 'fade' }} />
        <Stack.Screen name="Tutorial" component={SafeTutorialScreen} />
        <Stack.Screen name="Register" component={SafeRegisterScreen} />
        <Stack.Screen name="Login" component={SafeLoginScreen} />
        <Stack.Screen name="Verification" component={SafeVerificationScreen} />
        <Stack.Screen name="RecuperarContrasena" component={SafeRecuperarContrasenaScreen} />
        <Stack.Screen name="LocationPermission" component={SafeLocationPermissionScreen} />
        <Stack.Screen name="Terminos" component={SafeTerminosScreen} options={{ title: 'Términos y condiciones' }} />
        <Stack.Screen name="Privacidad" component={SafePrivacidadScreen} options={{ title: 'Política de privacidad' }} />
        <Stack.Screen name="Cookies" component={SafeCookiesScreen} options={{ title: 'Política de cookies' }} />
        <Stack.Screen name="EliminarCuenta" component={SafeEliminarCuentaScreen} options={{ title: 'Eliminar tu cuenta' }} />
        <Stack.Screen name="UnirseClub" component={SafeUnirseClubScreen} options={{ title: 'Invitación a un club' }} />

        {/* Una vez logueado, el usuario vive dentro de Main (tabs) */}
        <Stack.Screen name="Main" component={GuardedMainTabs} options={{ animation: 'fade' }} />

        {/* Detalles que se abren sobre las tabs (la tab bar se oculta) */}
        {/*
          Publicar un partido es un wizard de 3 pasos; editar uno publicado es
          un formulario único. La ruta CreateMatch se mantiene porque la usan
          Inicio, la tab de crear y el flujo de desafíos entre clubes.
        */}
        <Stack.Screen
          name="CreateMatch"
          component={GuardedPublishMatchScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="EditMatch"
          component={GuardedEditMatchScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ManageMatch"
          component={GuardedManageMatchScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="MatchRequestStatus"
          component={GuardedMatchRequestStatusScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="MatchSpot"
          component={GuardedMatchSpotScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="EditProfile"
          component={GuardedEditProfileScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ChatThread"
          component={GuardedChatThreadScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ChatDetails"
          component={GuardedChatDetailsScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Friends"
          component={GuardedFriendsScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="UserProfile"
          component={GuardedProfileScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="MatchDetail"
          component={GuardedMatchDetailScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Notifications"
          component={GuardedNotificationsScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="RateMatch"
          component={GuardedRateMatchScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="CreateClub"
          component={GuardedCreateClubScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubDetail"
          component={GuardedClubDetailScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubMembers"
          component={GuardedClubMembersScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubLineup"
          component={GuardedClubLineupScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubGallery"
          component={GuardedClubGalleryScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubHistory"
          component={GuardedClubHistoryScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubEstadisticas"
          component={GuardedClubEstadisticasScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubNominaFinal"
          component={GuardedClubNominaFinalScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubPartidoExterno"
          component={GuardedClubPartidoExternoScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubCobros"
          component={GuardedClubCobrosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubTrofeos"
          component={GuardedClubTrofeosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubPremium"
          component={GuardedClubPremiumScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubMatchCalendar"
          component={GuardedClubMatchCalendarScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubChallenge"
          component={GuardedClubChallengeScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubChallenges"
          component={GuardedClubChallengesScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ClubProposal"
          component={GuardedClubProposalScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubMatchRoster"
          component={GuardedClubMatchRosterScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubMatchChange"
          component={GuardedClubMatchChangeScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubResult"
          component={GuardedClubResultScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ExploreClubs"
          component={GuardedExploreClubsScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="EditClub"
          component={GuardedEditClubScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="Moderacion"
          component={GuardedModeracionScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PagosRecintos"
          component={GuardedPagosRecintosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PagoRecinto"
          component={GuardedPagoRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PorLiquidarRecinto"
          component={GuardedPorLiquidarRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ResumenMensual"
          component={GuardedResumenMensualScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PermisosClub"
          component={GuardedPermisosClubScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ClubInvite"
          component={GuardedClubInviteScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Settings"
          component={GuardedSettingsScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="TrustScoreHistory"
          component={GuardedTrustScoreHistoryScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="VerificarTelefono"
          component={GuardedVerificarTelefonoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="BlockedUsers"
          component={GuardedBlockedUsersScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="MfaSetup"
          component={GuardedMfaSetupScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="BuscarRecinto"
          component={GuardedBuscarRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ComplejoDetail"
          component={GuardedComplejoDetailScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ElegirCancha"
          component={GuardedElegirCanchaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="FechaHora"
          component={GuardedFechaHoraScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Resumen"
          component={GuardedResumenReservaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="MisReservas"
          component={GuardedMisReservasScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PagoReserva"
          component={GuardedPagoReservaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ArmarReserva"
          component={GuardedArmarReservaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Saldo"
          component={GuardedSaldoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="CargarSaldo"
          component={GuardedCargarSaldoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="InvitarJugadores"
          component={GuardedInvitarJugadoresScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ReportarProblema"
          component={GuardedReportarProblemaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        {__DEV__ ? (
          <Stack.Screen
            name="ReservasUiGallery"
            component={SafeReservasUiGalleryScreen}
            options={{ animation: 'slide_from_right' }}
          />
        ) : null}
        <Stack.Screen
          name="MisRecintos"
          component={GuardedMisRecintosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="CrearRecinto"
          component={GuardedCrearRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="PanelRecinto"
          component={GuardedPanelRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="AgendaRecinto"
          component={GuardedAgendaRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="ReservaRecinto"
          component={GuardedReservaRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="CalendarioCancha"
          component={GuardedCalendarioCanchaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="OcuparHorario"
          component={GuardedOcuparHorarioScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Canchas"
          component={GuardedCanchasScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Cancha"
          component={GuardedCanchaScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Horarios"
          component={GuardedHorariosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Tarifas"
          component={GuardedTarifasScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Cobros"
          component={GuardedCobrosScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="FichaRecinto"
          component={GuardedFichaRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="DatosPagoRecinto"
          component={GuardedDatosPagoRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="IngresosRecinto"
          component={GuardedIngresosRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="LiquidacionRecinto"
          component={GuardedLiquidacionRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="SolicitudRecinto"
          component={GuardedSolicitudRecintoScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="Administradores"
          component={GuardedAdministradoresScreen}
          options={{ animation: 'slide_from_right' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

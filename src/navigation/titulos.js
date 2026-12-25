/**
 * Lo que dice la pestaña del navegador en cada pantalla.
 *
 * Sin esto React Navigation muestra el nombre interno de la ruta: «Welcome»,
 * «Login», «MatchDetail». Una pantalla que no esté acá muestra el título
 * general, nunca su nombre interno.
 */
export const TITULO_GENERAL = 'FutFinder · Fútbol amateur en Chile';

export const TITULOS = {
  Welcome: 'Bienvenida',
  Tutorial: 'Cómo funciona',
  Register: 'Crear cuenta',
  Login: 'Iniciar sesión',
  Verification: 'Confirma tu correo',
  RecuperarContrasena: 'Recuperar contraseña',
  LocationPermission: 'Tu ubicación',
  HomeTab: 'Inicio',
  SearchTab: 'Partidos',
  ClubsTab: 'Clubes',
  ReservasTab: 'Reservas',
  ChatTab: 'Chat',
  ProfileTab: 'Mi perfil',
  CreateMatch: 'Publicar un partido',
  EditMatch: 'Editar partido',
  ManageMatch: 'Gestionar partido',
  MatchDetail: 'Partido',
  MatchRequestStatus: 'Mi solicitud',
  MatchSpot: 'Mi cupo',
  RateMatch: 'Calificar jugadores',
  EditProfile: 'Editar perfil',
  UserProfile: 'Perfil de jugador',
  TrustScoreHistory: 'Mi TrueScore',
  Friends: 'Amigos',
  Notifications: 'Avisos',
  Settings: 'Ajustes',
  VerificarTelefono: 'Verificar teléfono',
  BlockedUsers: 'Usuarios bloqueados',
  MfaSetup: 'Verificación en dos pasos',
  ReportarProblema: 'Reportar un problema',
  ChatThread: 'Chat',
  ChatDetails: 'Detalles del chat',
  CreateClub: 'Crear club',
  EditClub: 'Editar club',
  ExploreClubs: 'Explorar clubes',
  ClubDetail: 'Club',
  ClubMembers: 'Integrantes del club',
  ClubInvite: 'Invitar jugadores',
  ClubLineup: 'Alineación',
  ClubGallery: 'Fotos del club',
  ClubHistory: 'Historial del club',
  ClubEstadisticas: 'Estadísticas del club',
  ClubMatchCalendar: 'Calendario del club',
  ClubChallenge: 'Desafiar a un club',
  ClubChallenges: 'Desafíos',
  ClubMatchRoster: 'Nómina del partido',
  ClubResult: 'Resultado del partido',
  ClubTrofeos: 'Trofeos del club',
  BuscarRecinto: 'Buscar recinto',
  ComplejoDetail: 'Recinto',
  ElegirCancha: 'Elegir cancha',
  FechaHora: 'Fecha y hora',
  Resumen: 'Resumen de la reserva',
  PagoReserva: 'Pagar la reserva',
  ArmarReserva: 'Armar la reserva',
  MisReservas: 'Mis reservas',
  InvitarJugadores: 'Invitar jugadores',
  Saldo: 'Mi saldo',
  CargarSaldo: 'Cargar saldo',
  MisRecintos: 'Mis recintos',
};

export function tituloDeLaPestana(options, route) {
  const titulo = options?.title || TITULOS[route?.name];
  return titulo ? `${titulo} · FutFinder` : TITULO_GENERAL;
}

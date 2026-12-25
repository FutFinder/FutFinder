# 100 errores que ve un jugador casual (2026-12-25)

Lista de trabajo: 25 altas, 58 medias y 17 bajas.

- **Las 25 altas están arregladas (2026-12-25)**, y la 53, que salía del mismo lugar. La 2, la 34 y la 35 las arregló la migración 237, aplicada en producción ese día.
- **57 de las 58 medias están arregladas (2026-12-25)**, sólo en la app: no hubo migración. Queda la **59** (la edad no cambia nunca): el servidor la bloquea desde la 177 y la arregla la migración 238 (fecha de nacimiento), lista en la rama `fecha-de-nacimiento` y sin aplicar.
- Quedan las 17 bajas.
- Los números de línea son los del día en que se hizo la lista.

- **Alta**: el jugador pierde puntos, dinero, su cupo o el acceso, o la app promete algo falso. **Media**: confunde o lo deja sin salida. **Baja**: texto o detalle.
- **✔** (79): el código se leyó dos veces. Los otros 21 se leyeron una sola vez: se confirman al arreglarlos.
- Es lectura de código. Con la app abierta sólo se recorrieron las pantallas sin sesión.
- Los de TrueScore suponen sus fases encendidas en producción (medición del 2026-09-25).

## Buscar partido y unirse

| # | Gravedad | Qué ve el jugador | Dónde |
|---|---|---|---|
| 1 | Arreglado · Alta ✔ | Organizas un partido y te cambias a otro de la misma hora: dice «Vas a salir», pero el servidor exige cancelarlo y siempre falla | [MatchDetailScreen.js:735](../src/screens/MatchDetailScreen.js#L735) |
| 2 | Arreglado · Alta | Un amigo te sentó en su partido y te cambias: dice «No afecta tu TrueScore» y después te descuenta puntos | [costoDeCambio.js:7](../src/utils/costoDeCambio.js#L7) |
| 3 | Arreglado · Alta ✔ | Te cambias a un partido con aprobación: no avisa que sueltas tu cupo confirmado y quedas sólo como solicitud | [MatchDetailScreen.js:767](../src/screens/MatchDetailScreen.js#L767) |
| 4 | Arreglado · Alta ✔ | Ofrece «Cambiarme a este partido» aunque falten menos de 2 horas para el tuyo o sea de tu club: el servidor siempre lo rechaza | [MatchDetailScreen.js:1721](../src/screens/MatchDetailScreen.js#L1721) |
| 5 | Arreglado · Alta ✔ | Ya estás inscrito y el partido empezó: lees «Por qué no puedes unirte» junto a «Cupo confirmado» | [matchRules.js:612](../src/services/matchRules.js#L612) |
| 6 | Arreglado · Alta | Con link de asiento y edad o puntaje fuera de rango: «Tomar mi asiento» y «No puedes solicitar cupo» a la vez | [MatchDetailScreen.js:968](../src/screens/MatchDetailScreen.js#L968) |
| 7 | Arreglado · Alta ✔ | Te rechazaron la solicitud: arriba «Sin solicitud activa», abajo «En revisión del organizador» | [MatchRequestStatusScreen.js:190](../src/screens/MatchRequestStatusScreen.js#L190) |
| 8 | Arreglado · Alta | Solicitud pendiente en un partido ya cancelado: sigue diciendo «El organizador revisará tu solicitud» | [MatchRequestStatusScreen.js:195](../src/screens/MatchRequestStatusScreen.js#L195) |
| 9 | Arreglado · Alta ✔ | Sin ubicación, el filtro «2 km» queda marcado y muestra todos los partidos igual | [matches.js:599](../src/services/matches.js#L599) |
| 10 | Arreglado · Alta | Distancia y edad filtran sólo los primeros 50 partidos: puede decir «No encontramos partidos» sin dejar ver más (sólo si hay más de 50) | [PartidosScreen.js:90](../src/screens/PartidosScreen.js#L90) |
| 11 | Arreglado · Alta ✔ | «Partidos cerca de ti» muestra los de todo Chile si no diste ubicación; y vacío dice «en tu radio» | [HomeScreen.js:122](../src/screens/HomeScreen.js#L122) |
| 12 | Arreglado · Media ✔ | Durante el partido, Mi cupo dice «Falta ya empezó» (y antes, «Falta 3 días») | [MatchSpotScreen.js:342](../src/screens/MatchSpotScreen.js#L342) |
| 13 | Arreglado · Media ✔ | «Quedaste como ausente» aparece con visto verde y etiqueta «Confirmado» | [MatchSpotScreen.js:304](../src/screens/MatchSpotScreen.js#L304) |
| 14 | Arreglado · Media ✔ | Salida sin costo descrita como castigo: «te resta 0 puntos… la penalización se aplica igual» | [trueScore.js:236](../src/utils/trueScore.js#L236) |
| 15 | Arreglado · Media ✔ | El mapa dice «12/13» y la tarjeta del mismo partido «13/14» | [regionMapa.js:79](../src/utils/regionMapa.js#L79) |
| 16 | Arreglado · Media ✔ | La vista previa del Inicio cuenta las solicitudes pendientes como «Jugadores anotados» | [MatchPreviewSheet.js:388](../src/components/MatchPreviewSheet.js#L388) |
| 17 | Arreglado · Media ✔ | Ya mandaste la solicitud y el Inicio te vuelve a mostrar «Solicitar entrada» | [MatchPreviewSheet.js:206](../src/components/MatchPreviewSheet.js#L206) |
| 18 | Arreglado · Media ✔ | Requisitos de puntaje y edad siempre con visto verde, aunque no los cumplas | [MatchDetailScreen.js:1410](../src/screens/MatchDetailScreen.js#L1410) |
| 19 | Arreglado · Media | En un partido completo dice «Si te unes acá, salimos de ese primero», pero la lista de espera no te saca de ninguno | [MatchDetailScreen.js:1041](../src/screens/MatchDetailScreen.js#L1041) |
| 20 | Arreglado · Media | «Si te aceptan en otro partido a esta hora, te sacamos de esta lista»: no ocurre | [MatchDetailScreen.js:1893](../src/screens/MatchDetailScreen.js#L1893) |
| 21 | Arreglado · Media | «Cupo libre · Unirme» cuando ese cupo está guardado para alguien de la lista de espera | [ListaDeAsientos.js:194](../src/components/partidos/ListaDeAsientos.js#L194) |
| 22 | Arreglado · Media ✔ | Buscas a un amigo de otra región bien escrito y dice «Revisa el nombre de usuario»: lo excluye tu región | [PartidosScreen.js:565](../src/screens/PartidosScreen.js#L565) |
| 23 | Arreglado · Media ✔ | Falla la búsqueda de jugadores y el título dice «No pudimos cargar los partidos» | [StateViews.js:89](../src/components/partidos/StateViews.js#L89) |
| 24 | Arreglado · Media | Sin señal aparecen mensajes técnicos en inglés («Failed to fetch»), en Partidos, perfil y ajustes | [PartidosScreen.js:856](../src/screens/PartidosScreen.js#L856) |
| 25 | Arreglado · Media | «Buscar en esta zona» sigue filtrando por tu región: mueves el mapa a Viña y queda vacío | [PartidosScreen.js:473](../src/screens/PartidosScreen.js#L473) |
| 26 | Arreglado · Media ✔ | «Toca para activarla» (ubicación) no hace nada visible si el permiso ya está negado | [PartidosScreen.js:446](../src/screens/PartidosScreen.js#L446) |
| 27 | Arreglado · Media ✔ | Al buscar una dirección sin resultados sale «(Mapbox activo)» | [LocationAutocomplete.js:379](../src/components/LocationAutocomplete.js#L379) |
| 28 | Arreglado · Media ✔ | Partido compartido sin cuenta: apenas empieza dice «ya terminó o se canceló», y arriba sigue «te invita a jugar» | [PartidoPublicoView.js:50](../src/screens/PartidoPublicoView.js#L50) |
| 29 | Baja ✔ | Partido compartido muestra «08:30 p. m.»; el resto de la app usa «20:30» | [PartidoPublicoView.js:47](../src/screens/PartidoPublicoView.js#L47) |
| 30 | Baja ✔ | El lector de pantalla dice «Escribir al organizador», pero abre el chat de todo el grupo | [MatchDetailScreen.js:1293](../src/screens/MatchDetailScreen.js#L1293) |
| 31 | Baja ✔ | «Ver perfil» no hace nada cuando el organizador eres tú | [MatchDetailScreen.js:1281](../src/screens/MatchDetailScreen.js#L1281) |
| 32 | Baja | La misma acción con cuatro nombres: Solicitar, Solicitar unirme, Solicitar entrada, Solicitar cupo | [MatchCard.js:61](../src/components/home/MatchCard.js#L61) |
| 33 | Baja ✔ | Posiciones sin traducir en la vista previa: «medio, delantero» en vez de «Mediocampista» | [MatchPreviewSheet.js:410](../src/components/MatchPreviewSheet.js#L410) |

## Organizar y calificar

| # | Gravedad | Qué ve el jugador | Dónde |
|---|---|---|---|
| 34 | Arreglado · Alta ✔ | Apagas «Pedir confirmación de asistencia» y a las 24 h igual te bajan puntos por no confirmar | [PublishMatchScreen.js:1196](../src/screens/PublishMatchScreen.js#L1196) |
| 35 | Arreglado · Alta ✔ | Apagas «Notificar jugadores 1 h antes» y el aviso les llega igual | [PublishMatchScreen.js:1190](../src/screens/PublishMatchScreen.js#L1190) |
| 36 | Arreglado · Alta ✔ | Partido de 60 minutos: Calificar se abre al terminar, pero el servidor lo rechaza hasta el minuto 90 | [RateMatchScreen.js:182](../src/screens/RateMatchScreen.js#L182) |
| 37 | Arreglado · Alta ✔ | Escribes una edad inválida en Personalizado, vuelves a «18 a 25» y no te deja continuar por un campo que ya no se ve | [matchRules.js:1037](../src/services/matchRules.js#L1037) |
| 38 | Arreglado · Media | La ubicación exacta se exige recién al publicar, no en el paso donde se escribe | [matchRules.js:1045](../src/services/matchRules.js#L1045) |
| 39 | Arreglado · Media | Sin amigos, aconseja «Reserva el asiento y comparte el link»; ese asiento después no deja publicar | [SelectorDeAmigos.js:64](../src/components/partidos/SelectorDeAmigos.js#L64) |
| 40 | Arreglado · Media | Puedes compartir el link sin asientos reservados: tu amigo lee «Te guardé un cupo» y luego «Ya no quedan asientos» | [AsientosDelPartido.js:191](../src/components/partidos/AsientosDelPartido.js#L191) |
| 41 | Arreglado · Media | Al cancelar, el organizador se cuenta entre los avisados: estando solo dice «Avisamos al jugador confirmado» | [ManageMatchScreen.js:435](../src/screens/ManageMatchScreen.js#L435) |
| 42 | Arreglado · Media ✔ | Editas sin inscritos: «0 jugadores ya confirmaron» y «Avisamos a los 0 confirmados» | [EditMatchScreen.js:961](../src/screens/EditMatchScreen.js#L961) |
| 43 | Arreglado · Media ✔ | El tutorial dice que cada jugador valida la asistencia; la confirma el organizador | [TutorialScreen.js:161](../src/screens/TutorialScreen.js#L161) |
| 44 | Arreglado · Media | Ofrece reclamar una ausencia en partidos donde no hay compañeros suficientes: siempre falla | [trueScore.js:279](../src/utils/trueScore.js#L279) |
| 45 | Arreglado · Media ✔ | «1 CUPOS LIBRES» y «1 SOLICITUDES» en Gestionar | [ManageMatchScreen.js:596](../src/screens/ManageMatchScreen.js#L596) |
| 46 | Arreglado · Media ✔ | Falla la red al invitar y dice «Todavía no tienes amigos agregados» | [InvitarJugadoresScreen.js:92](../src/screens/InvitarJugadoresScreen.js#L92) |
| 47 | Baja ✔ | Dice que las horas pasadas quedan bloqueadas, pero a las 22:00 deja elegir Hoy + 19:00 | [PublishMatchScreen.js:1152](../src/screens/PublishMatchScreen.js#L1152) |
| 48 | Baja ✔ | «No hubo jugadores en la nómina» en un partido que todavía no se juega | [ManageMatchScreen.js:936](../src/screens/ManageMatchScreen.js#L936) |
| 49 | Baja ✔ | El botón reclama «sí estuve a tiempo» y la respuesta habla de «si confirman que estuviste» | [TrustScoreHistoryScreen.js:88](../src/screens/TrustScoreHistoryScreen.js#L88) |
| 50 | Baja ✔ | «3 evaluaciónes», con tilde de más | [RateMatchScreen.js:442](../src/screens/RateMatchScreen.js#L442) |

## Cuenta y perfil

| # | Gravedad | Qué ve el jugador | Dónde |
|---|---|---|---|
| 51 | Arreglado · Alta ✔ | Creas cuenta con un correo que ya existía: te cambia la contraseña y sólo dice «Entraste con ella» | [VerificationScreen.js:164](../src/screens/VerificationScreen.js#L164) |
| 52 | Arreglado · Alta ✔ | Cambias correo o clave sin internet y dice «Contraseña actual incorrecta» | [settings.js:15](../src/services/settings.js#L15) |
| 53 | Arreglado · Media ✔ | Título «Contraseña incorrecta» con detalle «No pudimos completar la operación» | [SettingsScreen.js:581](../src/screens/SettingsScreen.js#L581) |
| 54 | Arreglado · Media ✔ | «Región y comuna» puede mostrar Ñuñoa, Valparaíso: mezcla la comuna del perfil con la región elegida | [SettingsScreen.js:864](../src/screens/SettingsScreen.js#L864) |
| 55 | Arreglado · Media ✔ | Cambias tu ubicación en el perfil y Partidos sigue abriendo en la región guardada en Ajustes | [filtrosIniciales.js:23](../src/utils/filtrosIniciales.js#L23) |
| 56 | Arreglado · Media ✔ | El perfil nunca pasa de «20 partidos» | [ProfileScreen.js:98](../src/screens/ProfileScreen.js#L98) |
| 57 | Arreglado · Media | «Confirmadas por ubicación» también cuenta asistencias marcadas a mano por el organizador | [AccountStatusCard.js:82](../src/components/player/AccountStatusCard.js#L82) |
| 58 | Arreglado · Media ✔ | «Futbol2026» llena las tres barras verdes y después la rechaza por falta de símbolo | [passwordStrength.js:100](../src/utils/passwordStrength.js#L100) |
| 59 | Media ✔ | La edad no cambia nunca: quien se registró con 17 sigue con 17 al cumplir 18 | [EditProfileScreen.js:616](../src/screens/EditProfileScreen.js#L616) |
| 60 | Arreglado · Media ✔ | «Si está mal, escríbenos» sin correo ni enlace | [EditProfileScreen.js:619](../src/screens/EditProfileScreen.js#L619) |
| 61 | Arreglado · Media ✔ | «Más opciones» en un perfil no abre opciones: abre directo el reporte | [ProfileScreen.js:584](../src/screens/ProfileScreen.js#L584) |
| 62 | Arreglado · Media | Eliminar cuenta dice que las reservas se cancelan solas; con una reserva pagada lo rechaza | [SettingsScreen.js:1238](../src/screens/SettingsScreen.js#L1238) |
| 63 | Arreglado · Media ✔ | La exportación puede venir incompleta y dice «Descargamos tus datos» como éxito | [SettingsScreen.js:752](../src/screens/SettingsScreen.js#L752) |
| 64 | Arreglado · Media ✔ | Se puede marcar «Sin definir» junto con «Arquero» | [EditProfileScreen.js:297](../src/screens/EditProfileScreen.js#L297) |
| 65 | Arreglado · Media ✔ | La bienvenida promete «Jugadores verificados», pero ningún perfil muestra ese sello | [WelcomeScreen.js:88](../src/screens/WelcomeScreen.js#L88) |
| 66 | Arreglado · Media ✔ | La pestaña del navegador dice «Welcome», «Login», «Register» o «MatchDetail» | [AppNavigator.js:327](../src/navigation/AppNavigator.js#L327) |
| 67 | Arreglado · Media ✔ | Abriste un partido compartido, volviste al inicio y «Ya tengo cuenta» sigue diciendo «Te compartieron algo» | [LoginScreen.js:73](../src/screens/LoginScreen.js#L73) |
| 68 | Baja ✔ | «Email» y «link» en Ajustes; «correo» en el resto | [SettingsScreen.js:560](../src/screens/SettingsScreen.js#L560) |
| 69 | Baja | Los términos hablan de «Balance FutFinder»; la app dice «Mi saldo» | [legal.js:262](../src/data/legal.js#L262) |
| 70 | Baja ✔ | El puntaje se llama Trust, Trust Score o TrueScore según la pantalla | [chatMeta.js:892](../src/utils/chatMeta.js#L892) |
| 71 | Baja ✔ | «Código incorrecto. Intente de nuevo»: trata de usted | [VerificationScreen.js:247](../src/screens/VerificationScreen.js#L247) |
| 72 | Baja ✔ | Correo sin arroba al entrar: «Datos incompletos», aunque ambos campos estén llenos | [LoginScreen.js:207](../src/screens/LoginScreen.js#L207) |
| 73 | Baja ✔ | Reportas a una persona y dice «anónimo para quien lo publicó» | [ReportPlayerSheet.js:103](../src/components/player/ReportPlayerSheet.js#L103) |
| 74 | Baja ✔ | «No-show» en inglés al reportar un problema | [supportTickets.js:38](../src/services/supportTickets.js#L38) |

## Clubes

| # | Gravedad | Qué ve el jugador | Dónde |
|---|---|---|---|
| 75 | Arreglado · Alta ✔ | Un club te invitó y su ficha dice «Tu solicitud está en revisión»; «Cancelar solicitud» borra la invitación | [ClubDetailScreen.js:490](../src/screens/ClubDetailScreen.js#L490) |
| 76 | Arreglado · Alta ✔ | «Limpiar filtros» no limpia la categoría: el botón parece muerto | [ClubExplorer.js:338](../src/components/club/ClubExplorer.js#L338) |
| 77 | Arreglado · Media ✔ | Ganaste 3-1 de visita: el calendario dice «Victoria · 1-3» y el historial «3 - 1» | [ClubMatchCalendarScreen.js:347](../src/screens/ClubMatchCalendarScreen.js#L347) |
| 78 | Arreglado · Media | «Confirma tu asistencia» lleva a una pantalla sin ese botón | [clubsHomeTasks.js:510](../src/utils/clubsHomeTasks.js#L510) |
| 79 | Arreglado · Media | «Sanción en revisión» para sanciones vigentes que nadie está revisando | [clubsHomeTasks.js:491](../src/utils/clubsHomeTasks.js#L491) |
| 80 | Arreglado · Media ✔ | La galería vacía pide «Sube la primera imagen» a quien no puede subir | [ClubPhotoGallery.js:120](../src/components/club/ClubPhotoGallery.js#L120) |
| 81 | Arreglado · Media ✔ | Falla la red y dice «Todavía nadie respondió» a tu desafío | [ClubChallengesScreen.js:442](../src/screens/ClubChallengesScreen.js#L442) |
| 82 | Arreglado · Media ✔ | «Ver 1 respuesta» puede abrir dos: la lista incluye las retiradas | [clubOpenChallenges.js:326](../src/services/clubOpenChallenges.js#L326) |
| 83 | Arreglado · Media | Desafíos «Cerca de ti» de todo Chile, y aconseja «Amplía la distancia», filtro que no existe | [ClubChallengesScreen.js:702](../src/screens/ClubChallengesScreen.js#L702) |
| 84 | Arreglado · Media ✔ | Falla el enlace de invitación, dice «Inténtalo de nuevo» y deja los botones apagados | [ClubInviteScreen.js:226](../src/screens/ClubInviteScreen.js#L226) |
| 85 | Arreglado · Media ✔ | Crear club: el botón apagado dice que falta la categoría, aunque también falten nombre o comuna | [CreateClubScreen.js:436](../src/screens/CreateClubScreen.js#L436) |
| 86 | Arreglado · Media ✔ | Agregas a alguien que ya te había pedido amistad: quedan amigos y el aviso dice «Solicitud enviada» | [ClubMembersScreen.js:432](../src/screens/ClubMembersScreen.js#L432) |
| 87 | Baja ✔ | «Contales por qué les sirve»: voseo argentino | [ClubChallengesScreen.js:1086](../src/screens/ClubChallengesScreen.js#L1086) |

## Chat y reservas

| # | Gravedad | Qué ve el jugador | Dónde |
|---|---|---|---|
| 88 | Arreglado · Alta ✔ | Reservando para un desafío, «Pago yo todo» termina en una reserva dividida y sin pagar | [ResumenReservaScreen.js:292](../src/screens/ResumenReservaScreen.js#L292) |
| 89 | Arreglado · Alta ✔ | Dividir la cancha: «no se le cobra nada a nadie» y «paga su parte al unirse… se le devuelve», en la misma pantalla | [ResumenReservaScreen.js:821](../src/screens/ResumenReservaScreen.js#L821) |
| 90 | Arreglado · Alta ✔ | Promete cambiar entre cuántos se divide y no hay dónde hacerlo | [ResumenReservaScreen.js:727](../src/screens/ResumenReservaScreen.js#L727) |
| 91 | Arreglado · Alta ✔ | El invitado paga su parte sin ver qué día es la reserva | [ArmarReservaScreen.js:241](../src/screens/ArmarReservaScreen.js#L241) |
| 92 | Arreglado · Alta ✔ | Un partido ya jugado dice «quedan menos de 12 horas para el partido» | [misReservas.js:245](../src/utils/misReservas.js#L245) |
| 93 | Arreglado · Alta ✔ | «Recibes aviso de los mensajes nuevos» no se cumple en chats de partido, club ni desafío | [ChatDetailsScreen.js:195](../src/screens/ChatDetailsScreen.js#L195) |
| 94 | Arreglado · Media ✔ | «¿Cuándo?» ofrece 7 días y el horario del recinto sólo 6 | [cuandoReservar.js:12](../src/utils/cuandoReservar.js#L12) |
| 95 | Arreglado · Media ✔ | Cancelar la cancha de un desafío promete devolución inmediata y sólo envía una solicitud | [MisReservasScreen.js:187](../src/screens/MisReservasScreen.js#L187) |
| 96 | Arreglado · Media ✔ | El club que rechazó cancelar lee «El otro club no quiso cancelar» | [misReservas.js:232](../src/utils/misReservas.js#L232) |
| 97 | Arreglado · Media ✔ | Sin internet dice que el recinto ya no está disponible o que no tiene canchas | [FechaHoraScreen.js:67](../src/screens/FechaHoraScreen.js#L67) |
| 98 | Arreglado · Media ✔ | Busca «complejo o cancha», pero sólo mira el nombre del recinto | [ReservasScreen.js:427](../src/screens/ReservasScreen.js#L427) |
| 99 | Arreglado · Media ✔ | En la lista de chats, quien ya no es tu amigo sigue como «Amigos» | [ConversationCard.js:181](../src/components/chat/ConversationCard.js#L181) |
| 100 | Arreglado · Media ✔ | «Elegir otra cancha» no deja elegir: abre directo los horarios de la primera | [ResumenReservaScreen.js:465](../src/screens/ResumenReservaScreen.js#L465) |

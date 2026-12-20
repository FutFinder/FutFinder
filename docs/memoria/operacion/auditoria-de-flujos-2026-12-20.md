# Auditoría de flujos: diez jugadores simulados (2026-12-20)

Diez recorridos de jugador, cada uno leyendo el código de sus pantallas (no se ejecutó la app): recién llegado, busca partido, organiza partido, reserva cancha, maneja su saldo, capitán de club, juega por su club, social, ajustes y cuenta, dueño de recinto. Salieron **~130 hallazgos confirmados** (cada uno releído en su línea por el auditor) y las filas marcadas con ✔ las volví a comprobar yo contra el código. Las rutas están todas registradas: no hay un solo `navigate` a una pantalla que no exista. Los fallos son de **flujo**: salir sin avisar, no cerrar lo terminado, datos viejos y acciones sin confirmar.

Estado: **nada corregido todavía.** Cuando se corrija un grupo, bórrese de acá (los informes cerrados se borran; lo vivo se muda a `pendientes.md`).

## A. «Atrás» saca del formulario y se pierde lo escrito (el patrón más repetido)

Sólo `PermisosClubScreen` y `ClubLineupScreen` usan `beforeRemove` en toda la app ✔. Todo lo demás sale con el atrás del teléfono, el gesto de iOS o el atrás del navegador sin preguntar. Arreglo común: un hook `useConfirmarSalida(dirty)` con `beforeRemove` + la hoja que ya existe (`useConfirmacion`), usado en:

| # | Pantalla | Qué se pierde |
|---|---|---|
| A1 | `PublishMatchScreen:441,1194,612` | todo el borrador del partido (y «Cancelar» del paso 1) |
| A2 | `EditMatchScreen:362-370,459` | los cambios (sólo la flecha pasa por «¿Descartar?») |
| A3 | `CreateClubScreen:134` | nombre, descripción, logo y banner |
| A4 | `EditClubScreen:254,263` | cambios del club |
| A5 | `EditProfileScreen:437` | usuario, bio, posiciones, foto |
| A6 | `SolicitudRecintoScreen:305` | ~10 campos y hasta 6 fotos (además el cleanup **borra las fotos subidas**) |
| A7 | `CrearRecintoScreen:105`, `FichaRecintoScreen:425` | datos del recinto |
| A8 | `RegisterScreen:118`, `LoginScreen:191` | datos del registro |
| A9 | `RateMatchScreen:265` | estrellas marcadas |
| A10 | `ReportarProblemaScreen:176` | asunto, descripción, captura |
| A11 | `ClubNominaFinalScreen`, `ClubPartidoExternoScreen`, `ClubTrofeosScreen` | goles, asistencias, MVP, foto |
| A12 | `MfaSetupScreen:150,89` | además deja un factor sin verificar en el servidor |
| A13 | `SettingsScreen:949` (hojas de contraseña y correo) | tocar fuera descarta lo escrito |
| A14 | `ClubChallengesScreen:164,457` | el atrás del sistema cierra TODO el tablero; el borrador interno se pierde (debería volver a la lista) |
| A15 | `TutorialScreen:204` | «atrás» sale en vez de retroceder un paso |

## B. Al completar algo no se te saca de ahí (pila sucia)

| # | Dónde | Qué pasa |
|---|---|---|
| B1 ✔ | `VerificationScreen:151,176`, `LoginScreen:135` | `navigate('LocationPermission')`: «atrás» vuelve a una verificación ya consumida y a Register con el formulario lleno. Debe ser `reset`/`replace` |
| B2 | `VerificationScreen:236-243` | el atrás del sistema NO ejecuta `abandonSignUp`+`signOut` (sólo la flecha): queda una sesión verificada abierta |
| B3 | `RecuperarContrasenaScreen:179-190` | el atrás del sistema deja la **sesión de recuperación abierta** sin haber fijado clave. Es el único con riesgo de seguridad |
| B4 | `CargarSaldoScreen:186-187` | «Ver mi reserva» apila MisReservas sobre la pantalla de pago ya cerrada: «atrás» vuelve a «Reserva confirmada» |
| B5 | `ClubMembersScreen:252` | «Salir del club» deja ClubDetail y ClubMembers apilados |
| B6 | `ManageMatchScreen:371-392` | tras cancelar el partido sigues en «Gestionar» |
| B7 | `CreateClubScreen:117-124` | si falla el logo/banner, el aviso se pone y a la vez `goBack()`: nunca se ve |
| B8 | `RecuperarContrasenaScreen:173` | cambiar contraseña desde Ajustes manda a Inicio (ignora `desdeAjustes`) |
| B9 | `ClubProposalScreen:673` | «Elegir de FutFinder» hace `popToTop`: se pierde el formulario y el chat; al enviar se apila el chat encima |
| B10 | `LegalScreen:55`, `ResumenReservaScreen:295` | «Volver» apila Splash; pagar con saldo termina en Mis reservas sin comprobante |
| B11 | `MatchDetailScreen:768,1412,1599`, `notificationTargets:53` | `navigate('Main',{screen})` desde fuera de Main apila **otra copia de Main**. Existe `irAPestana`, casi no se usa |
| B12 | `MatchSpotScreen:236,298` | «Ver partido» apila un segundo MatchDetail |
| B13 | `SettingsScreen:559,609` + `withAuthGuard:30` ✔ | cerrar sesión / borrar cuenta deja un «destino pendiente» fantasma: parpadeo de Login y el **próximo login (otra persona)** aterriza en Ajustes |
| B14 | `VerificarTelefonoScreen:98-111` | tras verificar por SMS el formulario sigue (`editando` nunca baja) |

## C. Botones que llevan o hacen otra cosa

| # | Dónde | Qué pasa |
|---|---|---|
| C1 ✔ | `MisRecintosScreen:176` | «Escribir a FutFinder» abre **Reportar problema**; debería abrir `SolicitudRecinto` |
| C2 ✔ | `HomeScreen:387` | «Ver agenda» abre la pestaña **Clubes**, no la agenda (`ClubMatchCalendar`) |
| C3 ✔ | `ProfileScreen:587` | en perfil AJENO, tocar la calificación abre **mi** historial de TrueScore |
| C4 ✔ | `notificationTargets` | el aviso `balance_cargado` («Saldo cargado», que emiten la 56, 219 y 222) no tiene `case`: «No pudimos abrir este aviso» |
| C5 | `HomeScreen:279` | «Desafiar a un club» abre el catálogo entero si no eres admin |
| C6 | `ReportarProblemaScreen:166` | «Volver a ajustes» vuelve a donde estuvieras |
| C7 | `ClubMatchCalendarScreen:268` | «Buscar rival para este día» pierde el día y el club retador (puede desafiar con el club equivocado) |
| C8 | `MisReservasScreen:341` | «Buscar una cancha» usa `goBack` |
| C9 | `ClubChallengesScreen:164` | quien no puede publicar llega igual al formulario |
| C10 | `ClubCobrosScreen:140` | un recordatorio de deuda puede abrir «Los cobros son Premium» en vez de la deuda (por confirmar contra la RPC) |

## D. Pago y saldo (lo más sensible de las primeras semanas)

| # | Dónde | Qué pasa |
|---|---|---|
| D1 ✔ | `SaldoScreen:58`, `ResumenReservaScreen:153` | no refrescan al volver de cargar: el saldo y el aviso «no alcanza» quedan viejos y el botón sigue apagado con el dinero ya cargado |
| D2 ✔ | `CargarSaldoScreen:190` | **«Intentar de nuevo» no reintenta cuando se pagaba una reserva** (`&& !paraReserva` cae a `goBack`) |
| D3 | `ResumenReservaScreen:274`, `misReservas:144` | una reserva con tarjeta abandonada queda «armando» huérfana: MisReservas sólo ofrece «Cancelar»; «Continuar al pago» exige `medioPago==='tarjeta'`, que ya no se da. `PagoReservaScreen` es inalcanzable |
| D4 | `ArmarReservaScreen:246-313`, `ReservaPendiente:47` | «Ver» la pendiente lleva a «El grupo»: con saldo corto el botón queda apagado y el aviso dice «Cargar saldo todavía no está disponible» (texto viejo) |
| D5 | `CargarSaldoScreen:203,250` | en «Confirmando con el banco» no hay botón ni flecha: sin salida si Flow se cierra sin pagar |
| D6 | `CargarSaldoScreen:94` | a los 5 min deja de consultar; un pago 3DS tardío no se ve hasta salir y volver |
| D7 | `CargarSaldoScreen:58,72` | «atrás» a mitad del pago pierde el rastro; en Saldo no hay fila de «carga en proceso» |
| D8 | `flow-retorno:16` | siempre rebota a `/saldo`, también cuando se pagaba una reserva (no ve si quedó confirmada) |
| D9 | `cargaSaldo.js:137`, `CargarSaldoScreen:80` | si falla leer la reserva se afirma «otro grupo se llevó la hora» sin constar |
| D10 | `CargarSaldoScreen:82,87` | el título salta de «Confirmando» a «Te llevamos a pagar» en cada sondeo |
| D11 | `direcciones.js:60` | `saldo/cargar` sin `stringify` para `resumen`; recargar la web **abre otro cobro** y pierde el resumen |
| D12 | `CargarSaldoScreen:121` | doble toque abre dos ventanas de Flow (guarda con estado, no con ref) |
| D13 | `FechaHoraScreen:75`, `ResumenReservaScreen:188` | tras «otro grupo tomó esa hora», al volver sigue ofrecida y «Continuar» activo |
| D14 | `ClubCobrosScreen:204-253` | «Pagó» y «Ya me pagó todo» sin confirmar ni deshacer |
| D15 | `MisReservasScreen:61`, `ReservasScreen:206` | un fallo al cancelar borra toda la lista bajo el error / se traga el error sin mensaje |

## E. Sin confirmar o sin bloquear (acciones destructivas o duplicables)

- Alta: `MatchDetailScreen:703` «Cambiarme a este partido» ejecuta el cambio al primer toque y, si el anterior es tuyo, **cancela tu propio partido con sus inscritos**. `ClubResultScreen:190` «Rechazar» resultado deja el desafío en disputa sin salida y sin confirmar.
- Media: borrar cuenta con un solo diálogo (`SettingsScreen:591`); «Quitar amigo» (`ProfileScreen:359`); «Eliminar conversación» (`ChatThreadScreen:747`); quitar portada/foto de galería (`FichaRecintoScreen:343,366`); «Salir del partido» y rechazar postulación (`ClubMatchRosterScreen:174,187`); «Aceptar/Retirar» desafío (`ClubChallengesScreen:1195`); rechazar solicitud de club y de invitación (`ClubMembersScreen:652`, `ClubExplorer:216`); proponer resultado sin revisión (`ClubResultScreen:163`); acciones lentas de Ajustes sin bloqueo (`pointerEvents="none"` no bloquea, `SettingsScreen:877`).
- Doble toque: `EditMatchScreen:335` (guardar dos veces en los 900 ms; reenvía el aviso), `FriendsScreen:120`, `ArmarReservaScreen:153`, `MisReservasScreen:241`, `ClubExplorer:90`.

## F. Datos viejos al volver

`FriendsScreen:90` (amigo quitado/bloqueado sigue con «Chatear»), `ChatThreadScreen:396` (silencio) y `:381` (sigue permitiendo escribir tras bloquear), `PartidosScreen:365` (cada foco pierde «Ver más» y la zona buscada), `ClubInviteScreen:44` (olvida a quién invitaste), `AgendaRecintoScreen`/`CalendarioCanchaScreen:51,59` (la respuesta vieja puede pisar el día elegido: se puede **ocupar la hora en la fecha equivocada**), `FichaRecintoScreen:93` (subir una foto **borra lo escrito sin guardar**), Mi cupo/Mi solicitud se vacían con un fallo puntual de red.

## G. Error tragado o pantalla vacía que miente

`ClubDetailScreen:318`/`ClubMembersScreen:424` (club inexistente o sin red: **spinner infinito**), `TrustScoreHistoryScreen:127` («Sin historial» cuando falló la carga), `MfaSetupScreen:57` (error de carga se muestra como «Activar»: puede acabar con dos factores), galería/historial/premium del club, `PanelRecintoScreen:100` (un fallo esconde todo el panel), `TarifasScreen:137` y `AdministradoresScreen:125` (el error queda **detrás de la hoja abierta**), `SettingsScreen:547` (región y comuna se cierra aunque falle el guardado), `RateMatchScreen:242` (un duplicado tumba el lote y muestra el error de Postgres crudo en inglés), `FechaHoraScreen:19` y `ResumenReservaScreen:96` (sin parámetros muestran «undefined»/lista vacía).

## H. Otros

- `EditMatchScreen:241`: no se puede corregir cuota o título de un partido que ya empezó (valida la hora aunque no se haya tocado).
- `App.js:93`: tocar un push no marca el aviso como leído.
- `ChatThreadScreen:168`: un DM abierto desde aviso/enlace sale con cabecera «Chat», sin nombre ni foto.
- `SettingsScreen` / `services/settings.js:47`: **cambiar el correo con MFA activo saca de la sesión a mitad del flujo** (usa el cliente principal; `verifyPassword` ya usa el efímero).
- `RegisterScreen:110`: correo y edad del registro viajan en la URL web y recargar borra el alta.
- `ClubExplorer:158`: la búsqueda no descarta respuestas viejas.
- `ClubsScreen:353`: «Crear club» no avisa del tope de 3 clubes antes de llenar el formulario.
- `TarifasScreen`: acepta precio 0.

## Por probar con la app abierta (no confirmadas por lectura)

Popup de Flow bloqueado en web/Safari iOS (el `catch` con el enlace de respaldo no se activaría); atrás del navegador con `beforeRemove` activo; doble toque en el mismo frame (guardas con estado en vez de ref); `PublishMatchScreen:229` reinicia el borrador si `route.params` cambia; guardas de rol en las pantallas de administración de recinto (¿RLS cierra los datos?); `irAPestana` — el comentario dice que cambia la pestaña «debajo» y el router parece apilar otra copia.

## Orden sugerido de arreglo

1. **Seguridad y dinero:** B3, B13, D2, D1, D3/D4, D11, E «Cambiarme a este partido».
2. **Un solo arreglo que cubre ~15:** hook `useConfirmarSalida` (grupo A).
3. **Navegación:** B1, B2, B4–B12, C1–C4 (cuatro de una línea).
4. **Estados:** refrescar al enfocar (D1, F), errores visibles (G), confirmaciones (E).

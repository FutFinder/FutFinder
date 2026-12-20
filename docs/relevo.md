# Relevo: correcciones de la auditoría de flujos

> **ESTADO AL 2026-12-20 03:10 — LEER PRIMERO.** Otra sesión (otra cuenta) retomó y TERMINÓ los pasos 1–3:
> los ~130 hallazgos están corregidos y commiteados en local en `7c20d82` (sin push), con `npm run verify` en verde
> (2475 Node, 129 Deno). La auditoría se borró y lo que quedó vivo está en `docs/memoria/operacion/pendientes.md`
> («Lo que dejó abierto la auditoría de flujos»). La 223 (rendimiento del chat) está escrita y ensayada, sin aplicar.
> Esa sesión sigue ahora con los pasos 4 a 7 (segunda inspección, saldo, carga, informe). **No rehacer nada de lo
> anterior**; si se reanuda otra sesión, mirar `git log` y esta nota antes de tocar archivos.

> **TERMINADO por la tarea programada.** Todo está en un commit local (sin push). Ver `docs/informe-manana.md`; no hay nada que retomar.

Para la sesión que retome este trabajo. Lo escribió otra sesión de Claude mirando los archivos, **sin ver la conversación original**. Es una foto del 2026-12-20 a las 02:56, con la sesión original todavía editando: lo que diga el `git diff` al momento de retomar manda sobre este archivo.

## 1. El pedido de Vicente

Lo que le pidió a la sesión original (pegado por él; ortografía corregida apenas):

> Quiero que los corrijas todos, uno por uno, absolutamente todos, da igual el orden. Cuando termines, haz una nueva inspección global del mismo tipo y busca de nuevo **mínimo 20 errores**. Queremos dejar la aplicación totalmente funcional y perfecta. Hazlo sin pedirme confirmaciones, todo automático, porque voy a dormir. Busca también código que haya que arreglar y avanza el trabajo pendiente del **saldo**: estamos esperando el sandbox, así que deja todo listo para que, cuando esté activo, hagamos la última prueba y quede funcional. También está pendiente que la aplicación aguante unas **100–200 personas en simultáneo**, y prepararnos para la ola de **creación de cuentas** del primer día, las primeras semanas y el primer mes. Haz todas estas tareas de una, sin preguntar cómo seguir. Lo que necesite de mi intervención, déjalo en un **informe** que veré al despertar.

### Plan de la sesión original

1. Base compartida: hook de salida y utilidades
2. Corregir los ~130 hallazgos (equipos por archivos)
3. Verify, commit y push de las correcciones
4. Segunda inspección global (20+ errores) y corregirlos
5. Avanzar lo pendiente del saldo para el sandbox
6. Preparar carga: 100–200 simultáneos y ola de registros
7. Informe para la mañana

### Lo último que informó antes de quedarse sin límite

- Base compartida lista y probada: **2458 pruebas en verde** (es la línea base).
- Siete equipos corrigiendo en paralelo, cada uno con sus archivos. Quedaron cortados: puede haber pantallas a medias.
- Carga: revisó producción en modo lectura. Las dos consultas más caras son el **contador de no leídos** (recorre todos los mensajes de la app en cada consulta) y la **bandeja de chats**. Estaba escribiendo una versión optimizada y comparándola con la actual usuario por usuario.
- Esa sesión tiene **reanudación automática a las 7:31 a.m.** en esta misma carpeta.

## 2. Dónde está cada cosa

- **Auditoría:** `docs/memoria/operacion/auditoria-de-flujos-2026-12-20.md` (ojo: la ruta es con `memoria/`). Trae los hallazgos A1–A15, B1–B14, C1–C10, D1–D15, las secciones E a H y el orden sugerido.
- **Base:** commit `1f50e85`. Todo lo corregido está **sin commitear**.
- **Piezas nuevas compartidas:**
  - `src/components/useConfirmarSalida.js`: «¿Salir sin guardar?» con `beforeRemove` (grupo A).
  - `src/utils/salidaVoluntaria.js`: cerrar sesión sin dejar destino pendiente (B13).
  - `src/utils/datosParaVerificar.js`: correo y edad fuera de la URL (H).
- `docs/Boceto-Clubes-Cabecera-v1.jpg` está sin seguimiento y no parece parte de esto: no tocarlo.

## 3. Avance visto a las 02:56

Visto en el diff; **nada de esto se probó ni se corrió `npm run verify`**.

**Con cambios que responden al hallazgo:**
- A2, A3, A4, A5, A7 y A11; en A8, la parte de Login.
- B5, B6, B7; en B1, la parte de Login; en B10, la parte de `LegalScreen`; en B11, `MatchDetailScreen` y el toque del push en `App.js`.
- B13: la guarda y `AuthContext`.
- D11 (`direcciones.js`) y D14.
- E: cambiarse de partido, rechazar y proponer resultado, eliminar conversación, quitar fotos del recinto, salir y rechazar en la nómina, rechazar solicitud de club, doble toque en `EditMatchScreen` y `FriendsScreen`.
- F: `FriendsScreen`, `ChatThreadScreen`, `ClubInviteScreen`, `FichaRecintoScreen`.
- G: `ClubDetailScreen` y `ClubMembersScreen`.
- H: hora de un partido ya empezado, push marcado como leído, cabecera del DM, tope de 3 clubes.

**Archivos modificados que no se revisaron en detalle** (compararlos con su hallazgo): `RegisterScreen`, `VerificationScreen`, `RecuperarContrasenaScreen`, `VerificarTelefonoScreen`, `PublishMatchScreen`, `SolicitudRecintoScreen`, `ReportarProblemaScreen`, `RateMatchScreen`, `TutorialScreen`, `MatchSpotScreen`, `MatchRequestStatusScreen`, `ProfileScreen`, `MisRecintosScreen`, `NotificationsScreen`, `ReservasScreen`, `TrustScoreHistoryScreen`, `CalendarioCanchaScreen`, `ClubChallengesScreen`, `ClubExplorer`, `notificationTargets`, `cargaSaldo`, `misReservas`, `seguridadDeLaCuenta`, `ratings`.

**Sin cambios todavía a esa hora:** `CargarSaldoScreen`, `SaldoScreen`, `ResumenReservaScreen`, `MisReservasScreen`, `ArmarReservaScreen`, `FechaHoraScreen`, `SettingsScreen`, `MfaSetupScreen`, `HomeScreen`, `ClubProposalScreen`, `PartidosScreen`, `PanelRecintoScreen`, `AgendaRecintoScreen`, `TarifasScreen`, `AdministradoresScreen` y `flow-retorno`. Ahí está casi todo el grupo D (pago y saldo), que la auditoría pone primero.

**Revisar con cuidado:** C7. `ClubMatchCalendarScreen` manda `fechaPropuesta` a `ExploreClubs` y `ClubChallengeScreen` ya la recibe; confirmar que `ClubExplorer` la pase entre ambas.

## 4. Cómo seguir

1. Comprobar que la otra sesión paró y rehacer la sección 3 contra el `git diff` de ese momento.
2. Correr `npm run verify` antes de agregar nada, para saber de qué estado se parte.
3. Terminar los archivos a medias.
4. Seguir el orden de la auditoría: seguridad y dinero, salidas sin guardar, navegación, estados.
5. Actualizar este archivo después de cada avance.

## 5. Límites acordados con Vicente

- **Sin push** (decisión de Vicente, 2026-12-20): solo commits locales, con `npm run verify` en verde. Él revisa y sube (Vercel publica `main` solo).
- Sin aplicar migraciones, desplegar Edge Functions ni escribir en producción. Si algo lo necesita, se deja preparado y anotado aquí.
- Las decisiones de producto no se inventan: se anotan abajo.

## 6. Decisiones pendientes y notas

_(nada todavía)_

## 7. Avance de la segunda inspección

- 03:15 tres inspectores de sólo lectura (cuenta y social; partidos y clubes; reservas, saldo y recinto).
- 03:20 hecho (sin commit): 225 (+arnés) con `para_reserva_id`, C10 y lectura de invitaciones; botón de tarifas sin permiso; arneses 210/219/222/225 OK en local; carga local 200 usuarios antes/después de la 223 anotada en lanzamiento.md; `scripts/contenedorDeLaBase.mjs` (los scripts elegían la base de otro proyecto). Falta: informes de los 3 inspectores (scratchpad `903388477595/hallazgos-{N,P,R}.md`), corregir, verify, commit, informe.
- 03:35 226 (doble reserva R7/R10) probada en local. Inspectores N y R entregaron (13 R, 11 N); un agente corrige N, la sesión principal corrige R. P pendiente.
- 04:00 R1–R13 corregidos (R1/R9 en la 227, R7/R10/R11 en la 226; util `pagoConSaldo`). Arneses 179/184 en local (los 5 que fallan son datos acumulados de la base local, no de estos cambios). Agentes corrigiendo N1–N11 y P1–P20.
- 04:20 N1–N11 corregidos por el agente (sin probar en pantalla). Falta P, verify, commit e informe.

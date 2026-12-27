# Auditoría profunda (2026-12-25)

**212 problemas encontrados; al 2026-12-26 no queda ninguno por resolver** (el 187 y el 199 se dejan así por decisión de Vicente; lo corregido está marcado «ARREGLADO» o en la nota de los altos). Eran 21 altos, 87 medios y 104 bajos. No repiten los 100 del jugador casual, ya arreglados.

Cómo se encontraron: seis revisiones de código por zona, más un recorrido en la web contra la base local (registro, perfil, ajustes, publicar un partido, crear un club). Los de «Vistos en pantalla» se observaron en la app; del resto, la mayoría sale de leer el código y **conviene reproducir cada uno antes de arreglarlo**.

> **Actualización (2026-12-26):** los 21 de severidad alta (1, 2, 3, 32, 33, 59, 60, 61, 89, 90, 91, 124, 125, 126, 127, 128, 153, 154, 155, 181 y 182) están corregidos en el código. Las migraciones 241–249 quedaron aplicadas en producción: ver `docs/memoria/operacion/pendientes.md`.

## Los de severidad alta

- **1.** Eliges tu región en el primer uso y el Inicio no la usa
- **2.** Los Términos dicen que un club admite 26 integrantes y 3 administradores; el club gratis admite 15 y 2
- **3.** Quien no acepta los términos nuevos no puede eliminar su cuenta desde la app
- **32.** Si falla el guardado del perfil, se borra tu foto actual (y tu portada)
- **33.** "/importante" no le avisa a nadie, aunque la app promete que llega incluso en silencio
- **59.** «Tomar mi cupo» siempre falla si tienes otro partido a esa hora
- **60.** Un partido ya jugado se puede «mover» al futuro con la misma nómina
- **61.** El organizador puede quedar con dos partidos a la misma hora
- **89.** Nadie puede quitarle el rol de administrador a otro administrador
- **90.** Quien tiene permiso de editar el club no puede cambiar el escudo ni la portada
- **91.** El admin del club rival a veces no puede resolver las postulaciones: el aviso lo manda a 'Solo el organizador puede gestionar este partido'
- **124.** Un desafío ya jugado todavía se puede cancelar y se devuelve el pago
- **125.** No se puede bloquear la última hora de una cancha que cierra a las 24:00
- **126.** El dueño fija un precio «por hora» y se cobra por bloque
- **127.** La agenda del recinto dice «1 de 1 pagaron» cuando nadie ha pagado
- **128.** Al recinto no le llega ningún aviso de reserva nueva ni de cancelación
- **153.** En la web, los cuatro interruptores de Notificaciones no tienen ningún efecto y nada lo dice
- **154.** Al cambiar contraseña, correo o exportar datos, la confirmación aparece fuera de la vista
- **155.** Cambiar la contraseña desde Ajustes no cierra las otras sesiones
- **181.** Publicar partido: con esos valores hay que nombrar a 12 personas antes de poder publicar.
- **182.** Los niveles del partido (Recreativo/Amateur/Intermedio/Competitivo/Élite) no son los del perfil (Nivel A–D).

## Registro y primer uso (31)

### 1. [alta] Eliges tu región en el primer uso y el Inicio no la usa
- Dónde: src/screens/HomeScreen.js:111-131 (promesa en src/screens/LocationPermissionScreen.js:211-214)
- Cómo pasa: cuenta nueva, eliges región y comuna, no activas el GPS. `load()` llama `listOpenMatches` con `cerca: null` y sin región ni comuna: salen los próximos partidos de todo Chile bajo "Próximos partidos". La pantalla anterior prometió "Te mostramos primero los partidos, canchas y clubes de tu zona". (El n.º 11 ya arreglado cambió solo el título.)
- Debería: sin GPS, filtrar u ordenar por la región/comuna guardada.

### 2. [alta] Los Términos dicen que un club admite 26 integrantes y 3 administradores; el club gratis admite 15 y 2
- Dónde: src/data/legal.js:251 contra src/utils/clubLimits.js:24-25 (servidor: check_club_limits, migraciones 208/213)
- Cómo pasa: se lee al crear la cuenta; después el integrante 16 es rechazado. Premium admite 26 y 5 administradores, así que "3" no vale para ningún plan. Los Términos tampoco explican el plan Premium del club.
- Debería: decir los topes por plan y nombrar Premium.

### 3. [alta] Quien no acepta los términos nuevos no puede eliminar su cuenta desde la app
- Dónde: src/screens/TerminosActualizadosScreen.js:92-107, src/navigation/withTerminosVigentes.js:50-58 (instrucción en src/data/legal.js:338)
- Cómo pasa: la pantalla reemplaza las pestañas y solo ofrece "Aceptar y continuar" o "cerrar sesión". No hay camino a Ajustes, donde está "Eliminar cuenta". Hoy la ven todas las cuentas antiguas (versión 2026-12-25). En el teléfono la única salida es el correo.
- Debería: ofrecer "Eliminar mi cuenta" en esa pantalla.

## Media

### 4. [media] El tutorial promete avisar a jugadores cercanos y eso no existe — ARREGLADO (2026-12-26)
- Dónde: src/screens/TutorialScreen.js:160 (y botón de muestra "Invitar jugadores cerca", línea 62)
- Cómo pasa: "Avisamos a jugadores cerca hasta llenar el equipo". La lista de tipos de aviso (migración 214) no tiene ninguno de "partido nuevo cerca", ni hay disparador que lo mande.
- Debería: decir que el partido aparece en Partidos y que puedes compartirlo o invitar.

### 5. [media] El Inicio dice "Sin partidos en tu radio" mientras todavía está cargando — ARREGLADO (2026-12-26)
- Dónde: src/screens/HomeScreen.js:77,105,454-470
- Cómo pasa: `matches` parte en `[]`, `hayUbicacion` en `true` y no hay estado de carga. En cada arranque (y con red lenta, varios segundos) se ve el vacío con "Publicar partido" y el saludo "jugador".
- Debería: esqueleto o indicador hasta la primera respuesta.

### 6. [media] Con mala señal al entrar, te saltas "¿Dónde juegas?" durante toda la sesión — ARREGLADO (2026-12-26)
- Dónde: src/utils/routing.js:51, src/navigation/withAuthGuard.js:75-82
- Cómo pasa: cualquier error distinto de PGRST116 (también un corte de red) devuelve `true` = alta terminada. Splash manda al Inicio y la guarda además memoriza la cuenta en `altaVerificada`. El comentario de la guarda supone que un fallo devuelve `null`; nunca ocurre.
- Debería: devolver `null` si no se pudo saber y volver a preguntar.

### 7. [media] Con un enlace de club puedes unirte sin haber terminado el alta (sin edad ni términos) (latente en su caso principal) — ARREGLADO (2026-12-26)
- Dónde: src/navigation/AppNavigator.js:333, src/screens/UnirseClubScreen.js:49-66
- Cómo pasa: /unirse/... no pasa por withAuthGuard. Una sesión con el alta incompleta (cuenta de Google, o quien dejó a medias "¿Dónde juegas?") ve "Unirme al club" y `unirse_al_club_por_enlace` (migración 233) solo exige sesión. Recién después la guarda del club la manda al alta; un menor de 14 ya quedó dentro.
- Debería: mandar al alta antes de unirse.

### 8. [media] Si falla la lectura de tu edad, "¿Dónde juegas?" te deja entrar sin fecha ni casilla de términos (latente) — ARREGLADO (2026-12-26)
- Dónde: src/screens/LocationPermissionScreen.js:117-129 y 341-347
- Cómo pasa: con `pedirEdad = 'desconocida'` y el reintento también fallido, `faltaEdad` queda `false`: se registra la aceptación de términos que nunca se marcaron y se completa el alta. En pantalla dice "que aceptaste al crear tu cuenta".
- Debería: no dar el alta si no se pudo saber la edad.

### 9. [media] "Ubicación activada" aunque no se guardó — ARREGLADO (2026-12-26)
- Dónde: src/screens/LocationPermissionScreen.js:99-101
- Cómo pasa: `saveMyLocation` devuelve `{ error }` y no se revisa. Con la red caída se marca el visto verde; el Inicio después no tiene ubicación.
- Debería: mostrar el fallo y permitir reintentar.

### 10. [media] La Política de cookies asegura que antes de iniciar sesión o cerrar el aviso no se guarda nada, y sí se guarda — ARREGLADO (2026-12-26)
- Dónde: src/data/legal.js:164 y 173-182
- Cómo pasa: en web, abrir un enlace a un partido guarda `futfinder.destinoPendiente` en sessionStorage; crear la cuenta guarda `futfinder.datosParaVerificar` (correo y fecha de nacimiento) y `futfinder.rememberedAccount` antes de cualquier inicio de sesión (RegisterScreen.js:164,172). Las dos primeras claves tampoco están en la lista.
- Debería: listar las tres y quitar la frase absoluta (subir fecha y versión del aviso).

### 11. [media] La Política de privacidad no menciona que se guarda tu nombre y apellido — ARREGLADO (2026-12-26)
- Dónde: src/data/legal.js:65-75 (se guarda en src/screens/RegisterScreen.js:155, `user_metadata.nombre`)
- Cómo pasa: "Qué datos guardamos" nombra correo, teléfono, usuario, fecha de nacimiento, etc., pero no el nombre real que el registro exige.
- Debería: agregarlo (privado, solo para saludarte).

### 12. [media] Tu nombre y apellido se convierten en tu @usuario público sin avisarte — ARREGLADO (2026-12-26)
- Dónde: src/screens/RegisterScreen.js:151-155, src/utils/fechaNacimiento.js:84-94
- Cómo pasa: "Juan Pérez Soto" queda como @juan_perez_soto, visible para todos. El formulario no lo dice y Editar perfil afirma que el nombre "solo lo ves tú ... Los demás ven tu @username" (EditProfileScreen.js:615).
- Debería: mostrar y dejar editar el @usuario en el registro, o avisarlo.

### 13. [media] La cuenta "guardada" en Iniciar sesión puede mostrar el @ de otra persona — ARREGLADO (2026-12-26)
- Dónde: src/screens/RegisterScreen.js:164; el sufijo lo pone la migración 59
- Cómo pasa: si @juan_perez ya existe, el servidor te deja como @juan_perez2, pero el equipo guarda el @juan_perez sin sufijo. Al cerrar sesión, Login muestra "@juan_perez · GUARDADA". Solo se corrige si alguna vez entras por Login.
- Debería: guardar el usuario leído del perfil, después de verificar.

### 14. [media] La vista de un partido compartido no dice que tiene restricción de edad — ARREGLADO (2026-12-26)
- Dónde: src/screens/PartidoPublicoView.js:53,87-97 (partido_publico ya entrega `edad_min`/`edad_max`, migración 234)
- Cómo pasa: un partido para 18 a 30 se muestra como abierto con "Crear cuenta para unirme"; después del registro el servidor responde que la edad no calza (migración 182:180).
- Debería: mostrar el rango de edad en la vista pública.

### 15. [media] Cancelas o falla Google y vuelves a la bienvenida sin ningún mensaje (latente) — ARREGLADO (2026-12-26)
- Dónde: src/services/auth.js:126-134, src/screens/SplashScreen.js:149-158
- Cómo pasa: `signInWithOAuth` vuelve al origen con `?error=...` en la dirección; ningún archivo de src lee `error_description`. La persona ve la portada como si nada.
- Debería: leer el error al volver y explicarlo.

### 16. [baja] Desde un enlace, tocas "Inicia sesión" y te dicen "crea tu cuenta" — ARREGLADO (2026-12-26)
- Dónde: src/screens/RegisterScreen.js:297, src/screens/TutorialScreen.js:227 (`goLogin`), src/screens/LoginScreen.js:73,393
- Cómo pasa: partido compartido → "Crear cuenta" → "¿Ya tienes cuenta? Inicia sesión": falta `porEnlace: false`, y aparece "Te compartieron algo... crea tu cuenta".
- Debería: pasar `porEnlace: false`, como la vista pública.

### 17. [baja] Login de correo sin confirmar: el mensaje dice que enviamos un código y no se envía — ARREGLADO (2026-12-26)
- Dónde: src/screens/LoginScreen.js:217-235; src/services/authPolicy.js:210-218
- Cómo pasa: `performLogin` devuelve `error` y `needsVerification`; la pantalla mira primero el error y retorna, así que la rama que lleva a verificar es inalcanzable para ese caso.
- Debería: revisar `needsVerification` antes que el error.

### 18. [baja] "Te enviamos un código" aunque el envío haya fallado — ARREGLADO (2026-12-26)
- Dónde: src/screens/LoginScreen.js:109-114
- Cómo pasa: `resendOtp` no lanza, devuelve `{ error, esperar }` y se ignora; con límite de envíos o sin red, la pantalla de verificación dice que el código fue enviado.
- Debería: pasar el error y la espera a la verificación.

### 19. [baja] Recuperar contraseña: con "Demasiados intentos" no dice cuánto esperar — ARREGLADO (2026-12-26)
- Dónde: src/services/recuperacionPolicy.js:64-69, src/screens/RecuperarContrasenaScreen.js:155-160
- Cómo pasa: la verificación de cuenta sí muestra los segundos que faltan y ajusta el reloj; aquí solo sale el mensaje genérico y el botón queda activo.
- Debería: usar la misma cuenta regresiva.

### 20. [baja] Volver atrás en "Crea tu contraseña" cierra la sesión sin preguntar — ARREGLADO (2026-12-26)
- Dónde: src/screens/RecuperarContrasenaScreen.js:109-113
- Cómo pasa: con el correo ya verificado, un gesto de atrás cierra la sesión en silencio y la cuenta queda sin contraseña; el login posterior responde "incorrectos".
- Debería: confirmar antes de salir.

### 21. [baja] El tutorial muestra "MVPs" en el perfil de jugador, que no existe — ARREGLADO (2026-12-26)
- Dónde: src/screens/TutorialScreen.js:115 (contra src/components/player/PlayerStatsCard.js:28-32, donde se quitó)
- Debería: mostrar solo lo que el perfil tiene.

### 22. [baja] La tarjeta de partido del tutorial no se parece a la real — ARREGLADO (2026-12-26)
- Dónde: src/screens/TutorialScreen.js:35,39
- Cómo pasa: muestra "Nivel B" e "Inscribirme"; los partidos usan Recreativo/Amateur/Intermedio/Competitivo/Élite (matchRules.js:53) y el botón dice "Unirme al partido".
- Debería: usar las mismas palabras.

### 23. [baja] El tutorial muestra un rating de club "4.6 RAT" con abreviaturas que la app abandonó — ARREGLADO (2026-12-26)
- Dónde: src/screens/TutorialScreen.js:137-147
- Cómo pasa: V/E/D/RAT; el detalle del club ya no tiene ese rating (migración 199) y los rótulos se escriben completos (ClubStatsRow.js:18).
- Debería: actualizar la muestra.

### 24. [baja] El tutorial usa nombres de personas como ejemplo — ARREGLADO (2026-12-26)
- Dónde: src/screens/TutorialScreen.js:90-92,105
- Cómo pasa: @camila, @rodrigo, @javiera, @matias; la regla del proyecto es "@usuario" (la prueba solo revisa placeholders).
- Debería: usar @usuario o etiquetas neutras.

### 25. [baja] La casilla de términos aparece debajo del botón que la exige — ARREGLADO (2026-12-26)
- Dónde: src/screens/LocationPermissionScreen.js:314-339
- Cómo pasa: "Entrar a FutFinder" primero, después el error "Acepta los Términos..." y al final la casilla; en pantallas chicas queda fuera de vista.
- Debería: casilla encima del botón, como en Crear cuenta.

### 26. [baja] "Mantener mi sesión abierta" parece una casilla y no se puede tocar — ARREGLADO (2026-12-26)
- Dónde: src/screens/LoginScreen.js:488-497
- Debería: texto informativo sin forma de casilla, o quitarlo.

### 27. [baja] "Sin partidos en tu radio" sin decir cuál es el radio ni cómo ampliarlo — ARREGLADO (2026-12-26)
- Dónde: src/components/home/EmptyMatchesCard.js, src/screens/HomeScreen.js:122 (10 km por omisión)
- Cómo pasa: puede haber partidos a 12 km y solo se ofrece "Publicar partido".
- Debería: decir "en 10 km" y enlazar al radio.

### 28. [baja] A quien tiene verificación en dos pasos a medias se le ofrece "Crear cuenta" — ARREGLADO (2026-12-26)
- Dónde: src/navigation/withAuthGuard.js:147-150, src/screens/UnirseClubScreen.js:49-55 y 125
- Cómo pasa: sesión `aal1` cuenta como sin sesión; al abrir un partido o invitación ve el botón principal de crear cuenta en vez de "ingresa tu código".
- Debería: con `mfaPendiente`, llevar al paso del código.

### 29. [baja] Google: el saludo usa el @usuario en vez de tu nombre (latente) — ARREGLADO (2026-12-26)
- Dónde: src/utils/saludo.js (`user_metadata.nombre`)
- Cómo pasa: Google entrega `full_name`/`name`, nunca `nombre`.
- Debería: usar esos campos como respaldo.

### 30. [baja] La Política de privacidad no incluye a Google como proveedor de inicio de sesión (latente) — ARREGLADO (2026-12-26)
- Dónde: src/data/legal.js:99-116
- Cómo pasa: Google solo aparece por las notificaciones push.
- Debería: agregarlo antes de activar el botón.

### 31. [baja] En el navegador de Instagram o TikTok desaparece Google sin explicación (latente) — ARREGLADO (2026-12-26)
- Dónde: src/utils/useGoogleActivo.js
- Cómo pasa: quien creó su cuenta con Google ve solo correo y contraseña, y el error le sugiere "Crear cuenta".
- Debería: avisar "abre en tu navegador para entrar con Google".


## Perfil, amigos, chat y avisos (27)

### 32. [alta] Si falla el guardado del perfil, se borra tu foto actual (y tu portada)
- Dónde: src/utils/profileEdit.js:155 y 169-170; src/services/storage.js:278 y 399
- Cómo: con una foto ya puesta, elige otra y a la vez un @usuario tomado; Guardar. La foto nueva se sube a la misma ruta que la anterior (`<uid>/avatar.jpg`, con upsert) y, al fallar el update, la "limpieza" borra esa ruta. El perfil queda apuntando a un archivo que no existe. Igual si falla la subida de la portada después del avatar. Aunque no se borrara, la foto vieja ya quedó sobrescrita antes de confirmar.
- Debería: subir a un nombre único por versión y borrar el anterior solo tras guardar.

### 33. [alta] "/importante" no le avisa a nadie, aunque la app promete que llega incluso en silencio
- Dónde: src/screens/ChatDetailsScreen.js:289-290; src/utils/chatMeta.js:50; supabase/migrations/169_leer_y_silenciar_cierran_el_aviso.sql:185
- Cómo: un admin escribe "/importante Se suspende hoy". El único aviso de chat grupal sale de `chat_notify_mention_all`, que termina si `mention_all` es falso, y un mensaje /importante nunca lo lleva (solo se admite un comando por mensaje). No hay aviso ni push, con o sin silencio. Además la misma pantalla dice "Te avisamos sólo cuando alguien escribe /todos" (línea 199).
- Debería: que /importante genere aviso y push a los miembros del club, también a quienes silenciaron.

### 34. [media] "/todos" en el chat de un desafío no avisa a los capitanes — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/169_...sql:226 (`m.rol = 'admin'`); el chat incluye capitanes desde la 200
- Cómo: en un desafío, alguien escribe /todos ("Menciona a todos los participantes del chat"). Solo reciben aviso los administradores; capitanes y quienes tienen el permiso de chat, no.
- Debería: avisar a la misma gente que puede leer el hilo.

### 35. [media] Un partido cancelado aparece en tu perfil como "Confirmado" o "Sin verificar" — ARREGLADO (2026-12-26)
- Dónde: src/utils/playerMeta.js:228-241; src/services/profile.js:433-439
- Cómo: inscríbete y que el organizador cancele. La cancelación conserva la nómina como "inscrito" y el estado del partido se pide pero no se mira: sale "Confirmado" (luego "Sin verificar") y cuenta en PRÓXIMOS y PARTICIPACIONES.
- Debería: mostrar "Cancelado" y no contarlo como próximo ni como participación.

### 36. [media] Al organizador le queda "Sin verificar" el partido cuya asistencia él mismo confirmó — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/134_truescore_fase1.sql:1502-1507 (`a.id_jugador <> v_match.id_organizador`); src/utils/playerMeta.js:237-238
- Cómo: organiza, juega sin marcar GPS y confirma la asistencia de todos. Tu fila sigue "inscrito": en tu perfil dice "Sin verificar" y VERIFICADOS no sube.
- Debería: contar al organizador como presente al confirmar (o decir "Organizaste").

### 37. [media] Puedes ver "1 PRÓXIMO" con "0 PARTICIPACIONES" — ARREGLADO (2026-12-26)
- Dónde: src/services/profile.js:366 frente a 436
- Cómo: pide cupo en un partido con aprobación. PRÓXIMOS cuenta las solicitudes pendientes; PARTICIPACIONES las excluye. La lista de abajo también la muestra.
- Debería: que las dos cifras usen los mismos estados.

### 38. [media] Sin buena señal, el perfil dice que nunca has jugado — ARREGLADO (2026-12-26)
- Dónde: src/services/profile.js:335-337; src/screens/ProfileScreen.js:683-689
- Cómo: falla solo la consulta del historial. Devuelve lista vacía y se muestra "Aún no te has inscrito a partidos", o en un perfil ajeno "Este jugador todavía no ha jugado partidos".
- Debería: estado de error con Reintentar.

### 39. [media] Un fallo de carga se muestra como "no tienes fotos" o "Sin club" — ARREGLADO (2026-12-26)
- Dónde: src/screens/ProfileScreen.js:250 y 261-263
- Cómo: si falla la galería, tu perfil dice "Sube fotos desde hoy"; si falla `getMyClubs`, la ficha afirma "Sin club" (en perfil ajeno sí se distingue el error, en el propio no).
- Debería: mostrar "no pudimos cargar", igual que en el perfil ajeno.

### 40. [media] Editar perfil ignora errores y aparenta que no habías guardado nada — ARREGLADO (2026-12-26)
- Dónde: src/screens/EditProfileScreen.js:183 y 212
- Cómo: si falla la consulta de la fecha de nacimiento, vuelve a pedirla como si nunca la hubieras puesto; si falla la de fotos, dice "Aún no subes fotos" y "0 de 12".
- Debería: avisar que no se pudo cargar y no ofrecer el campo vacío.

### 41. [media] El mismo jugador tiene TrueScore 75 en su perfil y "N.A." en Amigos y en los detalles del chat — ARREGLADO (2026-12-26)
- Dónde: src/utils/chatMeta.js:871-877 (`trustLabel`), usado por src/components/chat/PersonRow.js:31
- Cómo: cuenta nueva (puntaje inicial, 0 asistencias), con TrueScore activo. El perfil muestra el número; las listas dicen "TrueScore N.A.".
- Debería: la misma regla que `trustDisplay`.

### 42. [media] "No se envió" sin decir por qué — ARREGLADO (2026-12-26)
- Dónde: src/screens/ChatThreadScreen.js:723-732
- Cómo: supera el límite de 60 mensajes por minuto, o te ponen en pausa o dejan de ser amigos con el chat abierto. El error se descarta y queda solo "Reintentar", que vuelve a fallar.
- Debería: mostrar el motivo y releer el acceso.

### 43. [media] Tocar el aviso emergente no lo marca como leído — ARREGLADO (2026-12-26)
- Dónde: src/components/NotificationToastHost.js:92-101
- Cómo: llega una solicitud o un aviso de partido, tocas el popup y vas al destino. La campana sigue contándolo y en Avisos queda sin leer (desde la bandeja y desde el push sí se marca).
- Debería: `markAsRead` al tocarlo.

### 44. [media] Tocar el aviso emergente de algo que ya no existe no hace nada — ARREGLADO (2026-12-26)
- Dónde: src/components/NotificationToastHost.js:97-98 (`onMissing` y `onUnresolved` vacíos)
- Cómo: el popup apunta a un club o partido borrado. El popup desaparece y no pasa nada.
- Debería: el mismo mensaje "Este club ya no existe" que usan la bandeja y el push.

### 45. [media] Rechaza fotos de más de 5 MB que la propia app iba a comprimir — ARREGLADO (2026-12-26)
- Dónde: src/utils/profileEdit.js:57-59; src/screens/EditProfileScreen.js:231, 250, 274
- Cómo: en la web, elige una foto de cámara de 7 MB (el tamaño informado es el del archivo original). "La imagen pesa más de 5 MB", aunque al subir se reduce a 1600 px.
- Debería: validar el peso después de redimensionar.

### 46. [baja] Tocar un aviso emergente puede apilar otra copia de la app sobre la actual — ARREGLADO (2026-12-26)
- Dónde: src/components/NotificationToastHost.js:96
- Cómo: desde una pantalla apilada, toca un popup que lleva a una pestaña (partido cancelado, invitación a club). Navega a "Main" sin `pop` (App.js:117 sí lo pone), así que "atrás" vuelve por pantallas viejas. No probado en ejecución.
- Debería: `pop: true` al ir a Main.

### 47. [baja] "/importante" fuera del chat del club responde mal o no responde — ARREGLADO (2026-12-26)
- Dónde: src/screens/ChatThreadScreen.js:754-760; src/services/messages.js:950-954
- Cómo: en un chat de partido dice que lo puede usar "un administrador del club" (ahí no existe); en un desafío, un admin ve "No se envió" sin explicación.
- Debería: "Los avisos /importante solo existen en el chat del club".

### 48. [baja] "Añadir" en tu galería te deja arriba del formulario de edición — ARREGLADO (2026-12-26)
- Dónde: src/screens/ProfileScreen.js:720 (`onAdd={goEdit}`)
- Cómo: toca "Añadir" en Mi galería: abre Editar perfil al principio; hay que bajar hasta el final. La celda se ofrece incluso con 12 fotos.
- Debería: abrir el selector o ir directo a la sección.

### 49. [baja] "Pendiente desde 3 d" / "Pendiente desde 14:32" — ARREGLADO (2026-12-26)
- Dónde: src/screens/FriendsScreen.js:296
- Cómo: mira una solicitud enviada; se reutiliza la etiqueta abreviada de la bandeja.
- Debería: "Enviada hace 3 días" / "Enviada hoy".

### 50. [baja] Al reportar a una persona, la confirmación habla de "quien lo publicó" — ARREGLADO (2026-12-26)
- Dónde: src/components/player/ReportPlayerSheet.js:195-196
- Cómo: reporta un perfil y llega al último paso (el subtítulo de la línea 103 ya distingue; este texto no).
- Debería: "No se le avisa quién lo envió".

### 51. [baja] Editar perfil promete "Nivel N.A." pero el perfil muestra "SIN NIVEL" — ARREGLADO (2026-12-26)
- Dónde: src/screens/EditProfileScreen.js:738; src/utils/playerMeta.js:87
- Cómo: deja el nivel sin elegir y mira tu perfil.
- Debería: citar el texto real.

### 52. [baja] El aviso agrupado de mensajes no sube en la bandeja — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/169_...sql:139-146
- Cómo: deja sin leer un aviso de DM de ayer y recibe otro mensaje: pasa a "te ha mandado 2 mensajes" pero conserva la fecha vieja y queda abajo, en "Ayer".
- Debería: actualizar también `created_at`.

### 53. [baja] Una biografía corta con varias líneas queda cortada sin "Ver más" — ARREGLADO (2026-12-26)
- Dónde: src/components/player/PlayerBioSection.js:44-48
- Cómo: escribe 5 líneas que sumen menos de 150 caracteres. Se muestran 3 y no aparece el botón.
- Debería: decidir por líneas renderizadas.

### 54. [baja] Sin ningún aviso, se lee "No tienes avisos pendientes en este filtro" — ARREGLADO (2026-12-26)
- Dónde: src/screens/NotificationsScreen.js:669
- Cómo: cuenta nueva, chip "Todos", sin haber filtrado nada.
- Debería: un texto de bandeja vacía para "Todos".

### 55. [baja] La pantalla se llama "Avisos" y los diálogos hablan de "notificaciones" — ARREGLADO (2026-12-26)
- Dónde: src/screens/NotificationsScreen.js:415 y 546
- Cómo: toca borrar todo en Avisos: "Borrar todas las notificaciones".
- Debería: "Borrar todos los avisos".

### 56. [baja] "No podrá escribirte": la persona bloqueada sigue escribiendo en chats de club y partido — ARREGLADO (2026-12-26)
- Dónde: src/screens/ProfileScreen.js:399 y 823; alcance declarado en src/services/blockedUsers.js:11-12
- Cómo: bloquea a un compañero de club; sus mensajes siguen apareciendo en el chat del club.
- Debería: decir "no podrá escribirte por mensaje directo".

### 57. [baja] Si quitas a un amigo y después lo bloqueas, el chat no dice que está bloqueado — ARREGLADO (2026-12-26)
- Dónde: src/services/messages.js, rama `dm` de `getThreadAccess` (línea ~660 en adelante)
- Cómo: sin fila de amistad, `bloquear_usuario` no crea ninguna y el hilo antiguo dice "Tienen que ser amigos para escribirse" en vez de "Bloqueaste a esta persona".
- Debería: consultar `isBlockedByMe` aunque no haya amistad.

### 58. [baja] El botón "GPS" del chat sigue ahí después de confirmar, y "Calificar" no aparece — ARREGLADO (2026-12-26)
- Dónde: src/screens/ChatThreadScreen.js:868-878 (no actualiza `context.miAsistencia`, cargado en 525-540)
- Cómo: al terminar el partido confirma con GPS desde la barra del chat. Sale el éxito, pero la barra no cambia hasta salir y volver a entrar.
- Debería: recargar mi asistencia tras confirmar.


## Partidos (30)

### 59. [alta] «Tomar mi cupo» siempre falla si tienes otro partido a esa hora
- `src/screens/MatchDetailScreen.js:822` (botón en `:1677`)
- Cómo: estás en la lista de espera, se libera tu cupo y tienes otro partido a la misma hora. «Tomar mi cupo» llama directo a unirse, sin ofrecer el cambio que sí ofrecen «Unirme» y «Solicitar»; el servidor lo rechaza por choque de horario. El turno corre y se pierde.
- Debería: pasar por `pedirCambio` igual que los otros botones.

### 60. [alta] Un partido ya jugado se puede «mover» al futuro con la misma nómina
- `src/screens/EditMatchScreen.js:273`, `src/screens/ManageMatchScreen.js:616`
- Cómo: como organizador, en un partido terminado sin asistencia confirmada, «Editar partido» (solo se apaga si está cancelado), pones una fecha futura y guardas. La base no lo impide (el control de hora es solo al crear). El partido vuelve a la lista, los inscritos siguen adentro y después se les puede marcar ausentes; el organizador además esquiva el plazo de confirmación.
- Debería: un partido que ya terminó no debería aceptar cambio de fecha ni hora.

### 61. [alta] El organizador puede quedar con dos partidos a la misma hora
- `supabase/migrations/182_asientos_de_partido.sql:169`, `123_mover_el_partido_avisa_y_mira_la_agenda.sql:171`
- Cómo: publicas dos partidos el mismo día y hora, o mueves el tuyo encima de otro donde estás inscrito. Las reglas de agenda saltan al organizador y Publicar no lo revisa. Se publica sin aviso; a uno de los dos grupos lo dejan plantado.
- Debería: avisar o impedir el choque también al organizador.

### 62. [media] El aviso «Los cupos están tomados» nunca aparece — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1049`
- Cómo: un partido lleno queda en estado `lleno`, pero el aviso exige `abierto`. Nunca se muestra la explicación de la lista de espera.
- Debería: mostrarse cuando no quedan cupos, en `abierto` o `lleno` (y decir el total igual que el contador, no «13» junto a «14/14»).

### 63. [media] «Te guardaron un asiento» en un partido que ya empezó — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:460` y `:986`
- Cómo: abres el link de invitación con el partido en curso. Ofrece «Tomar mi asiento» y el servidor responde que el partido ya no recibe jugadores.
- Debería: no ofrecer el asiento desde la hora de inicio.

### 64. [media] «Ya tienes un partido a esta hora» en partidos terminados o cancelados — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1059`
- Cómo: abres un partido cancelado o ya jugado que se cruza con uno tuyo. Sale el aviso diciendo que para entrar tendrías que salirte del otro.
- Debería: ocultarlo si no se puede entrar.

### 65. [media] «El organizador revisa cada solicitud» en partidos en curso o pasados — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1039`
- Cómo: partido con aprobación manual que quedó en `abierto` y ya empezó o terminó. Sigue prometiendo que te avisarán.
- Debería: ocultarlo desde la hora de inicio.

### 66. [media] Sigue pidiendo registrar la asistencia cuando ya está hecha o vencida — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1032` y `:1582`
- Cómo: organizador, partido terminado hace días o ya confirmado: «tienes hasta 24 h» y botón «Registrar quién asistió» siguen ahí. El 24 está fijo arriba aunque abajo el plazo puede ser otro (72 h sin TrueScore).
- Debería: decir «ya la registraste» o «se venció el plazo», con un solo número.

### 67. [media] Puedes «salirte» de un partido que se está jugando — ARREGLADO (2026-12-26)
- `supabase/migrations/182_asientos_de_partido.sql:243`, `src/services/matchRules.js` (`getCtaState`, `estadoDeMiCupo`)
- Cómo: ya empezó y estás inscrito: sigue «Salir del partido», con «Falta menos de 2 h», resta puntos y anuncia «vuelve a haber un cupo» que nadie puede tomar.
- Debería: desde el inicio no ofrecer salirse (la asistencia la resuelve el organizador).

### 68. [media] «Descartar» dice que no se guardó nada, pero la portada ya cambió — ARREGLADO (2026-12-26)
- `src/screens/EditMatchScreen.js:438` y `:1016`
- Cómo: en Editar subes otra portada y después descartas (o solo cambias la portada: el pie dice «Todavía no has cambiado nada»). La foto quedó guardada.
- Debería: guardar la portada con «Guardar cambios», o decir que se aplica al tiro.

### 69. [media] Gestionar dice «1 en el plantel» y abajo «13/14 confirmados» — ARREGLADO (2026-12-26)
- `src/screens/ManageMatchScreen.js:606`
- Cómo: partido con invitados por nombre o asientos reservados. El resumen de arriba solo cuenta cuentas; la lista de asientos cuenta todos.
- Debería: usar el mismo contador en ambos.

### 70. [media] «Mi cupo» no cuenta a los invitados del equipo — ARREGLADO (2026-12-26)
- `src/screens/MatchSpotScreen.js:356`
- Cómo: mismo caso. Dice «2 en el plantel» y el «+N» de libres no suma al total.
- Debería: mostrar el contador «10/14».

### 71. [media] El organizador ve «libre» un cupo guardado para la lista de espera — ARREGLADO (2026-12-26)
- `src/screens/ManageMatchScreen.js:768`
- Cómo: se libera un cupo con gente en espera. Gestionar no pasa `guardados` a los asientos: lo muestra libre con botones, y al usarlos responde «No quedan asientos libres. Sube el total o libera un asiento».
- Debería: marcarlo «En espera», como en el detalle.

### 72. [media] El reclamo por ausencia se muestra como si fuera por atraso — ARREGLADO (2026-12-26)
- `src/components/partidos/ReclamosDelPartido.js:65` y `:75`
- Cómo: un compañero reclama que sí fue (lo marcaron ausente). La tarjeta dice «dice que sí estuvo a tiempo» y el botón «Sí, estuvo a tiempo»; el aviso push sí distingue. Confirmas algo que quizá no es cierto.
- Debería: texto y botón según sea atraso o ausencia.

### 73. [media] «Aceptar» sigue activo en partidos que ya empezaron — ARREGLADO (2026-12-26)
- `src/screens/ManageMatchScreen.js:723`
- Cómo: solicitud sin responder y el partido pasó. Sigue «Por revisar» con «Aceptar»; al tocar, error «El partido ya empezó».
- Debería: cerrar las solicitudes y decir que quedaron sin respuesta.

### 74. [media] «Más cercanos» solo ordena los primeros 50 por hora — ARREGLADO (2026-12-26)
- `src/screens/PartidosScreen.js:829`, `src/services/matches.js:603`
- Cómo: más de 50 partidos y sin filtro de distancia. Uno a 500 m dentro de una semana no está; con «Ver más» la lista se reordena entera.
- Debería: traer por cercanía, o decir «Próximos» hasta tener todo.

### 75. [media] Buscar en el mapa se pierde al deslizar para actualizar — ARREGLADO (2026-12-26)
- `src/screens/PartidosScreen.js:689` (`load` borra la zona, `:283`)
- Cómo: «Buscar en esta zona» y luego deslizas para actualizar (o cambias un filtro): vuelve la búsqueda por región, mientras que al volver de otra pantalla sí se conserva la zona.
- Debería: actualizar la misma zona.

### 76. [baja] «Partidos abiertos cerca de ti» muestra todo Chile — ARREGLADO (2026-12-26)
- `src/screens/PartidosScreen.js:610`
- Cómo: con ubicación, sin región ni distancia elegidas, no hay recorte.
- Debería: decir «Todo Chile, los más cercanos primero».

### 77. [baja] Partidos de clubes muestran requisitos que no corren — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1436`
- Cómo: detalle de un partido entre clubes: puntaje mínimo, «cualquiera puede unirse», regla de salida con descuento y confirmación de asistencia, aunque la nómina se gestiona por club.
- Debería: ocultar lo que no aplica.

### 78. [baja] El número prometido en la lista de espera puede no ser el tuyo — ARREGLADO (2026-12-26)
- `src/screens/MatchDetailScreen.js:1743` y `:1911`
- Cómo: con prioridad «Muy confiable», «Anotarme como número 3» puede terminar en otro puesto, o empujarte hacia atrás después.
- Debería: no prometer número, o avisar que hay prioridad.

### 79. [baja] Confirmar con GPS y salirte deja la asistencia sumada — ARREGLADO (2026-12-26)
- `supabase/migrations/182_asientos_de_partido.sql:243`
- Cómo: confirmas 30 min antes y te sales: se borra la inscripción y «confirmados con GPS» no baja.
- Debería: descontarla, o no permitir salir después de confirmar.

### 80. [baja] El servidor deja inscribirse o pedir cupo después de la hora — ARREGLADO (2026-12-26)
- Baja (la app lo oculta con el reloj del teléfono). `supabase/migrations/105_el_turno_de_la_lista_de_espera.sql:252`, `128_los_avisos_automaticos_miran_el_estado.sql:391`
- Cómo: con el reloj del teléfono atrasado, o una pantalla vieja, `join_match` y `request_join` aceptan un partido ya empezado.
- Debería: rechazar si `hora <= now()`.

### 81. [baja] Compartir un partido cancelado manda una invitación normal — ARREGLADO (2026-12-26)
- `src/components/partidos/ShareSheet.js:39`
- Cómo: compartes desde un partido cancelado o jugado: el texto lleva fecha, cupos y cuota, sin decir que no se juega.
- Debería: esconder Compartir o decirlo en el texto.

### 82. [baja] Los jugadores salen dos veces en la pestaña Confirmados — ARREGLADO (2026-12-26)
- `src/screens/ManageMatchScreen.js:767` y `:801`
- Cómo: la lista de asientos ya trae a los con cuenta y debajo se repiten en otra tarjeta.
- Debería: una sola lista con sus acciones.

### 83. [baja] Las «Sugerencias» de la búsqueda vacía no se pueden tocar — ARREGLADO (2026-12-26)
- `src/components/partidos/StateViews.js:143`
- Cómo: sin resultados aparece «Ampliar a 10 km · 3 partidos» como fila; tocarla no hace nada. El texto fijo además aconseja distancia o día aunque el filtro sea otro.
- Debería: que aplique el filtro.

### 84. [baja] Calificar dice que solo vale la confirmación por GPS — ARREGLADO (2026-12-26)
- `src/screens/RateMatchScreen.js:408`
- Cómo: con TrueScore, la marca del organizador también habilita; el texto vacío dice que solo por GPS.
- Debería: «compañeros con asistencia confirmada».

### 85. [baja] La portada del partido no se ve en el detalle — ARREGLADO (2026-12-26)
- `src/screens/EditMatchScreen.js:592`
- Cómo: dice «Visible para los inscritos»; el inscrito abre el partido y no hay foto (solo aparece en la vista previa del Inicio y en la lista de chats).
- Debería: mostrarla en el detalle.

### 86. [baja] «Te guardaron un asiento» con cualquier link, aunque ya no queden — ARREGLADO (2026-12-26)
- `src/screens/PartidoPublicoView.js:95`
- Cómo: sin cuenta, un `?inv=` gastado o inventado igual lo promete; después de registrarte dice que no quedan.
- Debería: validar el token o usar un texto condicional.

### 87. [baja] «Lleva en efectivo» no calza con el resto — ARREGLADO (2026-12-26)
- `src/screens/MatchSpotScreen.js:348`
- Cómo: el resto dice que la cuota se acuerda con el organizador; aquí se exige efectivo.
- Debería: «Cuota (se acuerda con el organizador)».

### 88. [baja] Se puede filtrar y pedir edades bajo la mínima de la app — ARREGLADO (2026-12-26)
- `src/screens/PartidosScreen.js:106`, `src/services/matchRules.js:302`
- Cómo: el filtro de jugadores ofrece «12–17» y un partido admite mínimo 12, pero la cuenta se crea desde los 14.
- Debería: partir en 14.


## Clubes (35)

### 89. [alta] Nadie puede quitarle el rol de administrador a otro administrador
- Archivo: src/screens/PermisosClubScreen.js:593 (y :571)
- Cómo se reproduce y qué pasa: En un club Premium con 2 o más admins, abrir Permisos y tocar a otro admin. El texto dice 'primero cámbiale el rol', pero los botones de rol están deshabilitados para un admin y en Integrantes no existe la opción. Solo ese admin puede irse o ceder.
- Qué debería pasar: Permitir quitar la administración (con confirmación y sin dejar el club sin admin), o no prometerlo.

### 90. [alta] Quien tiene permiso de editar el club no puede cambiar el escudo ni la portada
- Archivo: src/screens/EditClubScreen.js:243; supabase/migrations/17 y 177 (políticas de Storage de club-logos solo admin)
- Cómo se reproduce y qué pasa: Delegar 'editar club' a un capitán; este cambia el logo y guarda. Storage rechaza la subida y el guardado completo falla, aunque la base sí le deja actualizar el club.
- Qué debería pasar: Las políticas de Storage deben mirar el permiso editClub, igual que clubs_update.

### 91. [alta] El admin del club rival a veces no puede resolver las postulaciones: el aviso lo manda a 'Solo el organizador puede gestionar este partido'
- Archivo: src/utils/notificationTargets.js:46; src/screens/ManageMatchScreen.js:527; supabase/migrations/45_inscripcion_por_club.sql:307
- Cómo se reproduce y qué pasa: Partido de clubes por selección del admin: un jugador se postula, los admins de su club reciben join_request y al tocarlo abren ManageMatch; si no son el organizador ven el bloqueo. La confirmación vive en la nómina del club.
- Qué debería pasar: El aviso de un partido de clubes debe abrir ClubMatchRoster.

### 92. [media] Si fallan las consultas, el admin ve 'Sólo un administrador del club puede gestionar los permisos' — ARREGLADO (2026-12-26)
- Archivo: src/screens/PermisosClubScreen.js:156
- Cómo se reproduce y qué pasa: Abrir Permisos con mala señal. cargar() ignora los errores: sin lista de miembros se concluye que no es admin; si falla la lectura de permisos, todos los interruptores salen apagados como si fuera real.
- Qué debería pasar: Mostrar error con 'Reintentar'.

### 93. [media] La tarea 'Sanción vigente' lleva a una ficha del club que no dice nada de la sanción — ARREGLADO (2026-12-26)
- Archivo: src/utils/clubsHomeTasks.js:491
- Cómo se reproduce y qué pasa: Club sancionado: tocar 'Revisar'. ClubDetail no muestra motivo, plazo ni apelación.
- Qué debería pasar: La ficha o una vista propia debe explicar la sanción, hasta cuándo dura y qué hacer.

### 94. [media] A quien tiene permiso para responder desafíos se le dice 'responde un admin' — ARREGLADO (2026-12-26)
- Archivo: src/utils/clubsHomeTasks.js:227 y contexts/ClubsHomeContext.js:489
- Cómo se reproduce y qué pasa: Capitán con 'responder desafíos' delegado: la tarea del desafío muestra 'Ver' y 'responde un admin', aunque puede responder.
- Qué debería pasar: Pasar el permiso answerChallenge a las tareas.

### 95. [media] Con 3 clubes no se puede rechazar una invitación desde la ficha del club — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubDetailScreen.js:530
- Cómo se reproduce y qué pasa: Tener 3 clubes y ser invitado a un cuarto: la ficha esconde Aceptar y también Rechazar, sin explicar (o sin ningún bloque).
- Qué debería pasar: Mostrar siempre Rechazar y explicar por qué no se puede aceptar.

### 96. [media] En Explorar, con 3 clubes las invitaciones desaparecen — ARREGLADO (2026-12-26)
- Archivo: src/components/club/ClubExplorer.js:210
- Cómo se reproduce y qué pasa: Con 3 clubes y una invitación pendiente, Explorar vacía la lista de invitaciones.
- Qué debería pasar: Mostrarlas con 'Rechazar' disponible.

### 97. [media] Al expulsar a alguien, los admins reciben 'abandonó el club' y el expulsado no recibe nada — ARREGLADO (2026-12-26)
- Archivo: supabase/migrations/14_notificaciones_miembros_club.sql:65
- Cómo se reproduce y qué pasa: Quitar a un integrante: el disparador corre en cualquier DELETE; avisa '👋 X abandonó...' incluso a otros admins y el afectado no se entera.
- Qué debería pasar: Distinguir salida de expulsión y avisar al expulsado.

### 98. [media] Una persona expulsada puede volver a entrar con el mismo enlace — ARREGLADO (2026-12-26)
- Archivo: supabase/migrations/233 (unirse_al_club_por_enlace)
- Cómo se reproduce y qué pasa: Expulsar a quien entró por enlace y que lo abra otra vez: entra de nuevo; no hay bloqueo ni rotación.
- Qué debería pasar: Bloquear a expulsados o renovar el enlace al expulsar (y avisarlo).

### 99. [media] 'Ver todo' y 'Ver N pendientes más' llevan a Avisos, donde esos pendientes no están — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubsScreen.js:546 y :577
- Cómo se reproduce y qué pasa: Con más de 4 tareas (nómina, sanción, solicitud) tocar 'Ver 2 pendientes más': abre la bandeja de avisos; las tareas calculadas no aparecen y no hay forma de llegar a ellas.
- Qué debería pasar: Desplegar el resto de las tareas en la misma pantalla.

### 100. [media] El que debe dinero pierde acceso a los cobros al salir del club, pero le siguen llegando recordatorios — ARREGLADO (2026-12-26)
- Archivo: supabase/migrations/225:47; src/screens/ClubCobrosScreen.js:73
- Cómo se reproduce y qué pasa: Jugador con deuda sale del club: 'No eres integrante de este club'; quien pagó aún puede mandarle 'Le debes...'. Si sale quien pagó, pierde sus cobros.
- Qué debería pasar: Permitir ver las deudas propias aunque ya no sea integrante.

### 101. [media] Explorar clubes solo llega a 30 y las regiones/comunas del filtro salen solo de esos 30 — ARREGLADO (2026-12-26)
- Archivo: src/services/clubs.js:379; src/components/club/ClubExplorer.js:301
- Cómo se reproduce y qué pasa: Con más de 30 clubes no hay 'ver más' y una comuna con clubes antiguos no aparece en el filtro.
- Qué debería pasar: Paginar y sacar las opciones de todo el catálogo.

### 102. [media] El tablero de desafíos abiertos filtra solo entre las 20 publicaciones más nuevas — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubChallengesScreen.js:297
- Cómo se reproduce y qué pasa: Con más de 20 publicaciones, filtrar por comuna o formato puede decir que no hay nada aunque existan más antiguas.
- Qué debería pasar: Filtrar en el servidor o paginar.

### 103. [media] Editar el club permite dejarlo sin comuna — ARREGLADO (2026-12-26)
- Archivo: src/screens/EditClubScreen.js:535 (y :561)
- Cómo se reproduce y qué pasa: Cambiar la región borra la comuna y deja guardar; dice 'opcional' aunque al crear es obligatorio. El club queda fuera de filtros y distancias.
- Qué debería pasar: Exigir región y comuna como al crear.

### 104. [media] El desafío directo no lleva formato de juego — ARREGLADO (2026-12-26)
- Archivo: src/services/clubChallenges.js (createChallenge)
- Cómo se reproduce y qué pasa: Desafiar desde la ficha del rival: el formulario no pide fútbol 5/7/11, a diferencia del tablero; el rival responde sin saberlo.
- Qué debería pasar: Pedir y mostrar el formato.

### 105. [baja] Se ofrece 'Unirme' en Explorar aunque ya tengas 3 clubes — ARREGLADO (2026-12-26)
- Archivo: src/components/club/ClubExplorer.js:516
- Cómo se reproduce y qué pasa: Con 3 clubes el botón sigue y solo falla al tocarlo.
- Qué debería pasar: Ocultarlo o explicar el tope.

### 106. [baja] La pantalla del enlace ofrece 'Unirme al club' aunque esté lleno o ya tengas 3 — ARREGLADO (2026-12-26)
- Archivo: src/screens/UnirseClubScreen.js:125
- Cómo se reproduce y qué pasa: El error aparece solo después de tocar (y de registrarse, si es nuevo).
- Qué debería pasar: Avisarlo antes.

### 107. [baja] Se puede invitar gente con el club lleno — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubInviteScreen.js:172
- Cómo se reproduce y qué pasa: Invitar con el cupo completo: dice 'Invitación enviada' y el invitado recibe el error al aceptar.
- Qué debería pasar: Advertir o bloquear antes de invitar.

### 108. [baja] A integrantes en pausa se les ofrece 'Hacer administrador' y 'Nombrar capitán' — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubMembersScreen.js:940
- Cómo se reproduce y qué pasa: Elegirlo termina en 'Esa persona está en pausa en el club'.
- Qué debería pasar: No ofrecer esas acciones a quien está en pausa.

### 109. [baja] El mensaje de tope dice 'máximo de 3 administradores' y el límite es 2 o 5 — ARREGLADO (2026-12-26)
- Archivo: src/services/clubs.js:963 (y :982)
- Cómo se reproduce y qué pasa: Cuando el servidor rechaza el ascenso aparece una cifra que no corresponde a ningún plan.
- Qué debería pasar: Usar el límite real del plan.

### 110. [baja] Errores que piden aplicar migraciones a los usuarios — ARREGLADO (2026-12-26)
- Archivo: src/services/clubs.js:1076; src/screens/EditClubScreen.js:271
- Cómo se reproduce y qué pasa: Ante un fallo del servidor se lee 'Aplica la migración 12 en Supabase' o 'Falta aplicar la migración del tema'.
- Qué debería pasar: Mensaje genérico en español para el usuario.

### 111. [baja] Editar club dice 'Solo administradores' aunque se puede delegar — ARREGLADO (2026-12-26)
- Archivo: src/screens/EditClubScreen.js:297
- Cómo se reproduce y qué pasa: Un capitán con permiso lee que solo administradores pueden.
- Qué debería pasar: Texto acorde al permiso.

### 112. [baja] La categoría del club no se puede quitar — ARREGLADO (2026-12-26)
- Archivo: src/screens/EditClubScreen.js:623
- Cómo se reproduce y qué pasa: Elegida una categoría, no hay 'sin categoría' ni se desmarca.
- Qué debería pasar: Permitir dejarla vacía.

### 113. [baja] No hay forma directa de eliminar un club con integrantes — ARREGLADO (2026-12-26)
- Archivo: src/services/clubs.js:1089; src/screens/ClubMembersScreen.js:322
- Cómo se reproduce y qué pasa: deleteClub no lo usa ninguna pantalla; hay que expulsar uno por uno y salir.
- Qué debería pasar: Ofrecer 'Eliminar club' con confirmación fuerte.

### 114. [baja] El último admin no se entera de que puede ceder la administración — ARREGLADO (2026-12-26)
- Archivo: src/services/clubs.js:926
- Cómo se reproduce y qué pasa: El mensaje solo habla de expulsar a los miembros o nombrar otro admin; en plan gratis, con el cupo lleno, hay que 'ceder'.
- Qué debería pasar: Mencionar 'ceder la administración'.

### 115. [baja] Cancelar la solicitud de ingreso no pide confirmación ni se ve resultado — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubMembersScreen.js:240
- Cómo se reproduce y qué pasa: Un toque la cancela al instante, a diferencia de las demás acciones; el error sale con título 'Error'.
- Qué debería pasar: Confirmar y avisar el resultado.

### 116. [baja] La misma acción se llama 'Quitar del club' y luego 'Expulsar' — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubMembersScreen.js:487
- Cómo se reproduce y qué pasa: El menú dice 'Quitar del club' y el diálogo '¿Expulsar a ...?' / 'No se pudo expulsar'.
- Qué debería pasar: Un solo término.

### 117. [baja] Premium vencido en gracia se muestra como 'Tu club es Premium' y debajo 'Premium vencido' — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubPremiumScreen.js:192; src/utils/premiumClub.js:84
- Cómo se reproduce y qué pasa: Durante los 7 días de gracia se leen ambos y no hay llamado claro a renovar.
- Qué debería pasar: Título propio para la gracia con botón de renovar.

### 118. [baja] En desafíos abiertos la distancia dice 'de ti' pero es entre los clubes — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubChallengesScreen.js:996
- Cómo se reproduce y qué pasa: La cifra se calcula desde la comuna de tu club, no desde donde estás.
- Qué debería pasar: Decir 'de tu club'.

### 119. [baja] El contador 'N clubes buscando' cuenta publicaciones, no clubes — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubChallengesScreen.js:822
- Cómo se reproduce y qué pasa: Un club con dos publicaciones cuenta como dos; además se corta en 20.
- Qué debería pasar: Contar clubes únicos o decir 'publicaciones'.

### 120. [baja] El chat del desafío dice que lo ven administradores y capitanes — ARREGLADO (2026-12-26)
- Archivo: src/screens/ChatThreadScreen.js:2368
- Cómo se reproduce y qué pasa: Quién lo ve depende del permiso 'chatClubs', que se puede quitar a capitanes o dar a jugadores.
- Qué debería pasar: Decir 'quienes tengan permiso de chat en los dos clubes'.

### 121. [baja] Borrar una foto puede dejar un cuadro roto en la galería — ARREGLADO (2026-12-26)
- Archivo: src/services/clubGallery.js:108
- Cómo se reproduce y qué pasa: Se borra primero el archivo y después la fila; si falla lo segundo queda la foto rota.
- Qué debería pasar: Borrar primero la fila.

### 122. [baja] Al subir varias fotos, el primer fallo abandona las demás — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubGalleryScreen.js:138
- Cómo se reproduce y qué pasa: Una foto inválida a mitad del lote detiene las siguientes, que habrían subido bien.
- Qué debería pasar: Seguir con el resto e informar cuántas fallaron.

### 123. [baja] Compartir un club manda un enlace que pide cuenta para verlo — ARREGLADO (2026-12-26)
- Archivo: src/screens/ClubDetailScreen.js:370
- Cómo se reproduce y qué pasa: Quien recibe /clubes/{id} sin sesión no ve el club.
- Qué debería pasar: Vista pública mínima o avisarlo en el mensaje.


## Reservas, saldo y recintos (29)

### 124. [alta] Un desafío ya jugado todavía se puede cancelar y se devuelve el pago
- Dónde: supabase/migrations/101_responder_la_cancelacion_del_desafio.sql:68; supabase/migrations/214_cobrar_al_unirse.sql:799; src/utils/misReservas.js:193; src/screens/MisReservasScreen.js:271
- Cómo: un capitán pide cancelar más de 12 horas antes y el otro no responde. El partido se juega (la reserva sigue 'confirmada'). En «Antes» de Mis reservas sigue la tarjeta «El otro club quiere cancelar»; al aceptar, no hay control de hora, se devuelve a los dos capitanes y el recinto pierde el cobro.
- Debería: la solicitud vence 12 horas antes del partido, en el servidor y en la pantalla.

### 125. [alta] No se puede bloquear la última hora de una cancha que cierra a las 24:00
- Dónde: src/utils/recintoPantallas.js:307; src/screens/OcuparHorarioScreen.js:86 y :177; supabase/migrations/69_hora_ocupada_por_fuera.sql:106
- Cómo: horario hasta las 00:00, elegir 23:00 a 00:00 (o cualquier rango que termine a medianoche). El término vale menos que el inicio, no hay bloques y el botón queda apagado con «Elige un rango que tenga al menos un bloque adentro». El servidor también rechazaría el rango.
- Debería: tratar 00:00 como término igual a 24:00, como ya hace slot_bloqueado.

### 126. [alta] El dueño fija un precio «por hora» y se cobra por bloque
- Dónde: src/screens/CanchaScreen.js:285 y :294; src/screens/TarifasScreen.js:321 y :577; src/utils/filtrosReservas.js (etiquetaPrecio, «la hora»)
- Cómo: cancha con bloques de 90 (o 30) minutos, precio «por hora» $30.000. crear_reserva cobra precio_de_bloque tal cual, sin multiplicar por la duración: 90 minutos salen $30.000 y 30 minutos también. Al jugador y en Canchas se le muestra «/90 min».
- Debería: rotular «precio por bloque de N minutos» (o prorratear por duración).

### 127. [alta] La agenda del recinto dice «1 de 1 pagaron» cuando nadie ha pagado
- Dónde: supabase/migrations/69_hora_ocupada_por_fuera.sql:324 y :326; supabase/migrations/230_no_se_reserva_en_un_recinto_despublicado.sql:209; src/utils/recintoAgenda.js:136; src/screens/AgendaRecintoScreen.js:180; src/screens/ReservaRecintoScreen.js:204
- Cómo: crear una reserva dividida entre 10 y no pagar ni invitar. El organizador se inserta como 'aceptado', así que el recinto lee «1 de 1 pagaron». El total cuenta invitados (también los que rechazaron), no los cupos de la reserva.
- Debería: contar partes realmente autorizadas sobre n_jugadores (o 2 capitanes).

### 128. [alta] Al recinto no le llega ningún aviso de reserva nueva ni de cancelación
- Dónde: supabase/migrations/228_no_se_confirma_una_cancha_apagada.sql:245 (aviso de confirmación); supabase/migrations/214_cobrar_al_unirse.sql:847 (aviso de cancelación)
- Cómo: un jugador paga o cancela. Los avisos van solo a jugadores; ninguna función ni Edge Function notifica a complejo_admins (su único aviso es «Ahora administras un recinto»). El dueño se entera solo si abre la agenda.
- Debería: avisar a dueño y administradores al confirmarse y al cancelarse.

### 129. [media] La reserva entre capitanes aparece como «Pago único» en el recinto — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReservaRecintoScreen.js:204-207
- Cómo: abrir en el panel una reserva 'capitanes': solo la modalidad 'jugadores' se trata como dividida, el resto dice «Pago único con balance FutFinder».
- Debería: decir que se divide entre los dos capitanes y cuántos pagaron.

### 130. [media] El recinto ve nombre y teléfono antes de que la reserva se confirme, y el texto dice lo contrario — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/67_contacto_de_la_reserva.sql:125; src/screens/AgendaRecintoScreen.js:207; src/screens/ReservaRecintoScreen.js:161
- Cómo: contacto_visible solo excluye canceladas, así que una reserva 'armando' sin pagar entrega el contacto. Las pantallas prometen que «se muestran cuando la reserva quede confirmada».
- Debería: entregar el contacto solo en confirmadas.

### 131. [media] La vista previa de tarifas usa las horas del lunes para cualquier tarifa — ARREGLADO (2026-12-26)
- Dónde: src/screens/TarifasScreen.js:94-101, :251
- Cómo: horario de lunes 18:00-23:00 y sábado 09:00-23:00, crear tarifa de sábado en la mañana. «Cómo queda el día» y los bloques de cada tarifa salen del primer día con horario (lunes), sin decir cuál.
- Debería: previsualizar con el día de la tarifa y nombrarlo.

### 132. [media] Las reservas pagadas desaparecen del calendario al acortar o borrar un horario — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/71_tipo_de_bloqueo_en_el_calendario.sql:25; src/screens/CalendarioCanchaScreen.js:193; src/screens/HorariosScreen.js:90
- Cómo: con una reserva confirmada, quitar ese horario (la app avisa «Las reservas ya hechas se mantienen»). El calendario solo dibuja bloques generados por el horario y muestra «Cerrado este día».
- Debería: mostrar siempre las reservas confirmadas, aunque queden fuera del horario.

### 133. [media] Una reserva vencida no explica nada al grupo — ARREGLADO (2026-12-26)
- Dónde: src/screens/ArmarReservaScreen.js:281
- Cómo: pasa la hora sin completar el pago (estado 'vencida') y alguien abre el grupo desde un aviso. El mensaje «Esta reserva se cerró» solo cubre rechazada y cancelada; queda «1 de 2 pusieron su parte» sin botón ni salida.
- Debería: incluir 'vencida' en el aviso de cierre.

### 134. [media] A quien rechazó la invitación se le dice «Esperando a los demás» — ARREGLADO (2026-12-26)
- Dónde: src/utils/pagoDividido.js:203-209
- Cómo: rechazar la invitación y volver a abrir la reserva. La acción principal es «Esperando a los demás», como si ya estuviera dentro.
- Debería: decir que rechazó la invitación y no ofrecer esperar.

### 135. [media] Mis reservas ofrece «Poner mi parte» a quien ya rechazó — ARREGLADO (2026-12-26)
- Dónde: src/utils/misReservas.js:138
- Cómo: rechazar una invitación y mirar Mis reservas: todo lo que no sea 'aceptado' (incluido 'rechazado') muestra «Poner mi parte».
- Debería: no ofrecer pagar a quien rechazó.

### 136. [media] «Carga lo que falta ($300)» aunque la carga mínima es $1.000 — ARREGLADO (2026-12-26)
- Dónde: src/screens/ArmarReservaScreen.js:297-304
- Cómo: saldo $4.700, parte $5.000. Pide cargar $300; en Cargar saldo (que abre sin monto) $300 se rechaza con «La carga mínima es $1.000».
- Debería: proponer al menos $1.000, dejarlo escrito y explicar que el resto queda como saldo.

### 137. [media] Cancelar un desafío desde Reservas promete devolución inmediata y solo manda una solicitud, sin decir nada — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReservasScreen.js:260-283
- Cómo: tarjeta pendiente de un desafío, «Cancelar». El diálogo dice «Lo que se pagó vuelve al saldo de cada uno en el momento»; el servidor responde 'solicitada', la pantalla no avisa y la tarjeta sigue igual. (Es el mismo problema que #95 ya arreglado, en otra pantalla.)
- Debería: usar el texto de «pedir la cancelación» y confirmar que se pidió.

### 138. [media] «Limpiar» los filtros deja puestos «Fútbol 7» y «Hasta $30.000» — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReservasScreen.js:538 (y :313, :443)
- Cómo: activar los chips, abrir Filtros y tocar Limpiar: solo reinicia la hoja; el contador puede quedar en «Sin resultados» y el número de «Filtros · N» no los cuenta.
- Debería: limpiar también los chips.

### 139. [media] Un día cerrado en «Fecha y horario» queda en blanco — ARREGLADO (2026-12-26)
- Dónde: src/screens/FechaHoraScreen.js:214-238
- Cómo: elegir un día en que la cancha no atiende: se ve «Horarios disponibles», nada debajo salvo la leyenda, sin explicación.
- Debería: «La cancha no atiende este día. Elige otro arriba.»

### 140. [media] El «Desde» del recinto no calza con el precio de sus canchas — ARREGLADO (2026-12-26)
- Dónde: src/screens/ComplejoDetailScreen.js:175 y :235; src/screens/ElegirCanchaScreen.js:104
- Cómo: tarifa de horario valle menor que el precio base. El pie dice «Desde $18.000» (incluye tarifas) y todas las canchas listan $25.000 (solo precio base); también ocurre al revés con tarifas más caras, donde la tarjeta muestra un precio que puede no existir.
- Debería: mostrar «desde» por cancha con sus tarifas, o rotular «precio base».

### 141. [baja] La agenda cuenta como «reserva» las que nadie ha pagado — ARREGLADO (2026-12-26)
- Dónde: src/utils/recintoPantallas.js:213 (compárese con «reservas hoy» del panel, solo confirmadas)
- Cómo: con una reserva 'armando' la agenda dice «1 reserva» y el panel 0.
- Debería: contar aparte las «sin confirmar».

### 142. [baja] El recinto lee que «se le devuelve todo lo que pagó» a quien no ha pagado todo — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReservaRecintoScreen.js:115, :222-227
- Cómo: una reserva dividida cancelada antes de completarse muestra «Se le devolvió al jugador todo lo que había pagado», en singular, aunque fueran varios o nadie.
- Debería: texto neutro («lo que se hubiera pagado volvió a cada uno»).

### 143. [baja] Publicado con canchas sin horario no muestra ninguna alerta — ARREGLADO (2026-12-26)
- Dónde: src/screens/PanelRecintoScreen.js:202
- Cómo: recinto publicado cuyas canchas activas no tienen horario (o se borró): no aparece ninguna franja y el jugador no puede reservar.
- Debería: avisar también «sin horarios cargados».

### 144. [baja] Sacar a alguien no dice que se le devuelve lo pagado — ARREGLADO (2026-12-26)
- Dónde: src/screens/ArmarReservaScreen.js:136-138
- Cómo: sacar a quien ya puso su parte: la confirmación solo dice «Queda fuera de la reserva y se le avisa».
- Debería: «Si ya pagó, su parte vuelve a su saldo».

### 145. [baja] «Les avisamos a 1.» — ARREGLADO (2026-12-26)
- Dónde: src/screens/ArmarReservaScreen.js:158
- Cómo: recordar el pago muestra una frase con solo el número.
- Debería: «Le avisamos a 1 persona» / «Les avisamos a N personas».

### 146. [baja] Cancelar un desafío sin pagos dice «ahí se devuelve lo pagado» — ARREGLADO (2026-12-26)
- Dónde: src/screens/MisReservasScreen.js:191
- Cómo: reserva de desafío en 'armando' con 0 pagos: el texto de la hoja habla de devolver dinero que no existe.
- Debería: distinguir si hay partes pagadas.

### 147. [baja] «COMPLEJOS CERCA DE TI» sin saber dónde estás — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReservasScreen.js:489
- Cómo: sin haber dado ubicación el título promete cercanía y la lista no está ordenada por distancia.
- Debería: «COMPLEJOS» hasta tener posición.

### 148. [baja] «¿Cuándo?» ofrece horas de hoy que ya pasaron — ARREGLADO (2026-12-26)
- Dónde: src/components/reservas/CuandoSheet.js:39; src/utils/cuandoReservar.js (HORAS_PARA_ELEGIR)
- Cómo: a las 21:00 elegir Hoy 09:00; responde «Ningún recinto tiene esa hora libre», como si estuviera todo tomado.
- Debería: ocultar o apagar las horas pasadas de hoy.

### 149. [baja] Reservar la cancha de un desafío no guarda tu contacto — ARREGLADO (2026-12-26)
- Dónde: src/screens/ResumenReservaScreen.js:292-311 (guardarContacto solo en :343)
- Cómo: completar nombre y teléfono en una reserva de desafío; en la siguiente reserva vienen vacíos.
- Debería: guardarlo en ambos caminos.

### 150. [baja] Si te faltan menos de $1.000, se cobran $1.000 sin explicar el vuelto — ARREGLADO (2026-12-26)
- Dónde: src/screens/ResumenReservaScreen.js:507-509, :674
- Cómo: saldo a $300 del total: «Pagas $1.000 con tarjeta y la reserva queda pagada».
- Debería: agregar que la diferencia queda en tu saldo.

### 151. [baja] Un recinto despublicado se ve como «todavía no tiene canchas cargadas» — ARREGLADO (2026-12-26)
- Dónde: src/screens/ElegirCanchaScreen.js:76-79
- Cómo: abrir un enlace a un recinto que ya no está disponible: sin error y sin datos, cae en el texto de canchas vacías (FechaHora y Detalle sí dicen que no está).
- Debería: «Este recinto ya no está disponible».

### 152. [baja] «Hoy» y las horas pasadas salen del reloj del teléfono, no de Chile — ARREGLADO (2026-12-26)
- Dónde: src/utils/recintoPantallas.js:66 y :118; src/screens/ReservasScreen.js:216
- Cómo: dueño o jugador de viaje (o con zona horaria mal puesta) ve como «hoy» otro día y bloques marcados como pasados, mientras el servidor usa America/Santiago.
- Debería: calcular hoy y la hora en America/Santiago.


## Ajustes, legal y navegación (28)

### 153. [alta] En la web, los cuatro interruptores de Notificaciones no tienen ningún efecto y nada lo dice
- Dónde: src/screens/SettingsScreen.js (sección «Notificaciones», ~915-945) · src/services/notifications.js:57 · src/utils/notificationPreferences.js:5-8
- Cómo pasa: las preferencias solo controlan el push externo, y en la web (la versión publicada) no hay push. Apagar «Chat» o «Partidos» se guarda con éxito, pero los avisos siguen llegando a la bandeja y como ventana emergente.
- Debería: aclarar que controlan las notificaciones del teléfono (o aplicarlas también dentro de la app).

### 154. [alta] Al cambiar contraseña, correo o exportar datos, la confirmación aparece fuera de la vista
- Dónde: src/screens/SettingsScreen.js:436-445 (showBanner), ~883 (Banner arriba del ScrollView), 623, 741-770
- Cómo pasa: esas opciones están al final de Ajustes; el aviso se dibuja al principio del scroll, sin desplazar la pantalla, y el de éxito se borra a los 4 s. La persona no ve «Contraseña actualizada», «Te enviamos un enlace…» ni «No se pudo exportar».
- Debería: un aviso fijo/flotante, o subir el scroll al mostrarlo.

### 155. [alta] Cambiar la contraseña desde Ajustes no cierra las otras sesiones
- Dónde: src/services/settings.js (changePassword) · src/screens/SettingsScreen.js:645-674 · compárese src/services/recuperacionPolicy.js:119
- Cómo pasa: si alguien tiene tu cuenta abierta en otro equipo y cambias la contraseña en Ajustes, sigue adentro. El flujo «olvidé mi contraseña» sí las cierra (y lo anuncia).
- Debería: llamar signOut({ scope: 'others' }) también aquí y avisarlo.

## Media

### 156. [media] Tu nombre y teléfono de reserva quedan en el equipo al cerrar sesión e incluso al eliminar la cuenta — ARREGLADO (2026-12-26)
- Dónde: src/utils/contactoReserva.js:12 · src/utils/datosLocales.js:23-28 · src/data/legal.js:173-181
- Cómo pasa: reservar guarda «futfinder.contactoReserva.<id>» con nombre y teléfono. No está en la lista que se borra al salir, nadie lo borra al eliminar la cuenta y la política de cookies no lo menciona.
- Debería: borrarlo al cerrar sesión/eliminar y declararlo.

### 157. [media] Un menor de 18 ve el interruptor «Visible en búsquedas» como si pudiera encenderlo, y siempre falla — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js (fila «Visible en búsquedas», ~896-905) · supabase/migrations/186_reportar_contenido_y_edad_minima.sql:122
- Cómo pasa: cuenta menor, encender: «No se pudo guardar. Las cuentas de menores de 18 años no aparecen en las búsquedas». La fila no lo anticipa y la política (legal.js:94) tampoco.
- Debería: mostrarlo deshabilitado con la explicación.

### 158. [media] «Radio de búsqueda» solo cambia Inicio, no la búsqueda de Partidos — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js (~965-985) · src/screens/HomeScreen.js:122 (único uso de search_radius_km)
- Cómo pasa: poner 1 km y abrir Partidos: se ven partidos a cualquier distancia. Además, sin permiso de ubicación tampoco afecta a Inicio.
- Debería: aplicarlo en Partidos o decir «partidos cerca en Inicio».

### 159. [media] Guardar la región te agrega sin querer tu comuna como filtro — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:295-299, 686-694, 960-964
- Cómo pasa: sin comuna elegida (o habiendo elegido «Toda la región»), al reabrir la hoja viene precargada la comuna de tu perfil; «Guardar preferencia» la escribe en pref_comuna y Partidos queda limitado a esa comuna.
- Debería: precargar solo pref_comuna.

### 160. [media] Una vez elegida una región no se puede volver a «todo Chile» — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:~1205-1213 (opciones = solo REGIONES)
- Cómo pasa: la comuna tiene opción «Toda la región», la región no tiene opción vacía.
- Debería: opción «Todas las regiones».

### 161. [media] El resumen explicativo de dos filas se corta a la mitad en el teléfono — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:182 (numberOfLines={1}), ~897 y ~1027
- Cómo pasa: en 375 px, «Apareces al buscar jugadores. Tu perfil sigue visible desde clubes…» termina en puntos suspensivos justo antes de la advertencia de privacidad; igual la de verificación en dos pasos.
- Debería: permitir dos o tres líneas.

### 162. [media] Apagar un tipo de aviso no apaga las ventanas emergentes dentro de la app — ARREGLADO (2026-12-26)
- Dónde: src/components/NotificationToastHost.js:46-74
- Cómo pasa: con «Chat» o «Clubes» apagado (también en teléfono), siguen apareciendo los avisos emergentes; solo se respetan los hilos silenciados.
- Debería: respetar la preferencia o decir que solo corta el push.

### 163. [media] Si rechazaste el permiso de notificaciones, Ajustes muestra todo encendido — ARREGLADO (2026-12-26)
- Dónde: App.js:173-183 (resultado ignorado) · src/services/notifications.js:76-85
- Cómo pasa: en teléfono, negar el permiso; los cuatro interruptores salen activos y no llega nada, sin aviso ni enlace a los ajustes del sistema.
- Debería: detectar el permiso y ofrecer activarlo.

### 164. [media] Recuperar la contraseña desde Ajustes termina sin ninguna confirmación — ARREGLADO (2026-12-26)
- Dónde: src/screens/RecuperarContrasenaScreen.js:219-224
- Cómo pasa: Cambiar contraseña → ¿Olvidaste? → código → Guardar: vuelve a Ajustes en silencio.
- Debería: mostrar «Contraseña actualizada».

### 165. [media] Después de cambiar el correo, la pantalla de ingreso sigue ofreciendo el antiguo — ARREGLADO (2026-12-26)
- Dónde: src/screens/LoginScreen.js:265 (único guardado tras entrar) · src/screens/SettingsScreen.js:613-623
- Cómo pasa: cambiar y confirmar el correo, cerrar sesión: la «cuenta guardada» es el correo viejo y entrar con ella da «Correo o contraseña incorrectos».
- Debería: actualizar u olvidar la cuenta guardada al cambiar el correo.

### 166. [media] Una cuenta suspendida igual puede cambiar su foto de perfil y portada — ARREGLADO (2026-12-26)
- Dónde: supabase/migrations/194_resolver_reportes.sql (lista de tablas con bloqueo: no está profiles) · src/screens/ModeracionScreen.js:174
- Cómo pasa: al moderador se le dice que no podrá «subir fotos»; solo se bloquean las galerías. La foto reportada como inapropiada se puede reemplazar por otra igual.
- Debería: bloquear también el cambio de foto/portada o ajustar el texto.

### 167. [media] El lector de pantalla no sabe qué es cada interruptor — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:204-215
- Cómo pasa: los cinco interruptores se anuncian como «interruptor, activado», sin nombre.
- Debería: accessibilityLabel con el título de la fila.

### 168. [media] El radio de búsqueda no se puede cambiar con teclado ni lector de pantalla, ni tocando la barra — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:78-156
- Cómo pasa: solo responde arrastrar un círculo de 22 px; no hay rol «adjustable», teclas ni toque sobre la línea.
- Debería: control deslizante accesible o botones −/+.

### 169. [media] Un registro sin verificar reemplaza la «cuenta guardada» del equipo — ARREGLADO (2026-12-26)
- Dónde: src/screens/RegisterScreen.js:164
- Cómo pasa: escribir el formulario y abandonar en el código: Iniciar sesión ofrece ese correo como cuenta guardada, aunque no sirve para entrar, y pisa la que había.
- Debería: guardarla solo al verificar.

### 170. [baja] Cambiar región en Ajustes no actualiza Partidos hasta recargar la app — ARREGLADO (2026-12-26)
- Dónde: src/screens/PartidosScreen.js:166-173
- Cómo pasa: abrir Partidos, cambiar la región en Ajustes y volver: el filtro anterior sigue (solo se lee al montar).
- Debería: releer al volver a la pestaña.

### 171. [baja] Los avisos de éxito y error no se anuncian y su botón de cerrar no tiene nombre — ARREGLADO (2026-12-26)
- Dónde: src/components/Banner.js:40-55
- Debería: rol de alerta y accessibilityLabel «Cerrar aviso».

### 172. [baja] Las seis casillas del código no dicen qué dígito son — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:235-260
- Debería: «Dígito 1 de 6».

### 173. [baja] Unas 22 pantallas muestran el título genérico en la pestaña del navegador — ARREGLADO (2026-12-26)
- Dónde: src/navigation/titulos.js (faltan Moderacion, ClubCobros, ClubPremium, ClubNominaFinal, ClubPartidoExterno, ClubProposal, ClubMatchChange, PermisosClub y todas las de administrar recinto)
- Debería: título propio.

### 174. [baja] «Reportar un problema» dice que envía el dispositivo, y solo envía «web/ios/android» — ARREGLADO (2026-12-26)
- Dónde: src/screens/ReportarProblemaScreen.js:301 · src/services/supportTickets.js (platform: Platform.OS)
- Debería: enviar modelo/navegador o decir «el tipo de sistema».

### 175. [baja] El archivo exportado puede salir sin historial de partidos y darse por completo — ARREGLADO (2026-12-26)
- Dónde: src/services/dataExport.js:36-57 · src/services/profile.js:335-337
- Cómo pasa: si esa consulta falla devuelve [] y no se agrega a «incompleto».
- Debería: distinguir error de vacío.

### 176. [baja] En teléfono, «Exportar mis datos» no entrega un archivo sino un texto gigante para compartir — ARREGLADO (2026-12-26)
- Dónde: src/screens/SettingsScreen.js:~762-766
- Debería: generar un .json y compartir el archivo.

### 177. [baja] La página «Eliminar tu cuenta» omite que hay que escribir ELIMINAR — ARREGLADO (2026-12-26)
- Dónde: src/data/legal.js:337-339 · src/screens/SettingsScreen.js:~1250-1263
- Debería: incluir ese paso.

### 178. [baja] La política de privacidad no nombra a Vercel, que aloja la web — ARREGLADO (2026-12-26)
- Dónde: src/data/legal.js:104-111 · vercel.json
- Debería: agregarlo a los proveedores.

### 179. [baja] La página de teléfono no permite quitar el número — ARREGLADO (2026-12-26)
- Dónde: src/screens/VerificarTelefonoScreen.js (solo «Cambiar número»)
- Cómo pasa: quien lo registró cuando no era obligatorio solo puede reemplazarlo o eliminar la cuenta.
- Debería: opción «Eliminar número» mientras no sea obligatorio.

### 180. [baja] Moderación muestra los datos de una revisión como código — ARREGLADO (2026-12-26)
- Dónde: src/screens/ModeracionScreen.js:~266-272 (JSON.stringify de rev.contexto)
- Debería: campos legibles.


## Vistos en pantalla (web a 375 px, base local) (32)

### 181. [alta] Publicar partido: con esos valores hay que nombrar a 12 personas antes de poder publicar.

### 182. [alta] Los niveles del partido (Recreativo/Amateur/Intermedio/Competitivo/Élite) no son los del perfil (Nivel A–D).

### 183. [media] Registro: el texto de la contraseña se corta («8+ con mayúscula, número y símbo»). RegisterScreen — ARREGLADO (2026-12-26)

### 184. [media] Registro (web): con el formulario desplazado, el aviso de error queda fuera de la pantalla. RegisterScreen — ARREGLADO (2026-12-26)

### 185. [media] Editar perfil: posiciones, modalidad y nivel no son botones para el lector de pantalla (accesibilidad). — ARREGLADO (2026-12-26)

### 186. [media] La pantalla se llama «Verificar teléfono» (título y URL) pero no verifica nada: solo guarda el número. — ARREGLADO (2026-12-26)

### 187. [media] Publicar partido: por defecto 14 jugadores y 1 cupo, o sea supone que ya tienes 13 personas. — SE DEJA ASÍ (decisión de Vicente, 2026-12-26)

### 188. [media] Publicar: el acceso rápido «Sábado» repite «Mañana» cuando hoy es viernes. — ARREGLADO (2026-12-26)

### 189. [media] Publicar de noche: «Hoy» deja las tres horas rápidas bloqueadas y no ofrece otra. — ARREGLADO (2026-12-26)

### 190. [media] Buscador de direcciones: sugerencias repetidas e indistinguibles (tres «Plaza de Armas, Santiago…»). — ARREGLADO (2026-12-26)

### 191. [media] Publicar: la comuna elegida (Alhué) se reemplaza sola por la de la dirección, sin avisar. — ARREGLADO (2026-12-26)

### 192. [media] Publicar paso 3: dice «13/14 confirmados» cuando 12 son asientos sin nombre. — ARREGLADO (2026-12-26)

### 193. [baja] Perfil: el título «Mi perfil» se corta («Mi per...») por los botones del encabezado. ProfileScreen — ARREGLADO (2026-12-26)

### 194. [baja] Perfil: «Sin evaluaciones» se corta en la tarjeta de reputación. ProfileScreen — ARREGLADO (2026-12-26)

### 195. [baja] Perfil: «añade una portada» en minúscula. — ARREGLADO (2026-12-26)

### 196. [baja] Editar perfil: «Sólo» y «Solo» en la misma pantalla; «guión» (es «guion»). — ARREGLADO (2026-12-26)

### 197. [baja] Editar perfil: la etiqueta «@username» está en inglés (el campo dice «@usuario»). — ARREGLADO (2026-12-26)

### 198. [baja] Editar perfil: flanco como «Der / Izq» abreviado. — ARREGLADO (2026-12-26)

### 199. [baja] Editar perfil: «Volante» y «Mediocampista» son lo mismo y aparecen como dos posiciones. — SE DEJA ASÍ (decisión de Vicente, 2026-12-26)

### 200. [baja] Editar perfil: el subtítulo se corta («...al inscribirse conti...»). — ARREGLADO (2026-12-26)

### 201. [baja] Teléfono usa un encabezado distinto al resto (centrado, sin campana). — ARREGLADO (2026-12-26)

### 202. [baja] Publicar partido: la cuota viene en $5.000; una persona puede publicar de pago sin querer. — ARREGLADO (2026-12-26)

### 203. [baja] Paso 1 promete «quiénes ya están», que recién se ve en el paso 3. — ARREGLADO (2026-12-26)

### 204. [baja] Publicar: los botones de «jugadores totales» y «cupos» se llaman igual («Quitar un cupo») para el lector de pantalla. — ARREGLADO (2026-12-26)

### 205. [baja] Publicar paso 3: «Confirmado sin nombre» se corta en todas las filas. — ARREGLADO (2026-12-26)

### 206. [baja] Detalle del partido: la dirección es el texto completo del geocodificador (provincia, código postal, país) y repite «Plaza de Armas». — ARREGLADO (2026-12-26)

### 207. [baja] Crear club no trae la región puesta, Publicar partido sí (Metropolitana). — ARREGLADO (2026-12-26)

### 208. [baja] El club habla de «banner» y «logo»; el perfil, de «portada» y «foto». — ARREGLADO (2026-12-26)

### 209. [baja] La región se llama «Región Metropolitana de Santiago» en Crear club y «Metropolitana» en Publicar; el orden es alfabético y no geográfico. — ARREGLADO (2026-12-26)

### 210. [baja] Tarjeta Premium con 1 integrante: «$10.000 al mes · $10.000 por persona». — ARREGLADO (2026-12-26)

### 211. [baja] Reservas: el texto de «Mis reservas» y los nombres de los recintos se cortan. — ARREGLADO (2026-12-26)

### 212. [baja] Chat: el chat del partido muestra «26 dic» (fecha del partido) donde los demás muestran la hora del último movimiento. — ARREGLADO (2026-12-26)

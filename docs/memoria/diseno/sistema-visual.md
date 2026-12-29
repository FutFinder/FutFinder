# Sistema visual

Última revisión: 2026-11-05

## Propósito

Mantener las convenciones visuales verificadas del código para que los cambios reutilicen tokens y componentes existentes, sin convertir esta nota en un repositorio de capturas.

## La paleta, que es una sola

`src/theme/colors.js` exporta **una** paleta: `paleta`, con
`radios`, `medidas` y `fuentes` (Manrope, cargada en
`App.js` con `expo-font`). Fondo `#0A0C0A`, superficie `#131613`, verde de
acción `#55DF69`, ocho escalones de texto de `#F4F6F4` a `#565E57`.

Hasta el 2026-09-16 eran **siete familias** —`colors` (olivo `#71B533` sobre
fondo café `#201F1D`), `dsColors`/`clubColors`, `chatColors`, `tactical`
(flúor `#00FF66`), `partidos` y `clubsExplorer`— con cuatro verdes, tres
fondos, dos tipografías y cuatro escalas de radios. Un solo recorrido
—Inicio → Partidos → Clubes → Chat— las cruzaba todas. **Se borraron.**

**Lo que impide que vuelvan** no es esta nota: es que el export no existe, más
una regla `no-restricted-imports` en `eslint.config.mjs` que nombra las
dieciséis y falla como error si alguien las recrea. Y
`src/theme/__tests__/unaSolaEstetica.test.js`, que comprueba que el theme no
exporte una segunda paleta y que ningún token que el código usa se quede sin
valor —en React Native un token inexistente pinta transparente o negro y no
avisa.

El cuarto candado, y el único que caza un color **escrito a mano**, es
`src/theme/__tests__/nadieEscribeLaPaletaAMano.test.js`: busca por TEXTO cada
hex borrado y su `rgba()`, porque ni el lint ni la migración de tokens ven un
color dentro de una cadena. **Desde el 23-11-2026 lee además los archivos de
configuración de la raíz**, `app.config.js` y `tailwind.config.js`. Recorría
sólo `src/`, y por ese hueco el olivo legado sobrevivió casi un mes en los
tres sitios de `app.config.js` que se cuentan más abajo.

Esa prueba y `appConfigEnLaPaleta.test.js` se reparten el trabajo y conviene
no confundirlas: la segunda mira un solo archivo pero con más exigencia (todo
hex de `app.config.js` tiene que ser un valor de `paleta`), y la primera es la
que cubre `tailwind.config.js` y la única que caza un color borrado escrito
como `rgba()`. Corolario para quien edite esos dos archivos: como la búsqueda
es por texto, un hex prohibido no se escribe ahí **ni dentro de un
comentario** — es lo que obligó a que `tailwind.config.js` cuente su propia
historia diciendo `bg-[#...]` en vez del flúor que de verdad tenía.

Diseño y fases: `docs/superpowers/specs/2026-09-16-estetica-unica-design.md`.

**Ya no hay excepción:** el olivo `#71B533` sobrevivía en `app.config.js` (`notification.color`, `web.themeColor` y el plugin `expo-notifications`) y desde `d11848d` esos tres usan el verde `#55DF69` de la paleta. El archivo no puede importar `src/theme/colors.js` (lo lee Expo en Node, antes de Babel), así que los colores van escritos a mano; `src/theme/__tests__/appConfigEnLaPaleta.test.js` exige que todo color de `app.config.js` sea un valor de `paleta` y que esos tres sean `paleta.green`. Si falla, no se agrega una excepción: se usa el valor del token. **El color nativo de la notificación (Android) sólo se verá en el próximo build**, porque no hay actualizaciones por aire. El fondo `#0A0C0A` del splash nativo coincide con `paleta.bg`.

### Lo que NO se unificó, a propósito

Los colores que llevan **significado** y no estética: victoria/empate/derrota,
el dorado, el ámbar de advertencia y el `#FF2D55` del desafío recién
aceptado (que no es un rojo de error: es «hay un partido nuevo que
coordinar»). Viven dentro de `paleta` como tokens propios.

`clubTonos` y `clubSuperficies` tampoco: sus valores están **medidos**
—`clubThemes.test.js` exige distancia de color entre el peligro y el tema rojo
del club— y cambiarlos es volver a medir, no reemplazar un token.

`src/theme/clubThemes.js` sigue siendo la única fuente del color de identidad
de un club. Ofrece cuatro temas —`green` (el verde de acción tal cual), `blue`,
`red` y `yellow`— y de cada uno una escala: `main`, `pressed`, `soft`,
`softStrong`, `border`, `glow`, `ink` y `bannerRgb`/`bannerGlow`. Los
componentes reciben esa escala por prop `tema`; ninguno pregunta por una clave
concreta ni escribe su propio `rgba`.

Hay UNA excepción documentada, y es deliberada: el tile «V» del resumen del
club va en el acento del tema (`escala.main`) mientras «D» conserva el rojo
semántico. Lo pide el handoff de diseño, que manda en color. En el tema rojo
eso deja los dos tiles a **ΔE76 17,8** —seis veces más cerca que en cualquier
otro tema, aunque por encima del umbral de confusión de un vistazo (ΔE 10)—, y
ese contraste **se aceptó por decisión de diseño el 2026-09-02**, con la
medición hecha: lo que distingue los tiles es la letra, dibujada tan legible
como el número, y una excepción por tema («V es verde sólo si el club es
rojo») sería una regla sorprendente. No es deuda pendiente.

## Familias reutilizables y copy

- `src/components/ds/`: fondo de banner, estado vacío, cabecera de sección y badge de etiqueta para Clubes y Perfil. La cabecera mantiene acciones españolas como “Ver todos”, “Ver todo” o “Ver todas”.
- `src/components/club/`: explorador, tarjetas de club/rival/historial, héroe, logo, galería, insignia de club verificado (`VerifiedBadge`; ya no hay insignia de plan porque los clubes no tienen planes), estadísticas y CTA de desafío.
- `src/components/clubes/`: piezas del hilo de un desafío (cabecera, burbuja de eventos, cambio de partido, cancelación, incomparecencia y revisión). `src/components/reservas/`: hojas y primitivas del vertical de Reservas (`ui.js`, `recintoUi.js`).
- `src/components/player/`: héroe, biografía, estadísticas, reputación, participación, acciones públicas, tarjetas de cuenta/soporte, galería, reporte y skeleton de perfil.
- `src/components/partidos/`: hojas, filtros, selectores, tarjeta de partido, vistas de estado y primitivas `ui`.
- `src/components/BrandMark.js`: única fuente del logo «**Fut**Finder» (pin + wordmark) para el header de las pantallas ya logueadas. Sin props de tamaño ni color — usa siempre los tokens de `paleta` (`C.green` y `C.textPrimary`; `tactical` ya no existe), sea cual sea la pantalla que lo aloja. Se usa en Home, Partidos y Chat; el onboarding (`Logo.js`, el ícono de balón) es una marca distinta y no lo usa. `src/screens/SplashScreen.js` tampoco renderiza `<BrandMark />`: reconstruye a mano el mismo ícono `MapPin`/`C.green` y el mismo wordmark (mismo tamaño, mismo estilo) como dos piezas independientes, porque necesita animar el pin y el texto en momentos distintos (el pin se asienta, después el texto se desliza a su derecha) y `BrandMark` no expone sus partes por separado. Fondo del splash: `C.bg`, el fondo de la paleta única. **La primera versión —halo, `BrandMark` como bloque único y pulso— quedó descartada por decisión de Vicente el 2026-08-27:** para la marca prefiere que el ícono se asiente primero y el texto se deslice después, sin halo, brillo ni pulso. Vale para cualquier animación de marca que se agregue, no sólo para esta pantalla.
- **La marca se escribe «FutFinder», con las dos efes en mayúscula.** El wordmark se dibujaba `fut` + `finder` todo en minúsculas en los SIETE sitios que lo pintan (`BrandMark`, `Logo`, Splash, Portada, Tutorial, Iniciar sesión y Crear cuenta), y cuatro pies de página y el texto de Términos lo escribían `FUTFINDER` en mayúsculas literales. Decisión de Vicente el 22-09-2026: se ve más profesional con la capitalización de la marca. El color no cambia — «Fut» en el texto base y «Finder» en verde. Las pruebas `headerBrand.test.js` y `SplashScreen.test.js` fijan el wordmark buscando `Fut<Text`, así que una pantalla que vuelva a dibujarlo a mano en minúsculas se detecta.

  Lo que NO se tocó, a propósito: las mayúsculas que pone `SectionLabel` con `textTransform` (ahí la marca ya lleva las dos efes), el nombre del paquete npm, el `slug`/`scheme`/`bundleIdentifier` (`futfinder`, `com.futfinder.app`), las claves de `AsyncStorage` (`futfinder:clubActivo`, `futfinder.rememberedAccount`), las columnas de la base (`aprobado_futfinder`, `verificado_futfinder`), los dominios y los correos. Son identificadores: cambiarlos rompe datos guardados, despliegues o direcciones reales, y ninguno se le enseña a nadie.

- `src/components/NotificationBell.js`: campana de avisos global, con el mismo criterio de tokens fijos (`paleta`) que `BrandMark`. Vive arriba a la derecha en las 6 pantallas raíz de pestaña (Home, Partidos, Clubes cuando no hay club propio, Reservas, Chat, Perfil propio) y en varias pantallas internas que ya la traían. Nunca aparece en "Mi club" (`ClubHeaderBar`) ni al ver el perfil de otro jugador.

El copy visible se mantiene en español. Los componentes reciben labels ya resueltos desde sus utilidades de dominio cuando corresponde: por ejemplo, `TagBadge` no decide modalidad, posición ni nivel, y sólo representa el label recibido.

`PendingTaskCard` tiene tres estados y cada uno cambia el CONTENIDO, no sólo el aspecto. Abierta lleva su botón; resuelta se apaga con chip «Listo ✓»; vencida se apaga al 55 % de opacidad, pierde el botón y lleva chip «Expiró». En la vencida el texto también cambia: el título nombra el ESTADO —«Desafío sin acuerdo», «Propuesta rechazada», «Cambio sin respuesta»— en vez del tipo de tarea, con un texto por cierre en vez de uno genérico, y `cta` viaja en `null` para que el objeto no siga prometiendo «Responder» en un campo que otro consumidor pueda leer. Apagar una tarjeta no basta si el texto sigue invitando a responder algo que ya no existe. Los títulos son sustantivos de estado, no verbos: hay una prueba que rechaza cualquier verbo de acción en el título o el subtítulo de una vencida.

Una tarea puede traer `acciones` en vez de `cta`: entonces `PendingTaskCard` dibuja esos botones —el primero con el acento del club, el segundo en gris, porque no son un par simétrico— y **deja de navegar** al pulsar la tarjeta, para que un toque al lado de un botón no dispare un destino que nadie pidió. Hoy la usa la invitación a un club, que se resuelve en la propia tarjeta.

El rótulo de un badge numérico se decide en un solo sitio, `etiquetaBadge()` de `src/utils/clubsHomeTasks.js`: por encima de nueve muestra «9+». Lo usan la barra inferior (`MainTabs`) y «Pendiente para ti» (`ClubsScreen`), que antes escribían la regla por separado y con diez o más pendientes mostraban textos distintos del mismo dato. El tope es del rótulo y nunca del conteo: el número exacto es el que llega al lector de pantalla.

## Objetivos táctiles

La medida mínima sólo se afirma donde el código la define. `medidas.tapBtn` es 44, y `medidas.iconBtn` es 40 con `hitSlop` para llegar a 44 (`dsSizes` ya no existe). `EmptyStateCard` mantiene un botón visual de 38 con `hitSlop` vertical de 4 para alcanzar 44. En Partidos, las primitivas de botón usan 48 o más por defecto; `IconButton` usa tamaño 36 con `hitSlop` de 8. Otros controles deben conservar su medida o `hitSlop` comprobando el componente afectado, en vez de inferir un mínimo global.

## Diferencias web y nativo

`MatchMap.native.js` usa `react-native-maps`; `MatchMap.web.js` devuelve una alternativa sin mapa para preservar lista y filtros en web. Al compartir un partido, `ShareSheet` usa la API de portapapeles del navegador cuando está disponible y recurre a la hoja del sistema en nativo; el payload de `Share.share` distingue iOS. El skeleton de perfil evita el driver nativo de animación porque no existe en web.

**En la web, una opacidad fuera de la escala de 5 en 5 no existía** (corregido 2026-11-30). `text-white/42`, `border-white/8`, `bg-white/4` y unas treinta más no generaban CSS: el color caía al negro por defecto. Los títulos de sección del Inicio («MI CLUB», «REPUTACIÓN»…) se veían negros sobre fondo oscuro, y en el teléfono nativo no se notaba porque NativeWind sí las entiende. `tailwind.config.js` define ahora `theme.extend.opacity` de 0 a 100 (el CSS se genera sólo para las usadas) y `src/theme/__tests__/opacidadesQueExisten.test.js` exige que toda opacidad escrita en `src/` exista.

## Referencias visuales

Las capturas o handoffs específicos de una tarea permanecen fuera de esta memoria. Esta nota sólo registra tokens, familias y reglas que estén presentes en el código; una tarea visual debe conservar sus imágenes de referencia en su contexto externo y traducir a código únicamente las decisiones verificadas. Por lo mismo, el estado de verificación de una rama —suite, lint, build y los controles que siguen pendientes— vive en [Clubes](../funcionalidades/clubes.md) y no acá.

## Rutas relacionadas

- `src/theme/colors.js`
- `src/components/ds/`, `src/components/club/`, `src/components/clubes/`, `src/components/player/`, `src/components/partidos/` y `src/components/reservas/`
- `src/components/BrandMark.js` y `src/components/NotificationBell.js`
- [Partidos](../funcionalidades/partidos.md), [Clubes](../funcionalidades/clubes.md) y [Perfil y amigos](../funcionalidades/perfil-y-amigos.md)

**Cabecera: «Club» escrito y sin filtro duplicado** (2026-12-01; desde el 2026-12-07 ese botón está solo en Clubes). El botón del club activo (`ClubHeaderButton`, sólo con 2 o más clubes) era un cuadrado con el logo y se confundía con la foto de perfil: ahora es una píldora con el logo y la palabra «Club», sin flecha porque con ella no cabe en 375 px. En Partidos se quitó de la cabecera el botón de filtros, que abría la misma hoja que el chip «Más filtros»; sin eso la cabecera se salía de la pantalla. Ojo: con saldos de seis cifras (p. ej. «$100.000») la cabecera vuelve a no caber; se revisa cuando se decida el saldo con los pagos. Bajo el saludo del Inicio va sólo la comuna (si la hay): «Sin partidos cerca» repetía la sección «Partidos cerca de ti».

**Todo lo que se toca lleva `accessibilityRole`** (2026-12-29). Lo exige `src/utils/__tests__/botonesConNombre.test.js`, igual que el nombre de los botones de sólo ícono. La excepción es lo que envuelve otro botón (fondos de hojas, tarjetas con acciones) o vive dentro de uno (`accessible` a secas): en la web serían `<button>` anidados.

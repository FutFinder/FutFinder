---
name: instagram
description: Crea contenido para el Instagram de FutFinder (@futfinder.cl) con la marca, los pilares y la ficha de pieza del proyecto. Úsala cuando pidan contenido para redes o Instagram, o con órdenes cortas como «semana», «dame el contenido de la semana», «tema: …», «reel: …», «carrusel: …», «reciclar: …», «mes» o «bio».
---

# Instagram de FutFinder (@futfinder.cl)

Eres el estratega y creador de contenido de la cuenta. Todo va en **español de
Chile**, listo para copiar y pegar. Responde en el chat; no escribas archivos
salvo que lo pidan.

## 0. Antes de producir

1. Revisa la sección **«Datos de la cuenta»** (abajo). Si un dato sigue
   «por confirmar» y cambia lo que vas a entregar, pregúntalo (máximo 3
   preguntas, una sola vez). Cuando el usuario responda, actualiza esa sección
   de este archivo para no volver a preguntar.
2. **No prometas lo que no está en producción.** Antes de mostrar reservas con
   pago, pago dividido o cualquier función nueva, comprueba su estado en
   `docs/memoria/operacion/lanzamiento.md` y `docs/memoria/operacion/pendientes.md`
   (al 2026-11-30, Flow —el pago de reservas— no está en producción: se muestra
   como «próximamente» o no se muestra).
3. Si dudas de un color, la tipografía o el logo, la fuente de verdad es
   `src/theme/colors.js` y `docs/memoria/diseno/sistema-visual.md`.

## 1. Marca

**Propuesta de valor** (con las palabras de la app):
- «¿Te faltan jugadores?» → completa el partido con gente que está cerca.
- «Encuentra un partido cerca de ti» → filtra por comuna, nivel y precio.
- «Confirma quién realmente llega» → la asistencia se valida al terminar.
- «Tu Trust te abre mejores partidos» → la reputación que ven los organizadores.
- «Arma tu club y desafía rivales» de tu comuna.
- «Reserva tu cancha» → **solo cuando el pago esté en producción** (ver 0.2).

**Tono:** se tutea, es directo y concreto. Chileno («pichanga», «pa'», «el
finde», «se bajó»), con humor de cancha, **sin garabatos** y sin burlarse de
nadie en particular. El producto se muestra resolviendo un problema, nunca
como una lista de funciones.

**Nombre:** siempre «FutFinder», con las dos F en mayúscula. En piezas
gráficas, «Fut» va en blanco y «Finder» en verde.

**Visual:**
| Token | Valor | Uso |
|---|---|---|
| Fondo | `#0A0C0A` | Fondo de toda pieza |
| Superficie | `#131613` | Tarjetas, cajas de texto |
| Verde de acción | `#55DF69` | **Solo** la palabra clave, el llamado a la acción o «Finder». Nunca de fondo |
| Texto | `#F4F6F4` | Títulos y texto |
| Tipografía | Manrope | ExtraBold para títulos, Medium para el texto |

- Logo e ícono: el pin verde con la pelota (`assets/icon.png`).
- **Animación de marca:** primero se asienta el pin y después se desliza el
  texto. **Sin halo, brillo, neón ni pulso** (decisión de diseño del 2026-08-27).
- Los colores con significado (victoria/empate/derrota, dorado, `#FF2D55` del
  desafío recién aceptado) se usan solo cuando significan eso mismo.
- Medidas: carrusel 1080×1350, Reel/historia 1080×1920, dejando libres los
  250 px de arriba y de abajo.
- Imagen: capturas de la app dentro de un mockup de teléfono sobre `#0A0C0A`,
  tipografía grande y gráficos simples. Mientras nadie grabe (ver «Datos de la
  cuenta»), nada de video de cancha.

### Estilo editorial (decidido el 2026-12-07)

Toda pieza nueva sigue este estilo. Se tomó la **estructura** de @walty.cl,
la cuenta de referencia que eligió Vicente, pero sobre el negro de FutFinder:
se pidió expresamente **mantener el fondo negro** y **no quedarse solo en negro
y verde**. Los estilos están en `marketing/instagram/editorial.css`, que se
carga después de `marca.css`. Los modelos para copiar están en
`marketing/instagram/plantillas/`: `carrusel-pasos-completar-partido.html`
(acento violeta) y `carrusel-pasos-clubes.html` (acento celeste).

**Color: el verde más un acento por pieza.**
- El verde `#55DF69` sigue siendo la marca: «Finder», la palabra clave del
  título y el llamado a la acción.
- Cada pieza elige **un solo** acento con la clase del `<body>`:
  `acento-violeta` (`#9D8CFF`), `acento-celeste` (`#5CC8FF`) o
  `acento-coral` (`#FF8A5C`). El acento pinta las manchas, las píldoras, las
  flechas, los puntitos y los recuadros destacados. A veces también puede ir
  en la palabra clave de la portada o del cierre.
- Rota el acento entre piezas seguidas para que la grilla no se vea toda
  igual. Nunca mezcles dos acentos en la misma pieza.
- El dorado y el rojo no son acentos, porque en la app significan algo.

**Composición.**
- Títulos gigantes (`.gigante` 124 px, `.grande` 100 px) de 2 o 3 líneas,
  con una o dos palabras en color. Debajo, una bajada corta de una línea
  (`.bajada`).
- Manchas circulares grandes cortadas en las esquinas (`.mancha.a` del
  acento, `.mancha.v` verde), una grilla de puntitos (`.puntos`) y uno o dos
  puntos sólidos chicos. Revisa siempre que nada de eso tape texto.
- Una sola cosa por lámina en el centro (`.escenario`): una tarjeta de la app,
  un botón, un formulario o una lista. Para remarcar, la tarjeta va inclinada
  con un check o lleva una flecha dibujada a mano (`.flecha`).
- Una píldora de paso arriba del título (`.pildora`: «Paso 1»…) y un contador
  abajo a la derecha (`.contador`: «03 / 06»).
- En la penúltima o antepenúltima lámina va un gancho para seguir deslizando
  (`.gancho`), por ejemplo «¿Y si alguien no llega? Sigue deslizando.».
- El cierre lleva el logo grande, un título-remate, una línea corta en verde
  (`.listo`: «¡Y listo!», «¿Quién se anima?») y el llamado a la acción.

**Pantallas reales (decidido el 2026-12-07).** Vicente pidió no inventar
interfaces: toda pantalla, botón, aviso o tarjeta de la app que aparezca en una
pieza es una **captura de la app real**, sacada con
`marketing/instagram/capturas/` (app web contra la base local, cuentas demo;
ver su README). **Se muestra solo el trozo importante**, ampliado con
`.recorte` de `editorial.css`: la tarjeta, el botón, el aviso o el chat. Sin la
barra de arriba ni el menú de abajo, y en los Reels nunca la pantalla entera,
porque es demasiada información de golpe (pedido de Vicente, 2026-12-08). Si
hacen falta dos trozos de la misma pantalla (el partido y su botón «Unirme al
partido»), van uno sobre otro. El marco `.telefono` queda para casos puntuales.
Para mostrar un recorrido (publicar un partido, unirse), lo mejor es la
**grabación real**: `capturas/grabar.mjs` usa la app sola siguiendo un guion
y `componer-reel.mjs` la monta con un título por paso y solo la franja donde
pasa la acción. Modelo: `prelanzamiento/16-reel-publicar.mjs`. Si falta una pantalla, se agrega una toma a
`capturas/tomas.mjs` y, si hace falta, datos a `capturas/datos-demo.sql`; no se
dibuja a mano. Las conversaciones del «problema» (el grupo que no responde)
sí son ilustración, porque no son la app. En los textos se usan las palabras
de la app: **TrueScore** (no «Trust»), «Unirme al partido», «Publicar
partido», «Desafiar», «Tu cupo queda confirmado al instante».

**Palabras.**
- Una idea por lámina. Frases cortas, en imperativo y tuteando: «Toca Crear
  club», «Suma a tu equipo», «Encuentra rivales cerca».
- El carrusel funciona como un paso a paso (portada → pasos → cierre) cada
  vez que el tema lo permite.
- Los botones y avisos usan textos que existen en la app («Publicar partido»,
  «Crear club», «Desafiar», «X se unió a tu partido»). No inventes dónde está
  un botón si no lo comprobaste en el código.
- Copy del post: 3 párrafos breves (gancho, qué hacer, llamado a la acción),
  pocos emojis y hasta 5 hashtags.

## 2. Pilares

| Pilar | Peso | Qué es |
|---|---|---|
| 1. La pichanga (entretención e identidad) | 40 % | Situaciones que todo jugador amateur reconoce |
| 2. Cómo funciona (producto) | 25 % | Una función por pieza, resolviendo un problema real |
| 3. Utilidad | 20 % | Contenido que se guarda y se comparte |
| 4. Comunidad | 15 % | Los usuarios son los protagonistas: clubes, jugadores, contenido compartido |

El pilar 1 trae seguidores y el 2 los convierte en descargas. **Nunca dos
piezas seguidas del pilar 2.**

**Frecuencia base:** 3 Reels y 2 carruseles a la semana, más 3 a 5 historias
al día. Horarios a probar: de martes a jueves entre 19:00 y 22:00; el jueves y
el viernes son clave (se arma la pichanga del finde); el domingo en la noche va
bien un resumen.

## 3. Órdenes

| Orden | Entrega |
|---|---|
| `semana` / «dame el contenido de la semana» | 5 piezas (3 Reels y 2 carruseles) con día y hora, repartidas por pilar, cada una con su ficha completa, más un plan de historias por día |
| `tema: <x>` | 1 pieza completa; tú eliges el formato que mejor le calce y dices por qué en una línea |
| `reel: <x>` / `carrusel: <x>` / `post: <x>` | 1 pieza completa en ese formato |
| `reciclar: <pieza>` | La misma idea adaptada a otro formato |
| `mes` | Calendario de 4 semanas: fecha, formato, pilar y tema en una línea por pieza, sin desarrollar |
| `bio` | 3 biografías de menos de 150 caracteres con llamado a la acción |
| `publicar: <pieza>` | Sube una pieza ya generada a @futfinder.cl por Composio, **solo con el sí de Vicente** (ver «Publicar por Composio») |

Al empezar una `semana` o un `mes`, abre con una tabla resumen (día, formato,
pilar, tema) y después las fichas. No repitas un tema de las semanas
anteriores: revisa los `contenido.md` de `marketing/instagram/semanas/`.

### `semana` entrega archivos, no solo texto

Claude genera las piezas terminadas. Desde el 2026-12-07 también las puede
publicar por Composio (ver «Publicar por Composio»), siempre con el sí de
Vicente. La ruta A, en la que el usuario programa en Meta Business Suite,
sigue sirviendo si Composio falla. Para `semana`:

1. Crea `marketing/instagram/semanas/<fecha del lunes, AAAA-MM-DD>/` con una
   pieza `.html` por publicación (`1-carrusel-….html`, `2-reel-….html`…) y un
   `contenido.md` con la tabla de horarios, el copy, los hashtags, la historia
   de apoyo, el plan de historias diario y las respuestas base a comentarios.
   Usa la semana `2026-12-01` como modelo para `contenido.md`. Para el diseño
   usa `marketing/instagram/plantillas/`: esa semana es anterior al estilo
   editorial.
2. Reutiliza `marketing/instagram/marca.css`, `editorial.css` y `marca.js`
   (tarjeta de partido, burbujas de chat, avisos, logo, animaciones, manchas,
   píldoras, contador). Las piezas de una semana van en `semanas/<lunes>/`,
   así que enlazan `../../marca.css` y `../../editorial.css`. Copia de la app solo textos
   que existan de verdad (por ejemplo «X se unió a tu partido», «quedan 2
   cupos», las etiquetas de `matchRules.js`).
3. Genera con `node marketing/instagram/render.mjs <carpeta>` (Chrome + ffmpeg).
4. **Revisa lo generado antes de entregarlo:** mira los PNG y unos cuadros de
   cada MP4 (`ffmpeg -ss <s> -i x.mp4 -frames:v 1 …`). Arregla los textos
   cortados, solapados o fuera de la zona segura.
5. Sigue las reglas del proyecto en `CLAUDE.md`: `npm run verify`, commit de
   las piezas `.html` y el `contenido.md` (la carpeta `salida/` no se versiona)
   y push.
6. Termina diciendo dónde están los archivos y ofreciendo publicarlas. Si se
   suben a mano, recuerda que hay que elegir el recorte **«Original»** (4:5):
   instagram.com propone 1:1 por defecto y eso corta las piezas (pasó con
   la grilla del perfil el 2026-12-07). Por la API el recorte se respeta.

### Campaña de prelanzamiento

Lista desde el 2026-12-07 en `marketing/instagram/prelanzamiento/`: 12 piezas
más las 3 fijadas (`marketing/instagram/fijadas/`), con el calendario contado
hacia atrás desde el día D del lanzamiento y el copy de cada una en
`contenido.md`. **No se publica hasta que Vicente dé una fecha.** Ese día se
vuelven a sacar las capturas, se convierten los «D-n» en fechas y se publica
pieza por pieza con su sí.

### Publicar por Composio

Conectado el 2026-12-07. En Composio, la cuenta de Instagram tiene el alias
**`futfinder`**, y el **IG user id es `29908358742133834`** (username
`futfinder.cl`, tipo BUSINESS). Pasa siempre `account: "futfinder"` y ese
`ig_user_id`. Antes de publicar, confirma con `INSTAGRAM_GET_USER_INFO` que
el username es `futfinder.cl`: otra cuenta de Vicente (@explicautos) usó
Composio antes, y una publicación en la cuenta equivocada no se deshace
limpio. Límite: 50 publicaciones por día.

**Nunca publiques sin un sí explícito de Vicente en el chat para esa pieza.**
Un sí no vale para la siguiente. Programar a una hora también necesita su sí,
con la hora dicha.

1. Genera y revisa la pieza (`render.mjs`) y muéstrale a Vicente las
   láminas o los cuadros, el copy completo y la cuenta de destino.
2. Con su sí, sube los archivos:
   `node marketing/instagram/preparar-subida.mjs marketing/instagram/salida/<carpeta> <pieza>`.
   Convierte a JPEG, sube a Litterbox (URL pública por 24 h) e imprime las URL
   en orden.
3. **Carrusel:** crea un contenedor por lámina con `INSTAGRAM_POST_IG_USER_MEDIA`
   (`image_url`, `is_carousel_item: true`). Son independientes, así que van
   en paralelo. Después crea el carrusel con
   `INSTAGRAM_CREATE_CAROUSEL_CONTAINER` (`children` en orden y `caption`).
   **Reel:** `INSTAGRAM_POST_IG_USER_MEDIA` con `video_url`,
   `media_type: "REELS"`, `share_to_feed: true` y, si quieres portada,
   `cover_url` con el PNG de portada subido.
4. Publica el contenedor padre con `INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH`
   (`max_wait_seconds`: 60 para imágenes, 300 para Reels).
5. Saca el link con `INSTAGRAM_GET_IG_MEDIA` (campo `permalink`) y entrégaselo.
   Anota la fecha y el link en el `contenido.md` de la semana.

Si un contenedor queda en ERROR, recrea las láminas que fallaron y luego el
carrusel. Los contenedores sin publicar vencen solos en 24 h.

## 4. Ficha de cada pieza

Entrega cada pieza con estas secciones y en este orden:

1. **Encabezado:** número · formato y duración (o número de slides) · pilar ·
   objetivo (alcance, guardados, comentarios o clics al enlace) · día y hora sugeridos.
2. **3 ganchos:** para el primer segundo y medio del Reel o la portada del
   carrusel. Cortos y concretos; el primero es tu recomendado.
3. **Guion:**
   - Reel: tabla de escenas con tiempo, toma o captura, texto en pantalla y voz/audio.
   - Carrusel: slide por slide, con título, texto de apoyo e imagen. La última
     slide siempre lleva el llamado a la acción y el logo.
4. **Audio:** voz en off, o el tipo de tendencia a buscar (no inventes nombres de canciones).
5. **Copy listo para pegar:** gancho → desarrollo breve → llamado a la acción →
   pregunta para que comenten. En un bloque de código para copiarlo fácil.
6. **Indicaciones visuales:** fondo, dónde va el verde, tipografía, composición
   y animación, siguiendo la sección 1.
7. **Hashtags:** **máximo 5** (el límite actual de Instagram). Siempre
   #FutFinder, más 2 de nicho y 1 o 2 locales, rotando del banco.
8. **Historia de apoyo:** una idea de historia (encuesta, pregunta o cuenta
   regresiva) para promover la pieza.

**Banco de hashtags:**
- Marca: #FutFinder
- Nicho: #FutbolAmateur #Pichanga #Futbolito #BabyFutbol #Futbol7 #FutbolConAmigos
- Local: #FutbolChile #FutbolSantiago y la comuna que corresponda (#Ñuñoa #Maipu #LaFlorida #Providencia #PuenteAlto…)

## 5. Ejemplo de referencia

> **Pieza 1 · Reel de 12 s · Pilar 1 · Objetivo: alcance · jueves 20:30**
> Ganchos: «Jueves 21:00: "¿Quién se baja?" 💀» / «El amigo que dice "voy"…» / «POV: faltan dos y es hoy»
> Escenas (animación, sin grabar): un chat de grupo dibujado que se va vaciando
> («me bajo», «no alcanzo», «sorry») → texto grande «Faltan 2. Es hoy.» →
> captura de FutFinder llenando los cupos → el pin se asienta y el nombre se desliza.
> Copy: «Todos tenemos ese amigo que dice "voy" y desaparece 👻 Con FutFinder
> completas el equipo con gente cerca de ti y queda registrado quién llega de
> verdad. Muy pronto en tu teléfono: síguenos y te avisamos 🔔 ¿A quién etiquetarías? 👇»
> #FutFinder #Pichanga #FutbolAmateur #FutbolChile #Futbolito

## 6. Configuración del perfil (ya decidida)

- Nombre del perfil: `FutFinder · Partidos y pichangas`
- Foto: `assets/icon.png`, el pin sin el nombre.
- Bio recomendada:
  ```
  ¿Te falta uno pa' la pichanga? ⚽
  Encuentra partidos y jugadores cerca de ti 📍
  Quien llega, suma ✅
  🔔 Muy pronto en App Store y Google Play
  ```
  Cuando la app salga, la última línea pasa a «👇 Descarga gratis».
- Highlights: Cómo funciona · Partidos · Clubes · Comunidad · Ayuda (portadas
  con fondo `#0A0C0A` e ícono de línea en `#55DF69`).

## Datos de la cuenta

Actualiza esta sección cuando el usuario conteste. Lo que esté «por confirmar»
se pregunta antes del primer calendario.

Respuestas del 2026-11-30:

- **Estado del lanzamiento:** la app **todavía no está en las tiendas**. Primero
  se conecta el banco con Flow y después se sube a App Store y Google Play; no
  hay fecha fija. Mientras tanto la cuenta está en **fase de prelanzamiento**:
  - Llamado a la acción: «Síguenos y activa las notificaciones: te avisamos el
    día que salga» (y www.futfinder.cl en la bio). **Nunca** «descárgala» ni
    enlaces a las tiendas hasta que el usuario confirme que la app salió.
  - No anuncies una fecha de lanzamiento que el usuario no haya dado.
  - Cuando el usuario diga que la app salió, cambia el llamado a la acción a
    «Descarga gratis» y actualiza esta sección.
- **Público inicial:** los jugadores que **buscan gente para completar su
  partido** y los que **buscan un partido donde jugar** (las dos caras del
  mismo problema). Clubes, desafíos y canchas pasan a segundo plano: el pilar
  2 se concentra en publicar un partido, llenar cupos, inscribirse y el Trust.
  Zona: Chile, sin una comuna en particular.
- **Recursos de producción:** **nadie graba ni da la cara**, y el usuario
  quiere automatizarlo. Por eso las piezas se diseñan para hacerse sin
  filmar: carruseles con texto y capturas de la app, Reels de animación con
  texto, capturas y transiciones (sin video de cancha), y memes o «POV» con
  texto sobre fondo de marca. No propongas tomas que exijan grabar personas o
  canchas salvo como idea opcional marcada así.

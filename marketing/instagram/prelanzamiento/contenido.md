# Campaña de prelanzamiento de @futfinder.cl

Preparada el 2026-12-07. **No se publica nada** hasta que Vicente tenga una
fecha estimada de salida. Ese día se fija el **día D** (el lanzamiento en las
tiendas) y cada pieza toma su fecha de esta tabla.

**Objetivo:** que la gente siga la cuenta y active las notificaciones antes de
que salga la app, para tener audiencia el día D. Hasta el D el llamado es
«Síguenos y te avisamos el día que salga» o «comenta»; **nunca «descárgala»**.
Desde el D, «Descárgala: link en la bio».

**Pantallas reales.** Toda pantalla de la app que aparece en una pieza es una
captura de la app de verdad, con datos de ejemplo, sacada con
`marketing/instagram/capturas/` (ver su README). Las conversaciones de grupo
del «problema» son ilustraciones de un chat cualquiera, no la app.

## Antes de publicar (cuando haya fecha)

Los Reels hechos con grabación real (el 16) se rehacen así: `node
marketing/instagram/capturas/grabar.mjs publicar` y después `node
marketing/instagram/componer-reel.mjs marketing/instagram/prelanzamiento/16-reel-publicar.mjs`.
Si la app cambió y el guion ya no encuentra un botón, ajustar
`capturas/guiones.mjs`; si cambian los segundos, los tramos de la pieza .mjs.

1. Revisar que la app no haya cambiado: volver a sacar las capturas
   (`node marketing/instagram/capturas/capturar.mjs`) y volver a generar
   (`node marketing/instagram/render.mjs marketing/instagram/prelanzamiento` y
   también `…/fijadas`). Mirar las láminas: si una pantalla cambió, ajustar la
   pieza.
2. Confirmar con Vicente si la descarga es **gratis**: hoy ninguna pieza lo
   dice. Si lo es, sumarlo a las piezas 14 y 15 y a la bio.
3. Convertir la columna «Día» en fechas reales y publicar pieza por pieza con
   `publicar:` (Composio), con el sí de Vicente en cada una.

## Calendario

D = día del lanzamiento. Horario base: 20:30 (de martes a jueves rinde mejor;
el viernes, 19:00).

| Día | Pieza | Formato | Fase | Objetivo |
|---|---|---|---|---|
| D-28 | Fijada 3 · ¿Tienes club y no encuentras rivales? (`../fijadas/`) | Carrusel | Expectativa | Fijar |
| D-27 | Fijada 2 · ¿No tienes con quién jugar? | Carrusel | Expectativa | Fijar |
| D-26 | Fijada 1 · ¿Te faltan jugadores? | Reel | Expectativa | Fijar y alcance |
| D-25 | 04 · POV: el que dijo «voy fijo» | Reel | Expectativa | Alcance |
| D-21 | 05 · Los 6 que nunca faltan en una pichanga | Carrusel | Expectativa | Compartidos y etiquetas |
| D-18 | 06 · Así se ve FutFinder por dentro | Carrusel | Expectativa | Primer vistazo de la app |
| D-14 | 07 · Publica tu partido en 3 pasos | Carrusel | Así funciona | Guardados |
| D-13 | 16 · Reel «Publica tu partido» (grabación real del asistente) | Reel | Así funciona | Guardados y alcance |
| D-12 | 08 · ¿Qué es el TrueScore? | Carrusel | Así funciona | Guardados |
| D-10 | 09 · Desafía a otro club | Carrusel | Así funciona | Clubes |
| D-8 | 10 · Súmate a un partido en 3 toques | Reel | Así funciona | Alcance |
| D-7 | 11 · Faltan 7 días: preguntas frecuentes | Carrusel | Cuenta regresiva | Comentarios |
| D-3 | 12 · Faltan 3 días | Imagen | Cuenta regresiva | Recordatorio |
| D-1 | 13 · Mañana | Imagen | Cuenta regresiva | Recordatorio |
| D | 14 · Ya está disponible | Reel | Lanzamiento | Descargas |
| D+1 | 15 · Empieza en 3 pasos | Carrusel | Lanzamiento | Descargas |

Las fijadas se fijan en orden 3 → 2 → 1 (Instagram pone a la izquierda la
última que se fija). Al publicarlas en D-28, D-27 y D-26 quedan además en ese
orden en la grilla.

**Historias:** todos los días desde D-28, una o dos. Ideas: compartir la
pieza del día; encuesta «¿Te ha pasado?» con el problema de cada fijada;
pregunta «¿Qué le pedirías a una app de pichangas?»; desde D-7, el sticker de
**cuenta regresiva** a la hora del lanzamiento (quien lo toca recibe el aviso).

## Copy de cada pieza

Máximo 5 hashtags. El copy de las fijadas está en `../fijadas/contenido.md`.

### 04 · Reel «POV: el que dijo voy fijo» (D-25)

Audio: tendencia de suspenso o «plot twist» que se elige en Instagram.

```
Lunes: «voy fijo» 💪
Jueves 20:45: «me salió algo» 😓

Todos tenemos uno. En FutFinder, el que se baja se nota: el TrueScore baja si te sales o no vas sin avisar.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

Etiqueta al que siempre dice «voy fijo» 👇

#FutFinder #Pichanga #FutbolAmateur #FutbolChile #Futbolito
```

### 05 · Carrusel «Los 6 que nunca faltan» (D-21)

```
Toda pichanga tiene estos 6. ¿Cuál eres tú? 👀

Desliza y etiqueta a tu grupo. Spoiler: para el número 6 viene algo bueno.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

#FutFinder #Pichanga #FutbolConAmigos #FutbolAmateur #FutbolChile
```

### 06 · Carrusel «Así se ve FutFinder por dentro» (D-18)

```
Primer vistazo 👀 Así se ve FutFinder por dentro.

Los partidos cerca de ti, unirte con un toque, el chat con los que van y tu club, todo en una app.

📲 Ya casi está lista. Síguenos y activa las notificaciones: te avisamos el día que salga 🔔

¿Qué es lo primero que harías? 👇

#FutFinder #FutbolAmateur #Pichanga #FutbolChile #Futbol7
```

### 07 · Carrusel «Publica tu partido en 3 pasos» (D-14)

```
¿Te faltan jugadores? Publica tu partido y deja que se sumen los que están cerca ⚽

1️⃣ Dices cuántos juegan y cuántos faltan
2️⃣ Te llega un aviso por cada uno que se une
3️⃣ Coordinan en el chat del partido

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

Guárdalo para el próximo jueves 📌

#FutFinder #Pichanga #FutbolAmateur #FutbolSantiago #Futbolito
```

### 16 · Reel «Publica tu partido» (D-13)

Es la **grabación real** del asistente de la app, de principio a fin, con un
título por paso. Se arma con `componer-reel.mjs` (ver más abajo). Audio:
tendencia tranquila y rítmica; el video no tiene voz.

```
¿Te faltan jugadores? Así publicas tu partido en FutFinder ⚽

1️⃣ Fútbol 5, 7 u 11, cuántos juegan y cuántos te faltan
2️⃣ Cuota, nivel, duración y, si quieres, TrueScore mínimo y rango de edad
3️⃣ Cancha, ubicación, día y hora
4️⃣ Aprobación inmediata o manual, y recordatorio 1 h antes
5️⃣ Tu nómina: los que ya van, con su cuenta o su nombre

Los cupos libres son los que se publican y aparecen en Partidos para los jugadores cerca.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

Guárdalo para el próximo partido 📌

#FutFinder #Pichanga #FutbolAmateur #FutbolSantiago #Futbolito
```

### 08 · Carrusel «¿Qué es el TrueScore?» (D-12)

```
¿Qué es el TrueScore? 🛡️

Es tu reputación en FutFinder: sube cada vez que asistes a tiempo y más con cada partido verificado. Baja si te sales, llegas tarde o no vas sin avisar. Y los organizadores lo ven.

Aquí el que llega, suma.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

¿Cuánto tendrías tú? 👇

#FutFinder #FutbolAmateur #Pichanga #FutbolChile #FutbolConAmigos
```

### 09 · Carrusel «Desafía a otro club» (D-10)

```
¿Tu club juega siempre contra los mismos? 😴

En FutFinder ves los rivales cercanos en la ficha de tu club, tocas «Desafiar», propones fecha y hora, y si aceptan queda armado el partido.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

¿A qué club desafiarías? 👇

#FutFinder #FutbolAmateur #Futbol7 #FutbolChile #ClubDeFutbol
```

### 10 · Reel «Súmate a un partido en 3 toques» (D-8)

Audio: tendencia rápida y alegre, cortes al ritmo.

```
¿Quieres jugar hoy y no tienes con quién? ⚽

Abres Partidos, eliges uno, «Unirme al partido» y listo: tu cupo queda confirmado al instante y ya estás en el chat del partido.

📲 Muy pronto en App Store y Google Play. Síguenos y te avisamos 🔔

#FutFinder #Pichanga #FutbolAmateur #FutbolSantiago #Futbolito
```

### 11 · Carrusel «Faltan 7 días: preguntas frecuentes» (D-7)

```
Faltan 7 días ⏳ Respondimos lo que más nos están preguntando.

¿Te quedó otra duda? Déjala en los comentarios y te respondemos 👇

🔔 Activa las notificaciones para enterarte el día que salga.

#FutFinder #FutbolAmateur #Pichanga #FutbolChile #Futbolito
```

### 12 · Imagen «Faltan 3 días» (D-3)

```
3 días ⏳

Activa las notificaciones y avísale a tu grupo: se viene FutFinder.

#FutFinder #Pichanga #FutbolAmateur #FutbolChile
```

### 13 · Imagen «Mañana» (D-1)

```
Mañana 🔥

FutFinder llega a App Store y Google Play. Prepara al grupo ⚽

Activa las notificaciones para ser de los primeros 🔔

#FutFinder #Pichanga #FutbolAmateur #FutbolChile
```

### 14 · Reel «Ya está disponible» (D)

```
Ya está disponible 🎉

FutFinder llegó a App Store y Google Play: partidos cerca de ti, súmate con un toque, arma tu club y que el que llega, sume.

👆 Descárgala desde el link de la bio.

Etiqueta a tu grupo de la pichanga 👇

#FutFinder #Pichanga #FutbolAmateur #FutbolChile #Futbolito
```

### 15 · Carrusel «Empieza en 3 pasos» (D+1)

```
De cero a la cancha, hoy mismo ⚽

1️⃣ Descárgala (link en la bio)
2️⃣ Crea tu perfil
3️⃣ Súmate a un partido o publica el tuyo

Nos vemos en la cancha.

#FutFinder #Pichanga #FutbolAmateur #FutbolChile #Futbol7
```

## Publicación

| Pieza | Fecha | Link |
|---|---|---|
| (se completa al publicar) | | |

# Grilla del perfil: una sola imagen en 3 posts

Una cancha vista desde arriba con el logo de FutFinder al centro, partida en
tres posts. Fijados en la fila de arriba del perfil, se ven como **una sola
foto grande**: el pin y la palabra «FutFinder» cruzan de un post al otro.

Archivos: `marketing/instagram/salida/perfil/grilla-logo-01.png` (izquierda),
`-02.png` (centro) y `-03.png` (derecha). Se regeneran con
`node marketing/instagram/render.mjs marketing/instagram/perfil`.

**Por qué calzan:** la grilla del perfil muestra cada post de 4:5 recortado a
3:4, o sea, solo los 1012 px del centro. El generador parte la imagen
justo en esos cortes, así que en el perfil las tres partes quedan pegadas. Al
abrir un post suelto se ven 34 px más por lado, y es normal que ahí la palabra
aparezca cortada.

## Orden: al revés

Instagram pone arriba a la izquierda lo último que se publica:

1. Primero `grilla-logo-03.png` (derecha: «…nder»)
2. Después `grilla-logo-02.png` (centro: «utFi…»)
3. Al final `grilla-logo-01.png` (izquierda: el pin)

Publícalos seguidos, como **foto suelta** (de a una, no como carrusel) y
**en su formato original, sin zoom**:

- En instagram.com, en el paso «Recortar», toca el ícono de las dos esquinas
  (abajo a la izquierda) y elige **«Original»**. Por defecto Instagram la deja
  en **1:1** (cuadrado): eso le corta arriba y abajo, y después la grilla le
  corta los lados, así que el logo queda partido y no calza (pasó el
  2026-12-07: se veía «utFir» en vez de «FutFinder»).
- En el teléfono, en la vista previa, toca el ícono de expandir (abajo a la
  izquierda de la foto) hasta que se vea la imagen completa, no el cuadrado.

Una vez publicado no se puede cambiar el recorte: si salió en cuadrado, hay que
borrarlo y volver a subirlo.

## Fijarlos

Para que la imagen quede siempre arriba, **fija los tres** (⋯ → Fijar en tu
perfil). Como se pueden fijar solo 3, primero quita el carrusel de
presentación. Fíjalos en el mismo orden en que los publicaste (derecha, centro,
izquierda) y entra al perfil para confirmar que quedó pin · Fut · Finder. Si
quedan en otro orden, quita los tres y vuelve a fijarlos.

## Copy

Cada uno sale suelto en el feed, así que el copy explica que es parte de algo
más grande.

**Derecha (se publica primero)**
```
✅ Suma reputación: aquí el que llega, sube.

Esto es 1 de 3. Entra a nuestro perfil para ver la imagen completa 👀
```
#FutFinder #FutbolAmateur #Pichanga #FutbolChile

**Centro (segundo)**
```
⚽ Completa tu equipo con jugadores cerca de ti.

2 de 3. La imagen completa está en nuestro perfil 👀
```
#FutFinder #Pichanga #Futbolito #FutbolChile

**Izquierda (último)**
```
📍 Encuentra un partido cerca de ti.

Esto es FutFinder: la app para completar tu pichanga o encontrar una. Muy pronto en App Store y Google Play. Activa las notificaciones 🔔

Entra al perfil y mira la imagen completa 👀
```
#FutFinder #FutbolAmateur #Pichanga #FutbolChile

# Instagram de FutFinder (@futfinder.cl)

Las piezas se diseñan en HTML con la marca de la app y se convierten en
archivos listos para subir: PNG de 1080×1350 para los carruseles y MP4 de
1080×1920 para los Reels.

```
marketing/instagram/
├── marca.css        colores (los de src/theme/colors.js), Manrope y componentes
├── editorial.css    estilo editorial (2026-12-07): títulos gigantes, manchas, píldoras, un acento por pieza
├── marca.js         el pin del logo y el control de las animaciones
├── plantillas/      carruseles modelo del estilo editorial, para copiar
├── capturas/        capturas REALES de la app (base local + cuentas demo); ver su README
├── fijadas/         las 3 publicaciones fijadas del perfil y su copy
├── prelanzamiento/  la campaña antes de que salga la app: calendario D-28 → D+1 y copy
├── render.mjs       HTML → PNG / MP4 (Chrome + ffmpeg)
├── preparar-subida.mjs  PNG → JPEG y URL pública temporal, para publicar por Composio
├── semanas/<lunes>/ las piezas .html de la semana y su contenido.md (copy, horarios, hashtags)
└── salida/          lo generado; no se versiona
```

## Generar una semana

```bash
node marketing/instagram/render.mjs marketing/instagram/semanas/2026-12-01
```

Necesita Google Chrome instalado y `ffmpeg` (`brew install ffmpeg`). Para
generar una sola pieza, agrega su nombre de archivo al final.

## Hacer una pieza nueva

Toda pieza nueva carga `marca.css` y después `editorial.css`, y pone en el
`<body>` un acento: `acento-violeta`, `acento-celeste` o `acento-coral`. El
verde sigue siendo la marca. Parte copiando una pieza de `plantillas/`; las
reglas completas están en la skill `instagram`.

- **Carrusel:** `<meta name="pieza" content="carrusel">` y una
  `<section class="slide">` por slide.
- **Panorama para la grilla del perfil:** `<meta name="pieza" content="panorama">`
  y `<meta name="posts" content="3">`. Se diseña un solo lienzo de 3104×1350;
  el generador lo parte en 3 PNG que en el perfil se ven pegados. Ejemplo:
  `perfil/grilla-logo.html`.
- **Reel:** `<meta name="pieza" content="reel">`, `<meta name="duracion" content="12">`
  (segundos) y `<meta name="portada" content="4000">` (milisegundo que sale como
  portada). Las animaciones son CSS con `animation-delay` absoluto desde el
  segundo 0; el generador las congela cuadro a cuadro.

La regla de marca para animar el logo: primero se asienta el pin y después se
desliza el texto, sin halo, brillo ni pulso.

El contenido de cada semana lo prepara la skill `instagram`
(`.claude/skills/instagram/SKILL.md`): en Claude Code basta con pedir «semana».

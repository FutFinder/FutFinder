/*
 * Piezas de marca que se repiten: el pin de assets/icon.png en SVG y el logo
 * «FutFinder». En el HTML basta con <span data-pin></span> o
 * <div class="logo" data-logo></div>.
 *
 * window.__seek(ms) congela todas las animaciones CSS en ese instante: lo usa
 * render.mjs para sacar cada cuadro de un Reel sin depender del reloj.
 */
const PIN = `<svg viewBox="262 200 500 620" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M512 782 C 420 690, 302 560, 302 447 A 210 210 0 0 1 722 447 C 722 560, 604 690, 512 782 Z"
        stroke="#55DF69" stroke-width="36" stroke-linejoin="round"/>
  <circle cx="512" cy="447" r="110" stroke="#55DF69" stroke-width="20"/>
  <polygon points="512,387 562,422 542,477 482,477 462,422" fill="#55DF69"/>
</svg>`;

function pintarMarca() {
  document.querySelectorAll('[data-pin]').forEach((el) => { el.innerHTML = PIN; });
  document.querySelectorAll('[data-logo]').forEach((el) => {
    el.innerHTML = `<span class="logo-pin">${PIN}</span><span class="logo-texto">Fut<i>Finder</i></span>`;
  });
}
pintarMarca();

window.__seek = (ms) => {
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = ms;
  }
};

// Reel «Publica tu partido»: la grabación REAL del asistente de publicar
// (capturas/grabar.mjs publicar) dentro de las capas de capas/16-reel-publicar.html.
// Se arma con: node marketing/instagram/componer-reel.mjs marketing/instagram/prelanzamiento/16-reel-publicar.mjs
//
// Cada tramo: qué capa va encima, desde/hasta qué segundo de la grabación,
// a qué velocidad y qué franja vertical del teléfono se ve (y, en píxeles de
// la captura de 1170×2532; la franja mide 1170×1326). Los segundos salen de
// las marcas de salida/grabaciones/publicar.json.
export default {
  grabacion: 'publicar',
  capas: 'capas/16-reel-publicar.html',
  tramos: [
    { capa: 0, dur: 2.4 },
    { capa: 1, marca: 'modalidad', hasta: 'cuota', vel: 1.6, y: 200 },
    { capa: 2, marca: 'cuota', hasta: 'truescore', vel: 2.0, y: 600 },
    { capa: 3, marca: 'truescore', hasta: 'descripcion', vel: 1.6, y: 600 },
    { capa: 4, marca: 'descripcion', hasta: 'donde', vel: 2.2, y: 600, cortar: 0.6 },
    { capa: 5, marca: 'donde', hasta: 'comuna', vel: 2.4, y: 200 },
    { capa: 6, marca: 'comuna', hasta: 'paso3', vel: 1.6, y: 600, cortar: 0.5 },
    { capa: 7, marca: 'paso3', hasta: 'nomina', vel: 2.2, y: 200 },
    { capa: 8, marca: 'nomina', hasta: 'publicado', vel: 2.2, y: 1150, cortar: 2.9 },
    { capa: 9, marca: 'publicado', dur: 3.4, vel: 1.0, y: 150 },
    { capa: 10, dur: 2.6 },
  ],
};

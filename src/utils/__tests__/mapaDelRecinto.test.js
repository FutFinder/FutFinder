/**
 * La ficha del recinto muestra un mapa de verdad, no un punto en negro.
 *
 * Revisión como jugador (2026-11-30, prioridad media): la sección
 * «Ubicación» era un recuadro negro con un punto verde, sin calles. Ahora es
 * una imagen estática de Mapbox (la misma cuenta del buscador de
 * direcciones), con el alfiler en el recinto. Sin coordenadas o sin token se
 * deja el recuadro de siempre.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { urlMapaEstatico } = require('../mapaEstatico.js');

test('arma la imagen centrada en el recinto, con el alfiler verde de la marca', () => {
  const url = urlMapaEstatico({ latitud: -33.45, longitud: -70.6 }, 'pk.prueba');
  assert.ok(url.startsWith('https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/'));
  assert.match(url, /pin-s\+55DF69\(-70\.6,-33\.45\)/);
  assert.match(url, /\/-70\.6,-33\.45,14,0\/600x240@2x\?access_token=pk\.prueba$/);
});

test('sin coordenadas válidas o sin token, no hay imagen', () => {
  assert.equal(urlMapaEstatico({ latitud: null, longitud: -70 }, 'pk'), null);
  assert.equal(urlMapaEstatico({ latitud: 0, longitud: 0 }, 'pk'), null);
  assert.equal(urlMapaEstatico({ latitud: 120, longitud: -70 }, 'pk'), null);
  assert.equal(urlMapaEstatico({ latitud: -33.4, longitud: -70.6 }, ''), null);
  assert.equal(urlMapaEstatico(null, 'pk'), null);
});

test('la ficha del recinto la usa', () => {
  const ficha = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'ComplejoDetailScreen.js'), 'utf8');
  assert.match(ficha, /urlMapaEstatico\(complejo, process\.env\.EXPO_PUBLIC_MAPBOX_TOKEN\)/);
});

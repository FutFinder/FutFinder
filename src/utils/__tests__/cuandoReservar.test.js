/**
 * Reservas: un solo «¿Cuándo?» (día + hora) en vez del chip fijo «Libre hoy».
 *
 * Pendiente de la revisión como jugador (2026-12-01). El chip sólo sabía
 * filtrar «alguna hora libre hoy»; ahora se elige un día (hoy y los seis
 * siguientes) y, si se quiere, una hora, y el servidor devuelve sólo los
 * recintos con esa hora libre (`complejos_libres_en`, migración 207).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  diasParaElegir,
  HORAS_PARA_ELEGIR,
  etiquetaCuando,
} = require('../cuandoReservar.js');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('se ofrecen dos semanas, y dos días del mismo nombre se distinguen por el número', () => {
  const dias = diasParaElegir('2026-12-01'); // martes
  assert.equal(dias.length, 14);
  assert.deepEqual(dias[0], { fecha: '2026-12-01', label: 'Hoy' });
  assert.deepEqual(dias[1], { fecha: '2026-12-02', label: 'Mañana' });
  assert.deepEqual(dias[2], { fecha: '2026-12-03', label: 'Jue 3' });
  assert.deepEqual(dias[6], { fecha: '2026-12-07', label: 'Lun 7' });
  assert.deepEqual(dias[13], { fecha: '2026-12-14', label: 'Lun 14' });
  assert.equal(new Set(dias.map((d) => d.label)).size, 14);
});

test('los días cruzan bien el fin de mes y de año', () => {
  const dias = diasParaElegir('2026-12-30');
  assert.deepEqual(dias.map((d) => d.fecha).slice(0, 4), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});

test('las horas van de 08:00 a 23:00, en punto', () => {
  assert.equal(HORAS_PARA_ELEGIR[0], '08:00');
  assert.equal(HORAS_PARA_ELEGIR[HORAS_PARA_ELEGIR.length - 1], '23:00');
  assert.equal(HORAS_PARA_ELEGIR.length, 16);
});

test('la etiqueta del chip dice lo elegido', () => {
  const hoy = '2026-12-01';
  assert.equal(etiquetaCuando(null, hoy), '¿Cuándo?');
  assert.equal(etiquetaCuando({ fecha: hoy, hora: null }, hoy), 'Hoy');
  assert.equal(etiquetaCuando({ fecha: hoy, hora: '20:00' }, hoy), 'Hoy · 20:00');
  assert.equal(etiquetaCuando({ fecha: '2026-12-02', hora: '19:00' }, hoy), 'Mañana · 19:00');
  assert.equal(etiquetaCuando({ fecha: '2026-12-03', hora: '21:00' }, hoy), 'Jue 3 · 21:00');
});

test('el servicio le pregunta al servidor por ese día y esa hora', () => {
  const servicio = leer('src/services/reservas.js');
  assert.match(servicio, /export async function listComplejosLibresEn\(/);
  assert.match(servicio, /supabase\.rpc\('complejos_libres_en'/);
});

test('la portada de Reservas usa «¿Cuándo?» y ya no el chip «Libre hoy»', () => {
  const pantalla = leer('src/screens/ReservasScreen.js');
  assert.doesNotMatch(pantalla, /label="Libre hoy"/);
  assert.match(pantalla, /etiquetaCuando\(cuando, /);
  assert.match(pantalla, /listComplejosLibresEn\(/);
});

test('sin recintos libres a esa hora, el vacío lo dice así y no habla de «filtros»', () => {
  const pantalla = leer('src/screens/ReservasScreen.js');
  assert.match(pantalla, /Ningún recinto tiene esa hora libre\. Prueba otra hora u otro día\./);
});

/**
 * Los filtros de Reservas dicen lo que hacen y filtran toda la pantalla.
 *
 * Encontrado en la revisión como jugador (2026-11-30):
 *   - El filtro «Hoy · 20:00» en realidad dejaba los recintos con ALGUNA hora
 *     libre hoy, a cualquier hora: el «20:00» estaba escrito a mano.
 *   - «Juega hoy · horas libres» se armaba con todos los recintos, sin mirar
 *     los filtros: con «Hasta $30.000» encendido seguía ofreciendo una de
 *     $45.000, y con «Hoy · 20:00» seguía mostrando las 15:00.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'ReservasScreen.js'), 'utf8');

test('el filtro de hoy no promete una hora que no filtra', () => {
  assert.ok(!fuente.includes('label="Hoy · 20:00"'));
  assert.match(fuente, /label="Libre hoy"/);
});

test('«Juega hoy» sale de los recintos ya filtrados', () => {
  assert.match(fuente, /const horasHoy = useMemo\(\(\) => horasLibresDeHoy\(complejosFiltrados\), \[complejosFiltrados\]\)/);
  assert.ok(!/setHorasHoy\(/.test(fuente), 'queda una copia de las horas que no mira los filtros');
});

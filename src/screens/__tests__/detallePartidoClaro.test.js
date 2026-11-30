/**
 * El detalle del partido dice lo importante arriba y no repite.
 *
 * Encontrado en la revisión como jugador (2026-11-30):
 *   - Un partido terminado sólo lo decía a media página, en «Por qué no
 *     puedes unirte».
 *   - Esa sección le aparecía al ORGANIZADOR, que no se une a su partido.
 *   - Modalidad, nivel y duración salían dos veces: en las etiquetas y las
 *     celdas de arriba, y otra vez en «Detalles del partido».
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'MatchDetailScreen.js'), 'utf8');

test('un partido terminado lo dice arriba, antes de las celdas', () => {
  const aviso = fuente.indexOf("title=\"Este partido ya terminó\"");
  const celdas = fuente.indexOf('{/* Celdas de resumen */}');
  assert.ok(aviso > -1, 'falta el aviso de partido terminado');
  assert.ok(aviso < celdas, 'el aviso de terminado tiene que ir antes de las celdas');
});

test('«Por qué no puedes unirte» no le sale al organizador ni a un partido terminado o cancelado', () => {
  const i = fuente.indexOf('<Section label="Por qué no puedes unirte">');
  assert.ok(i > -1);
  const condicion = fuente.slice(fuente.lastIndexOf('{block', i), i);
  assert.match(condicion, /!isOrganizer/);
  assert.match(condicion, /BLOQUEOS_CON_AVISO_ARRIBA/);
  assert.match(fuente, /const BLOQUEOS_CON_AVISO_ARRIBA = new Set\(\['finalizado', 'cancelado'\]\)/);
});

test('«Detalles del partido» no repite lo que ya está arriba', () => {
  const i = fuente.indexOf('<Section label="Detalles del partido">');
  const bloque = fuente.slice(i, fuente.indexOf('</Section>', i));
  for (const repetido of ['label="Modalidad"', 'label="Nivel"', 'label="Duración"']) {
    assert.ok(!bloque.includes(repetido), `«Detalles del partido» repite ${repetido}`);
  }
});

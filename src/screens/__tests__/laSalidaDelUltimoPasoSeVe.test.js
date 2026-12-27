/**
 * Publicar con jugadores sin nombre: la pantalla sube al inicio de «Tus
 * jugadores», pero el motivo y el botón «No sé quiénes son» iban DEBAJO de la
 * lista, fuera de pantalla (prueba en la app, 2026-12-26).
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('el motivo y la salida van antes de la lista de asientos', () => {
  const src = fs.readFileSync(path.join(__dirname, '../PublishMatchScreen.js'), 'utf8');
  const bloque = src.slice(src.indexOf("registerPos('asientos')"));
  const lista = bloque.indexOf('<ListaDeAsientos');
  assert.ok(lista > 0);
  for (const pieza of ['{errors.asientos}</ErrorHint>', 'No sé quiénes son']) {
    const en = bloque.indexOf(pieza);
    assert.ok(en > 0 && en < lista, `${pieza} quedó después de la lista`);
  }
});

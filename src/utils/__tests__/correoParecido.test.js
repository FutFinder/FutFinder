/** Se ejecuta con: npm test */

const test = require('node:test');
const assert = require('node:assert/strict');

let correoSugerido;
test.before(async () => {
  ({ correoSugerido } = await import('../correoParecido.js'));
});

test('propone el dominio que se quiso escribir', () => {
  assert.equal(correoSugerido('ana@gmial.com'), 'ana@gmail.com');
  assert.equal(correoSugerido('ana@gmail.con'), 'ana@gmail.com');
  assert.equal(correoSugerido('ana@gmail.co'), 'ana@gmail.com');
  assert.equal(correoSugerido('ana@gmail.cl'), 'ana@gmail.com');
  assert.equal(correoSugerido(' Ana@Hotmial.com '), 'Ana@hotmail.com');
  assert.equal(correoSugerido('ana@hotmaill.cl'), 'ana@hotmail.cl');
});

test('no corrige un correo que está bien', () => {
  for (const c of ['a@gmail.com', 'a@ymail.com', 'a@hotmail.cl', 'a@yahoo.es', 'a@usach.cl', 'a@futfinder.cl']) {
    assert.equal(correoSugerido(c), null, c);
  }
});

test('un correo a medio escribir no rompe nada', () => {
  for (const c of ['', null, undefined, 'ana', '@gmial.com', 'ana@']) assert.equal(correoSugerido(c), null);
});

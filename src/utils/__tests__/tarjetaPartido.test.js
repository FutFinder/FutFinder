/** Se ejecuta con: npm test */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let textosDeTarjeta;
test.before(async () => {
  ({ textosDeTarjeta } = await import('../tarjetaPartido.js'));
});

test('quien ya está dentro de un partido completo no ve «Lista de espera»', () => {
  assert.deepEqual(textosDeTarjeta({ lleno: true, inscrito: true }), { estado: 'INSCRITO', boton: 'Inscrito ✓' });
  assert.equal(textosDeTarjeta({ lleno: true }).boton, 'Lista de espera');
  assert.equal(textosDeTarjeta({ manual: true }).boton, 'Solicitar cupo');
  assert.equal(textosDeTarjeta().boton, 'Unirme al partido');
});

test('el botón de la tarjeta siempre lleva al partido: nunca queda apagado', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../components/home/MatchCard.js'), 'utf8');
  assert.doesNotMatch(src, /disabled=/);
});

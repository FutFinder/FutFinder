const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8').replace(/\/\/[^\n]*/g, '');

test('«Mi saldo» no espera al medio de pago para mostrar el saldo', () => {
  const pantalla = leer('screens/SaldoScreen.js');
  const juntas = pantalla.match(/Promise\.all\(\[[^\]]*\]\)/g) || [];
  assert.ok(juntas.some((j) => j.includes('getMiBalance()')));
  for (const j of juntas) assert.ok(!j.includes('estadoPasarela'), j);
  assert.match(pantalla, /estadoPasarela\(\)\.then/);
});

test('preguntar por el medio de pago tiene un tiempo máximo', () => {
  const pagos = leer('services/pagos.js');
  const cuerpo = pagos.slice(pagos.indexOf('export async function estadoPasarela'));
  assert.match(cuerpo.slice(0, 700), /conLimite\(/);
});

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  guardarCapitan, leerCapitan, olvidarCapitan, claveDeReserva,
} = require('../capitanElegido.js');

test('el capitán elegido se lee solo para la reserva en que se eligió', () => {
  const clave = claveDeReserva('k1', '2026-12-09', '16:00:00');
  assert.equal(clave, 'k1|2026-12-09|16:00');
  guardarCapitan({ userId: 'u2', nombre: 'diego' }, clave);
  assert.deepEqual(leerCapitan(clave), { userId: 'u2', nombre: 'diego' });
  // Otra hora u otra cancha: no se arrastra al capitán de antes.
  assert.equal(leerCapitan(claveDeReserva('k1', '2026-12-09', '17:00')), null);
  olvidarCapitan();
  assert.equal(leerCapitan(clave), null);
});

test('sin userId no se guarda nada', () => {
  guardarCapitan({ nombre: 'sin id' }, 'x');
  assert.equal(leerCapitan('x'), null);
});

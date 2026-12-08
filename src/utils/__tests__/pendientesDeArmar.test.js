const test = require('node:test');
const assert = require('node:assert/strict');

const { pendientesDeArmar, textoDePendiente } = require('../misReservas.js');

const ahora = new Date('2026-12-08T01:00:00Z');

test('solo las que se están armando, vigentes y no rechazadas, la más próxima primero', () => {
  const lista = [
    { id: 'a', estado: 'armando', inicio: '2026-12-10T19:00:00Z' },
    { id: 'b', estado: 'confirmada', inicio: '2026-12-09T19:00:00Z' },
    { id: 'c', estado: 'armando', inicio: '2026-12-09T19:00:00Z' },
    { id: 'd', estado: 'armando', inicio: '2026-12-07T19:00:00Z' }, // ya pasó
    { id: 'e', estado: 'armando', inicio: '2026-12-11T19:00:00Z', miEstado: 'rechazado' },
    { id: 'f', estado: 'cancelada', inicio: '2026-12-11T19:00:00Z' },
  ];
  assert.deepEqual(pendientesDeArmar(lista, ahora).map((r) => r.id), ['c', 'a']);
  assert.deepEqual(pendientesDeArmar(null, ahora), []);
});

test('el texto dice qué falta desde quien mira', () => {
  assert.equal(
    textoDePendiente({ modalidad: 'capitanes', listos: 1, soyOrganizador: true }),
    'Pagaste tu mitad · falta que el otro capitán pague la suya'
  );
  assert.equal(
    textoDePendiente({ modalidad: 'capitanes', listos: 1, soyOrganizador: false }),
    'El otro capitán ya pagó · falta tu mitad'
  );
  assert.equal(
    textoDePendiente({ modalidad: 'capitanes', listos: 0, soyOrganizador: false }),
    'Te eligieron de capitán · falta tu mitad'
  );
  assert.equal(textoDePendiente({ modalidad: 'jugadores', listos: 3, cupos: 10 }), '3 de 10 pusieron su parte');
});

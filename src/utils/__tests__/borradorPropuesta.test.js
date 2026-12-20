const test = require('node:test');
const assert = require('node:assert/strict');

const {
  VIGENCIA_BORRADOR_MS,
  guardarBorradorPropuesta,
  tomarBorradorPropuesta,
  olvidarBorradorPropuesta,
} = require('../borradorPropuesta.js');

test('EL BORRADOR DE LA PROPUESTA SE TOMA UNA SOLA VEZ Y POR DESAFÍO', () => {
  assert.equal(guardarBorradorPropuesta('d1', { modalidad: 'futbol5', cuposPorClub: '8' }, 1000), true);
  assert.equal(tomarBorradorPropuesta('d2', 1000), null, 'otro desafío no ve el borrador');
  assert.deepEqual(tomarBorradorPropuesta('d1', 2000), { modalidad: 'futbol5', cuposPorClub: '8' });
  assert.equal(tomarBorradorPropuesta('d1', 2000), null, 'tomado una vez, ya no está');
});

test('EL BORRADOR CADUCA A LA MEDIA HORA', () => {
  guardarBorradorPropuesta('d1', { modalidad: 'futbol7' }, 0);
  assert.equal(tomarBorradorPropuesta('d1', VIGENCIA_BORRADOR_MS + 1), null);
  guardarBorradorPropuesta('d1', { modalidad: 'futbol7' }, 0);
  assert.deepEqual(tomarBorradorPropuesta('d1', VIGENCIA_BORRADOR_MS), { modalidad: 'futbol7' });
});

test('SIN DESAFÍO O SIN DATOS NO SE GUARDA NADA, Y OLVIDAR LO BORRA', () => {
  assert.equal(guardarBorradorPropuesta(null, { a: 1 }), false);
  assert.equal(guardarBorradorPropuesta('d1', null), false);
  guardarBorradorPropuesta('d1', { a: 1 });
  olvidarBorradorPropuesta('d1');
  assert.equal(tomarBorradorPropuesta('d1'), null);
});

test('GUARDAR COPIA LOS DATOS: CAMBIARLOS DESPUÉS NO TOCA EL BORRADOR', () => {
  const datos = { instrucciones: 'Llegar 15 min antes' };
  guardarBorradorPropuesta('d1', datos, 0);
  datos.instrucciones = 'otra cosa';
  assert.equal(tomarBorradorPropuesta('d1', 1).instrucciones, 'Llegar 15 min antes');
});

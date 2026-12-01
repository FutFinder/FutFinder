/**
 * Pantalla Premium del club: el precio por persona es el acordado ($10.000
 * entre los integrantes, redondeado hacia arriba a la centena) y la
 * advertencia de dejar de pagar usa el tope real del plan gratis.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const P = require('../premiumClub.js');

test('precio por persona: $10.000 entre los integrantes, hacia arriba a la centena', () => {
  assert.equal(P.precioPorPersona(10), 1000);
  assert.equal(P.precioPorPersona(14), 800);
  assert.equal(P.precioPorPersona(15), 700);
  assert.equal(P.precioPorPersona(26), 400);
  assert.equal(P.precioPorPersona(3), 3400);
  assert.equal(P.precioPorPersona(1), 10000);
  assert.equal(P.precioPorPersona(0), 10000);
});

test('pesosCLP', () => {
  assert.equal(P.pesosCLP(10000), '$10.000');
  assert.equal(P.pesosCLP(800), '$800');
});

test('los beneficios usan los topes reales', () => {
  const b = P.beneficiosPremium();
  assert.equal(b[0].titulo, 'Hasta 26 integrantes');
  assert.match(b[0].detalle, /En vez de 15/);
  assert.equal(b.length, 6);
});

test('la advertencia dice el tope gratis y que nada se borra', () => {
  const a = P.advertenciaDejarDePagar();
  assert.match(a, /vuelve a 15 integrantes/);
  assert.match(a, /no se borran/);
});

test('vigencia y subtítulo', () => {
  assert.equal(P.textoVigencia({ plan: 'gratis' }), null);
  assert.equal(P.textoVigencia({ plan: 'premium', premium_hasta: null }), 'Premium activo');
  assert.equal(P.textoVigencia({ plan: 'premium', premium_hasta: new Date(2026, 11, 31, 12).toISOString() }), 'Premium hasta el 31 dic 2026');
  assert.equal(P.subtituloPremium({ plan: 'gratis' }, 10), '$10.000 al mes · $1.000 por persona');
});

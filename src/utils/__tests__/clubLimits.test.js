/**
 * Topes del club según su plan (migración 208). Son los mismos números que
 * aplica `check_club_limits()`: si cambian allá, cambian acá.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { LIMITES_POR_PLAN, limitesDelClub, esClubPremium } = require('../clubLimits.js');

test('gratis: 15 integrantes, 2 administradores, 2 capitanes', () => {
  assert.deepEqual({ ...LIMITES_POR_PLAN.gratis }, { miembros: 15, admins: 2, capitanes: 2 });
});

test('Premium: 26 integrantes, 5 administradores, 5 capitanes', () => {
  assert.deepEqual({ ...LIMITES_POR_PLAN.premium }, { miembros: 26, admins: 5, capitanes: 5 });
});

test('limitesDelClub lee el plan de un club o de un texto', () => {
  assert.equal(limitesDelClub({ plan: 'premium' }).miembros, 26);
  assert.equal(limitesDelClub('premium').admins, 5);
  assert.equal(limitesDelClub({ plan: 'gratis' }).miembros, 15);
});

test('un club sin plan (o sin cargar) cuenta como gratis', () => {
  assert.equal(limitesDelClub(null).miembros, 15);
  assert.equal(limitesDelClub({}).capitanes, 2);
  assert.equal(esClubPremium(undefined), false);
  assert.equal(esClubPremium({ plan: 'premium' }), true);
});

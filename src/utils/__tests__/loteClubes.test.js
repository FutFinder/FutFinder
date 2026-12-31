/** Clubes que se cierran, excepciones de permisos y quién quita admins (282). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { diffOverrides } = require('../permisosDiff.js');
const { esClubEliminado, sinClubesEliminados } = require('../clubEliminado.js');
const { puedeQuitarAdministracion } = require('../clubAdmins.js');
const { mensajeNoSeEliminoClub } = require('../clubAvisos.js');

const leer = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
const P = ['invite', 'lineup'];

test('una excepción nueva en «no» se guarda', () => {
  assert.deepEqual(diffOverrides({}, { u: { invite: false } }, P), [{ userId: 'u', permiso: 'invite', activo: false }]);
  assert.deepEqual(diffOverrides({ u: {} }, { u: { lineup: true } }, P), [{ userId: 'u', permiso: 'lineup', activo: true }]);
});

test('lo que no cambió no se vuelve a guardar', () => {
  assert.deepEqual(diffOverrides({ u: { invite: false } }, { u: { invite: false } }, P), []);
  assert.deepEqual(diffOverrides({ u: { invite: true } }, { u: {} }, P), []);
  assert.deepEqual(diffOverrides({ u: { invite: true } }, { u: { invite: false } }, P), [{ userId: 'u', permiso: 'invite', activo: false }]);
});

test('un club eliminado se reconoce por su id, no por su nombre', () => {
  const cerrado = { id: 'c1', slug: 'eliminado-c1', nombre: 'Club eliminado' };
  const vivo = { id: 'c2', slug: 'eliminado-fc', nombre: 'Club eliminado' };
  assert.equal(esClubEliminado(cerrado), true);
  assert.equal(esClubEliminado(vivo), false);
  assert.equal(esClubEliminado(null), false);
  assert.deepEqual(sinClubesEliminados([cerrado, vivo]), [vivo]);
  assert.deepEqual(sinClubesEliminados(null), []);
});

test('si quien creó el club ya no lo administra, le toca al admin más antiguo', () => {
  const miembros = [
    { user_id: 'nuevo', rol: 'admin', member_id: 'm3', joined_at: '2026-03-01' },
    { user_id: 'antiguo', rol: 'admin', member_id: 'm2', joined_at: '2026-01-01' },
    { user_id: 'socio', rol: 'jugador', member_id: 'm1', joined_at: '2025-01-01' },
  ];
  const puede = (yoId, uid, created_by = null) => puedeQuitarAdministracion({
    club: { created_by }, yoId, miembro: miembros.find((m) => m.user_id === uid), miembros,
  });
  assert.equal(puede('antiguo', 'nuevo'), true);
  assert.equal(puede('nuevo', 'antiguo'), false);
  assert.equal(puede('socio', 'nuevo'), false);
  assert.equal(puede('antiguo', 'nuevo', 'socio'), true);
  assert.equal(puede('antiguo', 'nuevo', 'nuevo'), false);
});

test('la sanción vigente se explica con su fecha', () => {
  const m = 'El club tiene una sanción vigente hasta el 05/01/2027. Hasta entonces no se puede eliminar ni quedar sin integrantes.';
  assert.equal(mensajeNoSeEliminoClub({ code: 'P0001', message: m }), m);
});

test('no poder leer los desafíos frena la eliminación, también al salir el último', () => {
  assert.match(leer('services/clubChallenges.js'), /desafiosAbiertosDe:', error\);\s*return \{ data: \{\}, error \};/);
  const s = leer('screens/ClubMembersScreen.js');
  assert.match(s, /esElUltimo && !\(await sinDesafiosEnCurso\(\)\)/);
  assert.match(s, /handleDeleteClub = async \(\) => \{\s*if \(!\(await sinDesafiosEnCurso\(\)\)\) return;/);
});

test('en pausa no se muestran permisos', () => {
  const s = leer('services/clubPermissions.js');
  assert.match(s, /miembro\?\.congelado/);
  assert.match(s, /\.eq\('congelado', false\)/);
});

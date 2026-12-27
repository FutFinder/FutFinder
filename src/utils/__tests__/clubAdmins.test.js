/** Quién puede quitarle la administración a otro (auditoría profunda, #89). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { puedeQuitarAdministracion } = require('../clubAdmins.js');

const club = { id: 'c1', created_by: 'fundador' };
const miembros = [
  { user_id: 'fundador', rol: 'admin' },
  { user_id: 'otro', rol: 'admin' },
  { user_id: 'socio', rol: 'jugador' },
];
const de = (id) => miembros.find((m) => m.user_id === id);
const puede = (extra) => puedeQuitarAdministracion({ club, yoId: 'fundador', miembro: de('otro'), miembros, ...extra });

test('quien creó el club puede quitarle la administración a otro admin', () => {
  assert.equal(puede({}), true);
});

test('otro administrador no puede, y menos contra quien creó el club', () => {
  assert.equal(puede({ yoId: 'otro', miembro: de('fundador') }), false);
});

test('nunca sobre uno mismo, sobre quien no es admin, ni sin creador', () => {
  assert.equal(puede({ miembro: de('fundador') }), false);
  assert.equal(puede({ miembro: de('socio') }), false);
  assert.equal(puede({ club: { id: 'c1', created_by: null }, yoId: null }), false);
});

test('quien creó el club pero ya no administra no puede', () => {
  const sinMi = miembros.map((m) => (m.user_id === 'fundador' ? { ...m, rol: 'jugador' } : m));
  assert.equal(puede({ miembros: sinMi }), false);
});

test('Permisos ofrece quitar la administración, con confirmación', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../screens/PermisosClubScreen.js'), 'utf8');
  assert.match(src, /puedeQuitarAdministracion\(/);
  assert.match(src, /confirmar\(\s*`¿Quitar la administración a/);
  assert.match(src, /quitarAdministracion\(miembro\.member_id\)/);
  assert.doesNotMatch(src, /primero cámbiale el rol/);
});

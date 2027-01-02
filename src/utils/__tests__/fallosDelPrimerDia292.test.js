/**
 * Fallos del primer día (lote de la migración 292).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { recintoPuedeCancelar } = require('../recintoPantallas.js');
const { vistaDeLaCancha } = require('../canchaDelDesafio.js');

const leer = (r) => fs.readFileSync(path.resolve(__dirname, '../..', r), 'utf8');
const cuerpo = (src, nombre) => {
  const i = src.indexOf(`export async function ${nombre}(`);
  assert.notEqual(i, -1, nombre);
  const j = src.indexOf('\nexport ', i + 10);
  return src.slice(i, j === -1 ? undefined : j);
};

test('el recinto cancela hasta la hora de inicio en Chile, no durante el partido', () => {
  const r = { estado: 'confirmada', fecha: '2027-01-05', hora_inicio: '20:00', hora_fin: '21:00' };
  // Enero: Chile está en UTC-3.
  assert.equal(recintoPuedeCancelar(r, new Date('2027-01-05T22:59:00Z')), true);
  assert.equal(recintoPuedeCancelar(r, new Date('2027-01-05T23:00:00Z')), false);
  assert.equal(recintoPuedeCancelar(r, new Date('2027-01-05T23:30:00Z')), false);
  assert.equal(recintoPuedeCancelar({ ...r, estado: 'cancelada' }, new Date('2027-01-05T12:00:00Z')), false);
});

test('en la negociación, al capitán local se le dice quién elige la cancha', () => {
  const info = { ok: true, estado_desafio: 'negociacion', soy_local: true, puedo_elegir: false };
  const v = vistaDeLaCancha(info);
  assert.equal(v.tipo, 'solo_lectura');
  assert.match(v.texto, /administrador de tu club/);
  assert.equal(vistaDeLaCancha({ ...info, puedo_elegir: true }).tipo, 'elegir');
});

test('si fallan los perfiles, las listas devuelven el error y no un vacío', () => {
  const amigos = leer('services/friends.js');
  for (const n of ['listMyFriends', 'listIncomingRequests', 'listOutgoingRequests']) {
    assert.match(cuerpo(amigos, n), /return \{ data: \[\], error: errPerfiles \}/, n);
  }
  assert.match(cuerpo(leer('services/matches.js'), 'getMatchRequests'), /error: errPerfiles/);
  assert.match(cuerpo(leer('services/clubs.js'), 'listPendingRequests'), /error: errPerfiles/);
});

test('el detalle completa a quien organiza con la misma puerta que los listados', () => {
  const c = cuerpo(leer('services/matches.js'), 'getMatchAttendees');
  assert.match(c, /await withOrganizers\(\[match\]\)/);
  assert.match(c, /perfil_oculto:/);
  assert.match(leer('screens/MatchDetailScreen.js'), /!organizer\.perfil_oculto/);
});

test('sin haber leído los servicios no se ofrece cambiarlos', () => {
  const s = leer('screens/FichaRecintoScreen.js');
  assert.ok(s.indexOf('{serviciosError ? (') > 0);
  assert.ok(s.indexOf('{serviciosError ? (') < s.indexOf('{SERVICIOS.map'));
});

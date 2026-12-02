/**
 * Los integrantes en pausa (213) siguen en el club pero no ocupan cupo: el
 * servidor (`check_club_limits`) no los cuenta, así que la app tampoco. Si
 * un conteo los incluye, el carrusel dice «17 / 15» de un club que en
 * realidad tiene espacio, y la portada lo da por lleno.
 *
 * Lee el código como texto: cada consulta que cuenta integrantes por club
 * (`select('club_id')` sobre `club_members`) tiene que filtrar `congelado`.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('cada conteo de integrantes en services/clubs.js deja fuera a los pausados', () => {
  const src = leer('services/clubs.js');
  const re = /\.from\('club_members'\)\s*\.select\('club_id'\)\s*\.in\('club_id'[^;]*/g;
  const conteos = src.match(re) || [];
  assert.ok(conteos.length >= 4, `se esperaban al menos 4 conteos, hay ${conteos.length}`);
  for (const c of conteos) {
    assert.match(c, /\.eq\('congelado', false\)/, `conteo sin filtrar pausados:\n${c}`);
  }
});

test('los cupos de la portada cuentan sólo a los activos', () => {
  const src = leer('contexts/ClubsHomeContext.js');
  assert.match(src, /miembrosActivos:\s*integrantesActivos\(miembrosData\)\.length/);
});

test('el encabezado del club muestra los activos', () => {
  const src = leer('screens/ClubDetailScreen.js');
  assert.match(src, /totalMiembros=\{integrantesActivos\(members\)\.length\}/);
});

test('en pausa, el chat del club queda en solo lectura y dice por qué', () => {
  const src = leer('services/messages.js');
  assert.match(src, /\.select\('rol, congelado'\)/);
  assert.match(src, /if \(data\.congelado\)[\s\S]{0,120}canWrite: false/);
  assert.match(src, /message: TEXTO_EN_PAUSA/);
});

test('el precio por persona se reparte entre todos: renovar devuelve a los pausados', () => {
  assert.match(leer('screens/ClubPremiumScreen.js'), /setIntegrantes\(\(miembros \|\| \[\]\)\.length\)/);
  assert.match(leer('screens/ClubDetailScreen.js'), /subtituloPremium\(club, members\.length\)/);
});

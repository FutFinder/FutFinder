// Migraciones 232–234 (2026-12-23): partido visible sin cuenta, invitación al
// club por enlace y categoría masculino/mixto/femenino.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '../..', ruta), 'utf8');
const { hayVistaPublicaEncima, CON_VISTA_SIN_SESION } = require('../pantallasPublicas.js');

test('la guarda de Main espera si encima hay una vista pública, y sólo entonces', () => {
  assert.equal(hayVistaPublicaEncima({ routes: [{ name: 'Main' }, { name: 'MatchDetail' }] }), true);
  assert.equal(hayVistaPublicaEncima({ routes: [{ name: 'Main' }, { name: 'ClubDetail' }] }), false);
  assert.equal(hayVistaPublicaEncima({ routes: [{ name: 'Main' }] }), false);
  assert.equal(hayVistaPublicaEncima(undefined), false);
  assert.ok(CON_VISTA_SIN_SESION.has('UnirseClub'));
});

test('MatchDetail sin sesión muestra el partido público en vez de mandar a Login', () => {
  const nav = leer('navigation/AppNavigator.js');
  assert.match(nav, /withAuthGuard\(MatchDetailScreen, 'MatchDetail', \{ VistaSinSesion: PartidoPublicoView \}\)/);
  const guarda = leer('navigation/withAuthGuard.js');
  assert.match(guarda, /if \(VistaSinSesion\) return;/);
  assert.match(guarda, /return <VistaSinSesion \{\.\.\.props\} \/>/);
  assert.match(leer('screens/PartidoPublicoView.js'), /getPartidoPublico\(matchId\)/);
});

test('la invitación al club tiene dirección propia, se ve sin sesión y no lleva Main debajo', () => {
  assert.match(leer('navigation/direcciones.js'), /UnirseClub: 'unirse\/:token'/);
  const { SIN_SESION } = require('../direcciones.js');
  assert.ok(SIN_SESION.has('UnirseClub'));
  const pantalla = leer('screens/UnirseClubScreen.js');
  assert.match(pantalla, /setPendingDestination\(\{ name: 'UnirseClub', params: \{ token \} \}\)/);
  assert.match(pantalla, /unirseAlClubPorEnlace\(token\)/);
});

test('el enlace del club apunta a la dirección pública de unirse', () => {
  const clubs = leer('services/clubs.js');
  assert.match(clubs, /`https:\/\/www\.futfinder\.cl\/unirse\/\$\{token\}`/);
  assert.match(clubs, /supabase\.rpc\('enlace_de_invitacion_club'/);
});

test('la categoría se pide al publicar y al crear un club, y filtra en el servidor', () => {
  const { esCategoriaValida, CATEGORIAS } = require('../../services/matchRules.js');
  assert.deepEqual(CATEGORIAS.map((c) => c.value), ['masculino', 'mixto', 'femenino']);
  assert.equal(esCategoriaValida('mixto'), true);
  assert.equal(esCategoriaValida(null), false);
  assert.match(leer('services/matches.js'), /if \(filtros\.categoria\) q = q\.eq\('categoria', filtros\.categoria\);/);
  assert.match(leer('screens/PublishMatchScreen.js'), /categoria: draft\.categoria,/);
  assert.match(leer('screens/CreateClubScreen.js'), /createClub\(\{[^}]*categoria \}\)/);
});

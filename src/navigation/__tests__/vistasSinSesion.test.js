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
  assert.match(guarda, /if \(VistaSinSesion && !mfaPendiente\) return;/);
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

test('Google no se ofrece dentro del navegador de Instagram o Facebook', () => {
  const src = leer('utils/useGoogleActivo.js');
  assert.match(src, /if \(!GOOGLE\.disponible \|\| esNavegadorIntegrado\(\)\) return undefined;/);
  const re = /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly|Snapchat/i;
  assert.ok(src.includes(String(re)), 'la expresión del archivo cambió');
  assert.ok(re.test('Mozilla/5.0 (iPhone) Instagram 300.0'));
  assert.ok(re.test('Mozilla/5.0 [FBAN/FBIOS;FBAV/400.0]'));
  assert.ok(!re.test('Mozilla/5.0 (iPhone) Version/17.0 Mobile Safari/604.1'));
});

test('la web tiene plantilla propia: idioma, vista previa al compartir y manifiesto', () => {
  const html = leer('../public/index.html');
  assert.match(html, /<html lang="es-CL">/);
  assert.match(html, /property="og:image" content="https:\/\/www\.futfinder\.cl\/og-futfinder\.png"/);
  assert.match(html, /maximum-scale=1/);
  assert.match(html, /rel="manifest"/);
  assert.ok(fs.existsSync(path.join(__dirname, '../../../public/og-futfinder.png')));
});

test('si la fuente no llega, la app se pinta igual (no queda en blanco)', () => {
  assert.match(leer('../App.js'), /if \(!fontsLoaded && !fontsError\) return null;/);
});

test('un enlace directo con sesión pero sin el alta terminada manda a «¿Dónde juegas?»', () => {
  const guarda = leer('navigation/withAuthGuard.js');
  assert.match(guarda, /altaTerminada\(user\.id\)\.then\(\(hecha\) => \{/);
  assert.match(guarda, /if \(hecha === false\) \{[\s\S]*?routes: \[\{ name: 'LocationPermission' \}\]/);
});

test('«Ya tengo cuenta» no saluda «te compartieron algo», ni /inicio cuenta como enlace', () => {
  assert.match(leer('screens/LoginScreen.js'), /String\(route\?\.params\?\.porEnlace\) !== 'false'/);
  assert.match(leer('contexts/AuthContext.js'), /pendingRef\.current\.name !== 'Main'/);
  assert.match(leer('screens/PartidoPublicoView.js'), /navigate\('Login', \{ porEnlace: false \}\)/);
});

test('el destino pendiente de la pestaña caduca a la media hora', () => {
  const memoria = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (memoria.has(k) ? memoria.get(k) : null),
    setItem: (k, v) => memoria.set(k, String(v)),
    removeItem: (k) => memoria.delete(k),
  };
  try {
    const { leerDestinoPendiente } = require('../../utils/destinoPendiente.js');
    memoria.set('futfinder.destinoPendiente', JSON.stringify({ name: 'MatchDetail', params: {}, ts: Date.now() - 31 * 60 * 1000 }));
    assert.equal(leerDestinoPendiente(), null);
    memoria.set('futfinder.destinoPendiente', JSON.stringify({ name: 'MatchDetail', params: { matchId: 'x' }, ts: Date.now() }));
    assert.deepEqual(leerDestinoPendiente(), { name: 'MatchDetail', params: { matchId: 'x' } });
  } finally {
    delete globalThis.sessionStorage;
  }
});

test('el popup de un mensaje no aparece encima de ese mismo chat', () => {
  const { avisoDelChatAbierto } = require('../../utils/notificationToasts.js');
  const n = { type: 'message_new', data: { threadKey: 'dm:a' } };
  assert.equal(avisoDelChatAbierto(n, { name: 'ChatThread', params: { threadKey: 'dm:a' } }), true);
  assert.equal(avisoDelChatAbierto(n, { name: 'ChatThread', params: { threadKey: 'dm:b' } }), false);
  assert.equal(avisoDelChatAbierto(n, { name: 'Home' }), false);
});

test('con el link de asiento, el botón de abajo toma el asiento', () => {
  const src = leer('screens/MatchDetailScreen.js');
  assert.match(src, /ofreceAsiento \? ctaDelAsiento\(ctaBase\)/);
  const { ctaDelAsiento } = require('../../services/matchRules.js');
  const cta = ctaDelAsiento({ kind: 'solicitar', label: 'Solicitar cupo' });
  assert.equal(cta.label, 'Tomar mi asiento');
  assert.equal(cta.asiento, true);
  assert.match(src, /if \(cta\.asiento\) \{\s*doTomarAsiento\(\);/);
});

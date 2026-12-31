/**
 * «Explorar clubes» es para unirse; desafiar es otro camino.
 *
 * Revisión como jugador (2026-11-30, prioridad media): en el catálogo cada
 * club tenía «Desafiar» como botón principal, aunque el Inicio lo anuncia
 * como «Explorar clubes · Únete a un equipo». Para unirse había que entrar
 * a la ficha y buscar «Solicitar unirme». Ahora en el catálogo el botón es
 * «Unirme» (la misma solicitud de la ficha), y «Desafiar» queda en el modo
 * rival, al que llevan «Desafiar a un club» del Inicio y del «+».
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '../..');
const explorador = fs.readFileSync(path.join(RAIZ, 'components', 'club', 'ClubExplorer.js'), 'utf8');
const tarjeta = fs.readFileSync(path.join(RAIZ, 'components', 'club', 'RivalClubCard.js'), 'utf8');

test('en el catálogo se ofrece unirse; desafiar sólo en modo rival', () => {
  assert.match(explorador, /const puedoDesafiar = modoRival;/);
  assert.match(explorador, /const puedoUnirme = !modoRival && !misClubIds\.has\(item\.id\) && !hasMaxClubs\b/);
  assert.match(explorador, /onJoin=\{puedoUnirme \? \(\) => unirme\(item\) : undefined\}/);
});

test('unirse usa la misma solicitud que la ficha del club', () => {
  assert.match(explorador, /await requestToJoin\(club\.id\)/);
});

test('la tarjeta dibuja «Unirme» y, ya enviada, el estado en vez del botón', () => {
  assert.match(tarjeta, />Unirme</);
  assert.match(tarjeta, />Solicitud enviada</);
});

// Probado a mano en el stack local (2026-12-01) con dos cuentas: al volver a
// entrar a «Explorar clubes» el club mostraba otra vez «Unirme» aunque la
// solicitud seguía pendiente, y al tocarlo salía «No se pudo enviar · Ya
// tienes una solicitud pendiente», un error para algo que ya estaba hecho.
test('al entrar, los clubes con solicitud pendiente ya dicen «Solicitud enviada»', () => {
  assert.match(explorador, /listMyRequests/);
  assert.match(explorador, /setSolicitudes\(new Set\(\(pedidas \|\| \[\]\)\.map\(\(r\) => r\.club_id\)\)\)/);
});

test('pedirla de nuevo no es un error: se muestra el estado, no «No se pudo enviar»', () => {
  const cuerpo = explorador.slice(explorador.indexOf('const unirme = async'), explorador.indexOf('const [query, setQuery]'));
  const pendiente = cuerpo.indexOf('solicitud pendiente');
  const errorBanner = cuerpo.indexOf("title: 'No se pudo enviar'");
  assert.ok(pendiente > -1 && errorBanner > -1);
  // El caso «ya pendiente» termina (return) antes de llegar al banner de error.
  assert.match(cuerpo.slice(pendiente, errorBanner), /return;/);
  assert.match(cuerpo, /Ya la habías pedido/);
});

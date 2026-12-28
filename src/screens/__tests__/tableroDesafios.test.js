/**
 * El tablero de desafíos abiertos y el panel de incomparecencia, tras
 * recorrerlos con dos clubes (2026-12-28).
 *
 * Las pantallas se leen como texto: traen JSX y `node --test` no lo transpila.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { modalidadInicial } = require('../../utils/openChallengeBoard');

const leer = (ruta) => fs.readFileSync(path.resolve(__dirname, '../..', ruta), 'utf8');
const tablero = leer('screens/ClubChallengesScreen.js');
const chat = leer('screens/ChatThreadScreen.js');
const panel = leer('components/clubes/IncomparecenciaYRevisionBar.js');

test('se publica con la modalidad del club, y fútbol 7 si no tiene una válida', () => {
  assert.equal(modalidadInicial({ modalidad: 'futbol5' }), 'futbol5');
  assert.equal(modalidadInicial({ modalidad: 'futbol11' }), 'futbol11');
  assert.equal(modalidadInicial({ modalidad: 'otra' }), 'futbol7');
  assert.equal(modalidadInicial(null), 'futbol7');
  assert.match(tablero, /modalidad: modalidadInicial\(clubActual\)/);
  assert.match(tablero, /modalidad: modalidadInicial\(miClub\)/);
});

test('el error de responder no se repite detrás de la hoja', () => {
  assert.match(tablero, /\{banner && !detalle \? <Banner/);
});

test('un club sancionado lo sabe antes de publicar o responder', () => {
  assert.match(tablero, /getSancionVigente\(\[clubId\]\)/);
  assert.match(tablero, /puedoPublicar && !sancion \? <PublicarBoton/);
  assert.match(tablero, /puedoResponder && \(!sancion \|\| miRespuesta\?\.estado === 'pendiente'\)/);
});

test('las respuestas dicen de qué publicación son', () => {
  assert.match(tablero, /modalidadInline\(pubDeRespuestas\.modalidad\)/);
});

test('se puede ver el club rival antes de elegirlo', () => {
  assert.match(tablero, /onPress=\{\(\) => onVerClub\(pub\.club_id\)\}/);
  assert.match(tablero, /onPress=\{\(\) => onVerClub\(r\.club_id\)\}/);
});

test('todo lo que se toca en el tablero dice qué es', () => {
  const sinRol = tablero
    .split('<Pressable').slice(1)
    .map((t) => t.split('style=')[0])
    // Las hojas y sus fondos no son botones: cierran tocando afuera.
    .filter((t) => /onPress/.test(t) && !/onPress=\{(onClose|\(\) => \{\})\}/.test(t))
    .filter((t) => !/accessibilityRole/.test(t));
  assert.deepEqual(sinRol, []);
});

test('el panel de incomparecencia se cierra sólo si el informe llegó', () => {
  const confirmar = panel.slice(panel.indexOf('const confirmar ='), panel.indexOf('return (', panel.indexOf('const confirmar =')));
  assert.match(confirmar, /await onInformar/);
  assert.match(confirmar, /await onSolicitar/);
  assert.match(confirmar, /if \(listo\) cerrar\(\);/);
  for (const nombre of ['informarIncomparecencia', 'pedirRevision']) {
    const ini = chat.indexOf(`const ${nombre} = useCallback(`);
    const cuerpo = chat.slice(ini, chat.indexOf('\n  );', ini));
    assert.match(cuerpo, /setRevisionError\(error\.message\);\s+return false;/, nombre);
    assert.match(cuerpo, /return true;/, nombre);
    assert.match(cuerpo, /setAccionesOpen\(false\);/, nombre);
  }
});

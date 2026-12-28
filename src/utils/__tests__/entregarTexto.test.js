const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { entregarTexto } = require('../entregarTexto.js');

const cerrarHoja = async () => { throw Object.assign(new Error('cancelado'), { name: 'AbortError' }); };

test('cerrar la hoja sin compartir no es un error ni copia nada', async () => {
  let copiado = false;
  const navegador = { share() {}, clipboard: { writeText: async () => { copiado = true; } } };
  assert.equal(await entregarTexto({ mensaje: 'm', copia: 'm', esWeb: true, navegador, share: cerrarHoja }), 'hoja');
  assert.equal(copiado, false);
});

test('sin hoja de compartir, el navegador copia; si tampoco puede, se dice', async () => {
  let texto = null;
  const navegador = { clipboard: { writeText: async (t) => { texto = t; } } };
  const share = async () => assert.fail('no hay hoja que abrir');
  assert.equal(await entregarTexto({ mensaje: 'm', copia: 'enlace', esWeb: true, navegador, share }), 'copiado');
  assert.equal(texto, 'enlace');
  assert.equal(await entregarTexto({ mensaje: 'm', copia: 'm', esWeb: true, navegador: {}, share }), 'error');
});

test('club, perfil e invitación comparten por el mismo camino', () => {
  for (const pantalla of ['ClubDetailScreen', 'ProfileScreen', 'ClubInviteScreen']) {
    const src = fs.readFileSync(path.join(__dirname, `../../screens/${pantalla}.js`), 'utf8');
    assert.match(src, /await compartirTexto\(/, pantalla);
    assert.doesNotMatch(src, /Share\.share\(/, pantalla);
  }
});

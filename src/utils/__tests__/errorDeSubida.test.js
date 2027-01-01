const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { errorDeSubida, TOPE_DE_SUBIDAS, SUBIDA_SIN_PERMISO, SUBIDA_FALLIDA } = require('../errorDeSubida.js');

test('el tope de subidas, los permisos y la red se dicen en español', () => {
  assert.equal(errorDeSubida(null), null);
  assert.equal(errorDeSubida({ message: 'database error, code: P0001' }).message, TOPE_DE_SUBIDAS);
  assert.equal(errorDeSubida({ message: 'new row violates row-level security policy' }).message, SUBIDA_SIN_PERMISO);
  assert.equal(errorDeSubida({ message: 'TypeError: Failed to fetch' }).message, SUBIDA_FALLIDA);
  assert.equal(errorDeSubida({}).message, SUBIDA_FALLIDA);
});

test('ningún servicio que sube fotos devuelve el error crudo de Storage', () => {
  for (const archivo of ['storage', 'gallery', 'clubGallery', 'clubTrofeos']) {
    const fuente = fs.readFileSync(path.join(__dirname, '..', '..', 'services', `${archivo}.js`), 'utf8');
    const subidas = (fuente.match(/\.upload\(/g) || []).length;
    const traducidas = (fuente.match(/(?:errorDeSubida|motivoDeSubida)\((error|uploadError|subidaError)\b/g) || []).length;
    assert.equal(traducidas, subidas, archivo);
  }
});

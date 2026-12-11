const test = require('node:test');
const assert = require('node:assert/strict');

const M = require('../fotoEnMemoria.js');

/**
 * «No se pudo subir el logo: Load failed» en un iPhone (2026-12-10), sin
 * que ninguna subida llegara nunca al servidor. En la web la foto elegida
 * apuntaba al archivo de Fotos del teléfono, que iOS puede dejar de dejar
 * leer; Safari entonces rechaza el envío sin mandarlo. El selector ya lee
 * una copia en base64 al elegir: la foto pasa a vivir en memoria.
 */

// «FOTO» en base64, y un archivo del sistema que ya no se puede leer.
const B64 = Buffer.from('FOTO').toString('base64');
const archivoIlegible = { name: 'IMG_0001.jpg', type: 'image/jpeg', arrayBuffer: () => Promise.reject(new TypeError('Load failed')) };

test('con base64, la foto deja de depender del archivo del teléfono', async () => {
  const urls = [];
  const asset = {
    uri: 'blob:archivo-del-sistema',
    file: archivoIlegible,
    base64: B64,
    mimeType: 'image/jpeg',
    fileName: 'IMG_0001.jpg',
    width: 10,
    height: 10,
  };
  const r = M.fotoEnMemoria(asset, { crearUrl: (b) => { urls.push(b); return 'blob:en-memoria'; } });
  assert.notEqual(r.file, archivoIlegible);
  assert.equal(r.uri, 'blob:en-memoria');
  assert.equal(r.file.type, 'image/jpeg');
  assert.equal(Buffer.from(await r.file.arrayBuffer()).toString(), 'FOTO');
  assert.equal(r.width, 10);
  assert.equal(urls.length, 1);
});

test('sin base64 la deja como estaba', () => {
  const asset = { uri: 'blob:x', file: archivoIlegible, mimeType: 'image/jpeg' };
  assert.equal(M.fotoEnMemoria(asset, { crearUrl: () => 'blob:y' }), asset);
});

test('el decodificador de base64 no se come bytes', () => {
  const bytes = M.base64ABytes(Buffer.from([0, 1, 2, 250, 255]).toString('base64'));
  assert.deepEqual(Array.from(bytes), [0, 1, 2, 250, 255]);
});

test('el selector de fotos de la web entrega la copia en memoria', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const fuente = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'storage.js'), 'utf8');
  assert.match(fuente, /return \{ ok: true, asset: aMemoriaEnWeb\(asset, base64\) \}/);
  assert.match(fuente, /assets: assets\.map\(\(a\) => aMemoriaEnWeb\(a, base64\)\)/);
  assert.match(fuente, /base64: base64 \|\| Platform\.OS === 'web'/);
});

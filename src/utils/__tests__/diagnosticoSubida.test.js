const test = require('node:test');
const assert = require('node:assert/strict');

const D = require('../diagnosticoSubida.js');

/**
 * TEMPORAL (2026-12-12). En el iPhone la subida del logo falla con «Load
 * failed» sin llegar nunca a Storage, y dos arreglos a ciegas no bastaron.
 * Este diagnóstico va en el mensaje de error para saber en qué etapa se
 * corta. Se retira cuando se encuentre la causa.
 */

test('nombra la etapa, el cuerpo y el error con su causa', () => {
  const error = { name: 'StorageUnknownError', message: 'Load failed', originalError: { name: 'TypeError', message: 'Load failed' } };
  const texto = D.describirFalla({
    etapa: 'enviar',
    comprimida: true,
    cuerpo: { constructor: { name: 'Blob' }, size: 90000, type: 'image/jpeg' },
    uri: 'blob:https://www.futfinder.cl/abc',
    error,
  });
  assert.equal(
    texto,
    'etapa enviar · comprimida sí · cuerpo Blob 88 KB image/jpeg · uri blob · StorageUnknownError: Load failed ← TypeError: Load failed'
  );
});

test('sin cuerpo todavía (falló al leer la foto) lo dice', () => {
  const texto = D.describirFalla({ etapa: 'leer la foto', comprimida: false, cuerpo: null, uri: 'data:image/jpeg;base64,xx', error: new TypeError('Load failed') });
  assert.equal(texto, 'etapa leer la foto · comprimida no · sin cuerpo · uri data · TypeError: Load failed');
});

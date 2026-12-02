/**
 * Toda foto se comprime antes de subirla a Storage.
 *
 * La galería del club y los trofeos subían el archivo tal como salía del
 * selector: 1,2 MB de promedio y hasta 2,6 MB por foto en `club-gallery`
 * (medido el 2026-12-01), cuando el avatar, la portada y la galería de perfil
 * ya pasaban por `resizeAndCompress` (1600 px, JPEG al 70 %). Cada foto que se
 * mira sale del ancho de banda del plan de Supabase.
 *
 * Esta prueba va por el texto de `src/services/`: un archivo que llama a
 * `.upload(` tiene que llamar también a una de las funciones que comprimen.
 * Si un servicio nuevo sube algo que no es una foto, se agrega a
 * NO_SON_FOTOS con el motivo.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..');
const COMPRIMEN = /\b(resizeAndCompress|comprimirParaSubir|recortarFoto)\s*\(/;
const NO_SON_FOTOS = {};

function sinComentarios(src) {
  return src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
}

test('cada servicio que sube a Storage comprime la foto antes', () => {
  const culpables = [];
  for (const archivo of fs.readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
    if (NO_SON_FOTOS[archivo]) continue;
    const src = sinComentarios(fs.readFileSync(path.join(DIR, archivo), 'utf8'));
    if (/\.upload\(/.test(src) && !COMPRIMEN.test(src)) culpables.push(archivo);
  }
  assert.deepEqual(culpables, [], 'pasa la foto por comprimirParaSubir() de services/storage.js');
});

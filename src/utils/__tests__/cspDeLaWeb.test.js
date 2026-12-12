const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * EL FALLO (2026-12-08 a 12): en la web publicada, subir el logo o el banner
 * del club fallaba siempre («Load failed» en Safari) y nada llegaba a
 * Storage. Antes de subir, `getUploadBody` lee la foto preparada con
 * `fetch(uri)` sobre una URL `blob:`, y el `connect-src` del CSP de
 * vercel.json no permitía `blob:`. En desarrollo no se veía porque el
 * servidor local no manda esa cabecera.
 */
const conf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'vercel.json'), 'utf8'));
const csp = conf.headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy').value;
const directiva = (nombre) =>
  (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${nombre} `)) || '').split(/\s+/).slice(1);

test('connect-src deja leer las fotos preparadas (blob:)', () => {
  assert.ok(directiva('connect-src').includes('blob:'), `connect-src: ${directiva('connect-src').join(' ')}`);
});

test('las imágenes blob: siguen permitidas para mostrarlas', () => {
  assert.ok(directiva('img-src').includes('blob:'));
});

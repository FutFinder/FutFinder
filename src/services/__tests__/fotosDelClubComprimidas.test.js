const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * El logo y el banner del club se comprimen antes de subirse (2026-12-08):
 * una foto sin ajustar llegaba tal como salió del teléfono, varios MB, lenta
 * de subir y a veces sobre el tope de 5 MB del bucket. La compresión va con
 * tiempo límite para que un `canvas` que no termina no cuelgue el guardado.
 */
const fuente = fs.readFileSync(path.join(__dirname, '..', 'storage.js'), 'utf8');

function cuerpoDe(nombre) {
  const i = fuente.indexOf(`export async function ${nombre}(`);
  assert.ok(i >= 0, `no está ${nombre}`);
  const j = fuente.indexOf('\nexport ', i + 10);
  return fuente.slice(i, j < 0 ? undefined : j);
}

test('el logo se comprime a 800 px antes de subirse', () => {
  const c = cuerpoDe('uploadClubLogo');
  assert.match(c, /comprimirConLimite\(asset, \{ maxDimension: LADO_LOGO_CLUB \}\)/);
  assert.match(c, /getUploadBody\(processed\)/);
  assert.match(fuente, /LADO_LOGO_CLUB = 800/);
});

test('el banner se comprime a 1600 px antes de subirse', () => {
  const c = cuerpoDe('uploadClubBanner');
  assert.match(c, /comprimirConLimite\(asset, \{ maxDimension: LADO_BANNER_CLUB \}\)/);
  assert.match(c, /getUploadBody\(processed\)/);
  assert.match(fuente, /LADO_BANNER_CLUB = 1600/);
});

test('la compresión tiene tiempo límite y, si se pasa, sube la original', () => {
  const i = fuente.indexOf('async function comprimirConLimite(');
  const c = fuente.slice(i, fuente.indexOf('\n}\n', i));
  assert.match(c, /conLimite\(/);
  assert.match(c, /return asset;/);
});

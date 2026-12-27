/**
 * Auditoría profunda, errores medios 40, 45, 185 y 186 (editar perfil y
 * teléfono). El 36 va con la función que decide la etiqueta.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
const pantalla = leer('screens/EditProfileScreen.js');

test('36: a quien organiza no se le dice «Sin verificar»', async () => {
  const { participacionEstado } = await import('../../utils/playerMeta.js');
  const match = { estado: 'finalizado', hora: new Date(Date.now() - 86400000).toISOString(), id_organizador: 'u1' };
  assert.equal(participacionEstado({ id_jugador: 'u1', estado: 'inscrito', match }).label, 'Organizaste');
  assert.equal(participacionEstado({ id_jugador: 'u2', estado: 'inscrito', match }).label, 'Sin verificar');
  assert.equal(participacionEstado({ estado: 'inscrito', match: { ...match, id_organizador: undefined } }).label, 'Sin verificar');
  assert.equal(participacionEstado({ id_jugador: 'u1', estado: 'no_asistio', match }).label, 'Ausente');
  const historial = leer('services/profile.js');
  assert.match(historial, /'id, id_jugador, estado, inscrito_at/);
  assert.match(historial, /match:matches\(id, id_organizador, titulo/);
});

test('40: un fallo de carga no se muestra como «no has puesto nada»', () => {
  assert.match(pantalla, /setFechaFallo\(!!error\)/);
  assert.match(pantalla, /setFotosFallo\(!!error\)/);
  assert.match(pantalla, /\) : fechaFallo \? \([\s\S]*?<CampoFechaNacimiento/);
  assert.match(pantalla, /\{fotosFallo \? \(/);
  assert.match(pantalla, /No pudimos cargar tu fecha de nacimiento/);
  assert.match(pantalla, /No pudimos cargar tus fotos/);
});

test('45: al elegir no se mira el peso; se mira lo que se va a subir', async () => {
  const m = await import('../../utils/profileEdit.js');
  const camara = { fileSize: 7 * 1024 * 1024, mimeType: 'image/jpeg', width: 4000, height: 3000 };
  assert.equal(m.validarImagenElegida(camara).ok, true);
  assert.equal(m.validarImagenElegida({ ...camara, mimeType: 'image/bmp' }).ok, false);
  assert.equal(m.motivoDePesoExcedido(m.MAX_IMAGE_BYTES), null);
  assert.equal(m.motivoDePesoExcedido(undefined), null);
  assert.match(m.motivoDePesoExcedido(m.MAX_IMAGE_BYTES + 1), /más de 5 MB/);
  assert.doesNotMatch(pantalla, /validateImageAsset/);
  assert.equal(leer('services/storage.js').match(/motivoDePesoExcedido\(body/g)?.length, 2);
  assert.equal(leer('services/gallery.js').match(/motivoDePesoExcedido\(body/g)?.length, 1);
});

test('185: las opciones dicen en la web cuál está marcada', () => {
  assert.equal(pantalla.match(/aria-pressed=\{!!active\}/g)?.length, 2);
  assert.doesNotMatch(pantalla, /accessibilityRole="radio"/);
});

test('186: la pantalla del teléfono no promete verificar', () => {
  assert.match(leer('navigation/titulos.js'), /VerificarTelefono: 'Teléfono',/);
});

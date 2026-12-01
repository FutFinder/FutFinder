/**
 * Galería de Trofeos (212): el formulario no promete lo que el servidor
 * rechaza, y la foto va a la carpeta que exige el CHECK.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const T = require('../trofeos.js');

const hoy = new Date(2026, 11, 1);

test('validarTrofeo', () => {
  assert.equal(T.validarTrofeo({ titulo: '  ' }), 'Ponle un nombre al trofeo.');
  assert.match(T.validarTrofeo({ titulo: 'a'.repeat(61) }), /hasta 60/);
  assert.match(T.validarTrofeo({ titulo: 'Copa', descripcion: 'x'.repeat(141) }), /hasta 140/);
  assert.match(T.validarTrofeo({ titulo: 'Copa', anio: '2030' }, { ahora: hoy }), /entre 1900 y 2026/);
  assert.match(T.validarTrofeo({ titulo: 'Copa', anio: '1850' }, { ahora: hoy }), /entre 1900/);
  assert.equal(T.validarTrofeo({ titulo: 'Copa Ñuñoa', anio: '2026' }, { ahora: hoy }), null);
  assert.equal(T.validarTrofeo({ titulo: 'Copa', anio: '' }), null);
});

test('filaDeTrofeo recorta y convierte el año en fecha', () => {
  assert.deepEqual(T.filaDeTrofeo({ titulo: '  Copa  ', descripcion: '  ', anio: '2025' }), {
    titulo: 'Copa', descripcion: null, fecha: '2025-01-01',
  });
  assert.equal(T.filaDeTrofeo({ titulo: 'Copa' }).fecha, null);
});

test('normalizarTrofeo muestra el año', () => {
  const t = T.normalizarTrofeo({ id: '1', foto_url: 'u', titulo: 'Copa', fecha: '2026-01-01' });
  assert.equal(t.anio, '2026');
  assert.equal(T.normalizarTrofeo({ id: '2' }).anio, null);
});

test('anioDesdeTexto y rutaDeTrofeo', () => {
  assert.equal(T.anioDesdeTexto('año 2026!!'), '2026');
  assert.equal(T.rutaDeTrofeo('club-1', 'png', 123), 'club-1/trofeos/123.png');
});

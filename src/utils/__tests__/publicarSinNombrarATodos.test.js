/**
 * Auditoría 181 y 182: se puede publicar sin nombrar a los 12 del borrador
 * inicial, y los niveles del partido dicen a qué nivel de perfil equivalen.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const {
  asientosIniciales,
  libresDelBorrador,
  soloIdentificados,
  validarArmado,
  validarIdentificados,
} = require('../asientos.js');
const { equivalenciaEnPerfil, equivalenciaEnPartidos } = require('../equivalenciaNivel.js');
const { OPCIONES_NIVEL } = require('../playerMeta.js');

const leer = (ruta) => readFileSync(path.join(__dirname, ruta), 'utf8');

test('los sin identificar pasan a libres y el borrador inicial queda publicable', () => {
  const asientos = asientosIniciales();
  assert.ok(validarIdentificados(asientos), 'el borrador inicial pide nombres');
  const quedan = soloIdentificados(asientos);
  assert.deepEqual(quedan, []);
  assert.equal(libresDelBorrador(14, quedan), 13);
  assert.equal(validarArmado(14, quedan), null);
  assert.equal(validarIdentificados(quedan), null);
});

test('los que ya tienen nombre o cuenta se conservan', () => {
  const lista = [{ tipo: 'nombre', nombre: 'Tomás' }, { tipo: 'reservado' }, { tipo: 'amigo', user_id: 'u1' }];
  assert.deepEqual(soloIdentificados(lista), [lista[0], lista[2]]);
});

test('Publicar ofrece dejar libres los que no se saben', () => {
  assert.match(leer('../../screens/PublishMatchScreen.js'), /soloIdentificados\(draft\.asientos\)/);
});

test('cada nivel de partido y cada nivel de perfil tienen equivalencia, y coinciden', () => {
  const partido = ['recreativo', 'amateur', 'intermedio', 'competitivo', 'elite'];
  for (const p of partido) assert.match(equivalenciaEnPerfil(p), /Nivel [A-D]/, p);
  for (const { value, hint } of OPCIONES_NIVEL) {
    assert.ok(hint.includes(equivalenciaEnPartidos(value)), value);
    // Ida y vuelta: lo que el perfil A dice de «Élite», «Élite» lo dice de A.
    for (const p of partido) {
      const nombre = { recreativo: 'Recreativo', amateur: 'Amateur', intermedio: 'Intermedio', competitivo: 'Competitivo', elite: 'Élite' }[p];
      assert.equal(
        equivalenciaEnPartidos(value).includes(nombre),
        new RegExp(`\\b${value}\\b`).test(equivalenciaEnPerfil(p).replace('Nivel', '')),
        `${value} / ${p}`,
      );
    }
  }
  assert.match(leer('../../screens/PublishMatchScreen.js'), /equivalenciaEnPerfil\(n\.value\)/);
  assert.match(leer('../../screens/EditMatchScreen.js'), /equivalenciaEnPerfil\(form\.nivel\)/);
});

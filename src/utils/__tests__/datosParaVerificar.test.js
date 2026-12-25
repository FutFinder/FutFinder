const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  guardarDatosParaVerificar,
  leerDatosParaVerificar,
  olvidarDatosParaVerificar,
} = require('../datosParaVerificar.js');

test('LOS DATOS DE LA VERIFICACIÓN VIVEN EN MEMORIA Y SE PUEDEN RELEER', () => {
  olvidarDatosParaVerificar();
  assert.equal(leerDatosParaVerificar(), null);
  guardarDatosParaVerificar({ email: '  usuario@correo.cl ', fechaNacimiento: '2006-05-20', registro: true });
  const uno = leerDatosParaVerificar();
  assert.deepEqual(uno, { email: 'usuario@correo.cl', fechaNacimiento: '2006-05-20', registro: true });
  // Leer no borra: la pantalla puede volver a montarse.
  assert.deepEqual(leerDatosParaVerificar(), uno);
  olvidarDatosParaVerificar();
  assert.equal(leerDatosParaVerificar(), null);
});

test('EL CORREO Y LA FECHA NO VIAJAN COMO PARÁMETROS (EN WEB QUEDAN EN LA URL)', () => {
  const pantallas = path.join(__dirname, '..', '..', 'screens');
  for (const archivo of ['RegisterScreen.js', 'LoginScreen.js']) {
    const texto = fs.readFileSync(path.join(pantallas, archivo), 'utf8');
    assert.doesNotMatch(texto, /navigate\('Verification',\s*\{/, `${archivo} manda el correo por parámetro`);
  }
});

test('EN WEB SOBREVIVEN A LA RECARGA (SESSIONSTORAGE) Y SE BORRAN AL OLVIDARLOS', () => {
  const guardado = new Map();
  const previo = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
    setItem: (k, v) => guardado.set(k, String(v)),
    removeItem: (k) => guardado.delete(k),
  };
  try {
    olvidarDatosParaVerificar();
    guardarDatosParaVerificar({ email: 'usuario@correo.cl', fechaNacimiento: '2006-05-19', registro: true });
    // Simula la recarga: la memoria del módulo se pierde, la pestaña no.
    const copia = guardado.get('futfinder.datosParaVerificar');
    olvidarDatosParaVerificar();
    assert.equal(guardado.size, 0);
    guardado.set('futfinder.datosParaVerificar', copia);
    assert.deepEqual(leerDatosParaVerificar(), { email: 'usuario@correo.cl', fechaNacimiento: '2006-05-19', registro: true });
    // Basura en el almacén no rompe la pantalla.
    olvidarDatosParaVerificar();
    guardado.set('futfinder.datosParaVerificar', '{no es json');
    assert.equal(leerDatosParaVerificar(), null);
  } finally {
    olvidarDatosParaVerificar();
    if (previo === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = previo;
  }
});

/**
 * Nadie pregunta al servidor de Auth sólo para saber su propio id.
 *
 * `supabase.auth.getUser()` hace `GET /auth/v1/user` en cada llamada. El
 * 2026-12-01 eso era el 14 % de todas las peticiones de la app, y el hilo de
 * un desafío lo repetía cada 15 s en su sondeo. Para el id basta la sesión
 * local: `leerUsuarioLocal()` (`services/sesionLocal.js`), con la misma forma
 * `{ data: { user } }`.
 *
 * Esta prueba va por el texto de `src/` (sin comentarios ni pruebas): si
 * alguien vuelve a escribir `auth.getUser(`, falla con archivo y línea. Si
 * algún día hace falta el dato fresco del servidor (cambiar correo o
 * contraseña), se agrega ese archivo a PERMITIDOS con el motivo al lado.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..');

/** Archivo (relativo a src/) → por qué necesita el dato del servidor. */
const PERMITIDOS = {
  // Pregunta si la cuenta sigue existiendo: eso sólo lo sabe el servidor.
  [path.join('services', 'cuentaEliminada.js')]: true,
};

function archivosJs(dir) {
  const salida = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== '__tests__' && e.name !== 'node_modules') salida.push(...archivosJs(p));
    } else if (e.name.endsWith('.js')) {
      salida.push(p);
    }
  }
  return salida;
}

test('nadie llama a auth.getUser() para saber su propio id', () => {
  const culpables = [];
  for (const archivo of archivosJs(SRC)) {
    const rel = path.relative(SRC, archivo);
    if (PERMITIDOS[rel]) continue;
    fs.readFileSync(archivo, 'utf8')
      .split('\n')
      .forEach((l, i) => {
        if (/\.auth\s*\.\s*getUser\s*\(/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l)) {
          culpables.push(`${rel}:${i + 1}`);
        }
      });
  }
  assert.deepEqual(culpables, [], 'usa leerUsuarioLocal() de services/sesionLocal.js');
});

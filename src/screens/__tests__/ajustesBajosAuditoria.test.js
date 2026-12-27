/** Errores bajos de ajustes, accesibilidad y textos legales (30, 170–180). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

const { DOCUMENTOS_LEGALES, VERSION_LEGAL } = require('../../data/legal.js');
const { filtrosTrasReleerPreferencia, TODAS_LAS_REGIONES } = require('../../utils/filtrosIniciales.js');
const { expedienteLegible } = require('../../utils/moderacion.js');
const { entregarArchivoNativo } = require('../../utils/entregarArchivo.js');

const privacidad = JSON.stringify(DOCUMENTOS_LEGALES.privacidad);

test('30 y 178: privacidad nombra a Google y a Vercel sin obligar a aceptar de nuevo', () => {
  assert.match(privacidad, /Google: inicio de sesión/);
  assert.match(privacidad, /Vercel: alojamiento/);
  assert.equal(DOCUMENTOS_LEGALES.privacidad.actualizado, '26 de diciembre de 2026');
  assert.equal(VERSION_LEGAL, '2026-12-25');
});

test('170: Partidos relee la preferencia al volver, sin deshacer lo elegido a mano', () => {
  const regiones = ['Maule', 'Biobío'];
  const perfil = { pref_region: 'Maule', pref_comuna: null, region: null };
  const primera = filtrosTrasReleerPreferencia({ region: null, comuna: null }, perfil, null, regiones);
  assert.equal(primera.filtros.region, 'Maule');

  const aMano = { region: 'Biobío', comuna: null };
  assert.equal(filtrosTrasReleerPreferencia(aMano, perfil, primera.clave, regiones).filtros, aMano);

  const cambiada = { ...perfil, pref_region: 'Biobío' };
  assert.equal(filtrosTrasReleerPreferencia(primera.filtros, cambiada, primera.clave, regiones).filtros.region, 'Biobío');

  const todas = { ...perfil, pref_region: TODAS_LAS_REGIONES };
  assert.equal(filtrosTrasReleerPreferencia(primera.filtros, todas, primera.clave, regiones).filtros.region, null);

  assert.match(leer('src/screens/PartidosScreen.js'), /useFocusEffect\(\s*useCallback\(\(\) => \{[\s\S]{0,400}filtrosTrasReleerPreferencia/);
});

test('171 y 172: el aviso se anuncia, su cierre tiene nombre y cada casilla dice su dígito', () => {
  const banner = leer('src/components/Banner.js');
  assert.match(banner, /'alert'/);
  assert.match(banner, /accessibilityLabel="Cerrar aviso"/);
  assert.match(leer('src/screens/SettingsScreen.js'), /Dígito \$\{i \+ 1\} de/);
  assert.match(leer('src/screens/VerificationScreen.js'), /Dígito \$\{i \+ 1\} de/);
});

test('173: toda pantalla con nombre propio tiene título de pestaña', () => {
  const fuente = leer('src/navigation/AppNavigator.js') + leer('src/navigation/MainTabs.js');
  const titulos = leer('src/navigation/titulos.js');
  // Main y Splash usan el general; CreateTab no se dibuja; la galería es de desarrollo.
  const sinTitulo = new Set(['Main', 'Splash', 'CreateTab', 'ReservasUiGallery']);
  const faltan = [...fuente.matchAll(/\.Screen\s+name="(\w+)"([\s\S]*?)\/>/g)]
    .filter(([, nombre, resto]) => !sinTitulo.has(nombre) && !/title:/.test(resto))
    .map(([, nombre]) => nombre)
    .filter((nombre) => !new RegExp(`^\\s+${nombre}:`, 'm').test(titulos));
  assert.deepEqual(faltan, []);
});

test('174: el reporte dice que viaja el tipo de sistema, no el dispositivo', () => {
  const pantalla = leer('src/screens/ReportarProblemaScreen.js');
  assert.match(pantalla, /tipo de sistema/);
  assert.doesNotMatch(pantalla, /y el dispositivo viajan/);
});

test('175: un historial que no cargó se declara como incompleto', () => {
  const fuente = leer('src/services/dataExport.js');
  assert.match(fuente, /getAttendanceHistoryFor\(profile\.id, 1000\)/);
  assert.match(fuente, /historial === null \? 'tu historial de partidos'/);
});

function sistemaFalso({ permiso = true } = {}) {
  const pasos = [];
  return {
    pasos,
    cacheDirectory: 'file:///cache/',
    writeAsStringAsync: async (uri) => pasos.push(['escribe', uri]),
    deleteAsync: async (uri) => pasos.push(['borra', uri]),
    StorageAccessFramework: {
      requestDirectoryPermissionsAsync: async () => ({ granted: permiso, directoryUri: 'content://carpeta' }),
      createFileAsync: async (dir, nombre, tipo) => { pasos.push(['crea', nombre, tipo]); return `${dir}/${nombre}.json`; },
    },
  };
}

test('176: iOS comparte un archivo y después lo borra', async () => {
  const sistema = sistemaFalso();
  const compartido = [];
  await entregarArchivoNativo({ json: '{}', nombre: 'datos.json', plataforma: 'ios', fs: sistema, share: async (c) => compartido.push(c) });
  assert.deepEqual(compartido, [{ url: 'file:///cache/datos.json' }]);
  assert.deepEqual(sistema.pasos.map((p) => p[0]), ['escribe', 'borra']);
});

test('176: Android guarda el .json en la carpeta elegida, o nada si se cancela', async () => {
  const sistema = sistemaFalso();
  const args = { json: '{}', nombre: 'datos.json', plataforma: 'android', share: async () => { throw new Error('no'); } };
  assert.deepEqual(await entregarArchivoNativo({ ...args, fs: sistema }), { cancelado: false });
  assert.deepEqual(sistema.pasos[0], ['crea', 'datos', 'application/json']);
  const negado = sistemaFalso({ permiso: false });
  assert.deepEqual(await entregarArchivoNativo({ ...args, fs: negado }), { cancelado: true });
  assert.deepEqual(negado.pasos, []);
  assert.doesNotMatch(leer('src/screens/SettingsScreen.js'), /Share\.share\(\{ message: json/);
});

test('177: la página de eliminar la cuenta dice que hay que escribir ELIMINAR', () => {
  assert.match(JSON.stringify(DOCUMENTOS_LEGALES.eliminarCuenta), /Escribe ELIMINAR/);
});

test('179: el número sólo se ofrece quitar si el servidor lo permite', () => {
  const pantalla = leer('src/screens/VerificarTelefonoScreen.js');
  assert.match(pantalla, /datos\.se_puede_quitar \?/);
  assert.match(leer('src/services/trueScore.js'), /rpc\('quitar_telefono'\)/);
});

test('180: el expediente se lee en frases, sin JSON ni identificadores', () => {
  const lineas = expedienteLegible({
    desafio: { id: 'abc-123', estado: 'bloqueado_sancion', motivo_cierre: null },
    partido: { titulo: 'Partido de prueba', estado: 'cancelado', inscritos: 0, cancha_nombre: 'Cancha 1', comuna: 'Talca' },
    sancion: { tipo: 'cancelacion_tardia', estado: 'vigente' },
    tiempos: { horas_de_aviso: 1.5 },
    eventos: [{ tipo: 'encuentro_cancelado', created_at: '2026-12-01' }],
  }, () => 'FECHA');
  const texto = lineas.join('\n');
  assert.doesNotMatch(texto, /[{}"]|abc-123|bloqueado_sancion/);
  for (const frase of [
    'Estado del desafío: Bloqueado por sanción',
    'Sanción: Cancelación tardía',
    'Inscritos: 0',
    'Aviso de la cancelación: 1,5 horas antes del partido',
    'FECHA — Encuentro cancelado',
  ]) assert.ok(lineas.includes(frase), `falta «${frase}» en:\n${texto}`);
  assert.deepEqual(expedienteLegible(null), []);
  assert.doesNotMatch(leer('src/screens/ModeracionScreen.js'), /JSON\.stringify/);
});

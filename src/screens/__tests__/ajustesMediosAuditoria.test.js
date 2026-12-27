/**
 * Errores medios 157 a 168 de la auditoría profunda: Ajustes, avisos
 * emergentes, recuperar contraseña y cuenta guardada.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (archivo) => fs.readFileSync(path.join(__dirname, '..', '..', archivo), 'utf8');
const pantalla = leer('screens/SettingsScreen.js');
const host = leer('components/NotificationToastHost.js');
const recuperar = leer('screens/RecuperarContrasenaScreen.js');

const RM = 'Metropolitana';
const VALPO = 'Valparaíso';
const COMUNAS = { [RM]: ['Ñuñoa', 'Santiago'], [VALPO]: ['Quilpué'] };
const comunasDe = (r) => COMUNAS[r] || [];

test('#157: a un menor de 18 el interruptor de búsquedas le sale apagado y explicado', () => {
  assert.match(pantalla, /const esMenor = profile\?\.edad != null && profile\.edad < 18;/);
  assert.match(pantalla, /Disponible desde los 18 años/);
  assert.match(pantalla, /value=\{!esMenor && \(profile\?\.privacy_visible_in_search \?\? true\)\}/);
  assert.match(pantalla, /disabled=\{esMenor\}/);
});

test('#158: el radio dice que es de Inicio y que necesita la ubicación', () => {
  assert.match(pantalla, /Partidos cerca de ti en Inicio\. Necesita tu ubicación/);
});

test('#159: la hoja precarga la comuna elegida en Ajustes, nunca la del perfil', async () => {
  const { ubicacionElegible } = await import('../../utils/filtrosIniciales.js');
  const elegir = (perfil) => ubicacionElegible(perfil, [RM, VALPO], comunasDe);
  assert.deepEqual(elegir({ region: RM, comuna: 'Ñuñoa' }), { region: RM, comuna: '' });
  assert.deepEqual(elegir({ pref_region: RM, region: RM, comuna: 'Ñuñoa' }), { region: RM, comuna: '' });
  assert.deepEqual(elegir({ pref_region: RM, pref_comuna: 'Santiago' }), { region: RM, comuna: 'Santiago' });
  assert.match(pantalla, /ubicacionElegible\(profile, NOMBRES_DE_REGION, getComunasOfRegion\)/);
});

test('#160: «Todas las regiones» se puede elegir y no cae a la región del perfil', async () => {
  const { ubicacionElegible, filtrosConPreferencia, TODAS_LAS_REGIONES } = await import('../../utils/filtrosIniciales.js');
  const { zonaDelPerfil } = await import('../../utils/partidosDeTuZona.js');
  const perfil = { pref_region: TODAS_LAS_REGIONES, region: RM, comuna: 'Ñuñoa' };
  const filtros = { region: null, comuna: null };
  assert.equal(filtrosConPreferencia(filtros, perfil, [RM, VALPO]), filtros);
  assert.equal(zonaDelPerfil(perfil, [RM, VALPO]), null);
  assert.deepEqual(ubicacionElegible(perfil, [RM, VALPO], comunasDe), { region: TODAS_LAS_REGIONES, comuna: '' });
  assert.match(pantalla, /opciones=\{\[TODAS_LAS_REGIONES, \.\.\.NOMBRES_DE_REGION\]\}/);
});

test('#161: el resumen de una fila puede ocupar tres líneas', () => {
  assert.match(pantalla, /style=\{\[styles\.rowSubtitle[\s\S]{0,120}numberOfLines=\{3\}/);
});

test('#162: un tipo apagado no abre ventana emergente', async () => {
  const { debeAbrirToast } = await import('../../utils/notificationToasts.js');
  const chat = { type: 'message_new', data: { threadKey: 'h1' } };
  assert.equal(debeAbrirToast(chat, { notif_chat: false }, null), false);
  assert.equal(debeAbrirToast({ type: 'club_challenge' }, { notif_clubs: false }, null), false);
  assert.equal(debeAbrirToast(chat, { notif_chat: true }, new Set(['h1'])), false);
  assert.equal(debeAbrirToast(chat, {}, null), true, 'sin saber las preferencias, se muestra');
  assert.equal(debeAbrirToast({ type: 'reserva_confirmada' }, { notif_matches: false }, null), true);
  assert.match(host, /misAjustes\(\)/);
  assert.match(host, /if \(!debeAbrirToast\(notif, ajustes, silenciados\)\) return;/);
});

test('#163: con el permiso negado Ajustes lo dice y ofrece activarlo', () => {
  assert.match(pantalla, /estadoDelPermisoPush\(\)/);
  assert.match(pantalla, /Las notificaciones están desactivadas/);
  assert.match(pantalla, /Linking\.openSettings\(\)/);
});

test('#164: recuperar desde Ajustes termina avisando', () => {
  const rama = recuperar.slice(recuperar.indexOf('if (desdeAjustes) {\n      setCargando(false)'));
  assert.match(rama.slice(0, 400), /notify\('Contraseña actualizada'/);
});

test('#165: pedir otro correo olvida la cuenta guardada; al salir se guarda el vigente', async () => {
  const { cuentaARecordar } = await import('../../utils/cuentaARecordar.js');
  assert.deepEqual(cuentaARecordar({ email: 'nuevo@ejemplo.cl' }), { guardar: 'nuevo@ejemplo.cl' });
  assert.deepEqual(cuentaARecordar({ email: 'a@ejemplo.cl', new_email: 'b@ejemplo.cl' }), { olvidar: true });
  assert.deepEqual(cuentaARecordar(null), {}, 'sin respuesta no se toca nada');
  const cambio = pantalla.slice(pantalla.indexOf('await changeEmail('), pantalla.indexOf('const handleResendEmailOtp'));
  assert.match(cambio, /forgetRememberedAccount\(\)/);
  const salida = pantalla.slice(pantalla.indexOf('const handleLogout'), pantalla.indexOf('const handleExportData'));
  assert.ok(salida.indexOf('recordarCorreoVigente()') > 0);
  assert.ok(salida.indexOf('recordarCorreoVigente()') < salida.indexOf('await signOut()'));
});

test('#167: cada interruptor se anuncia con el título de su fila', () => {
  assert.match(pantalla, /accessibilityLabel=\{label\}/);
  const toggles = pantalla.match(/<Toggle\b[\s\S]*?\/>/g);
  assert.equal(toggles.length, 5);
  for (const t of toggles) assert.match(t, /label="[^"]+"/);
});

test('#168: el radio se cambia con botones y tocando la barra', () => {
  assert.match(pantalla, /accessibilityLabel="Disminuir el radio de búsqueda"/);
  assert.match(pantalla, /accessibilityLabel="Aumentar el radio de búsqueda"/);
  assert.match(pantalla, /nativeEvent\.locationX/);
});

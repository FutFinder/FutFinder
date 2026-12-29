/**
 * Ajustes: los avisos se ven y dicen lo que pasó (#153, #154 y #155 de la
 * auditoría profunda).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (archivo) => fs.readFileSync(path.join(__dirname, '..', '..', archivo), 'utf8');
const pantalla = leer('screens/SettingsScreen.js');
const servicio = leer('services/settings.js');

test('#153: en la web se dice que los interruptores son de las notificaciones del teléfono', async () => {
  const { notaDeNotificaciones } = await import('../../utils/notificationPreferences.js');
  const web = notaDeNotificaciones('web');
  assert.match(web, /notificaciones de tu teléfono/);
  assert.match(web, /En la web/);
  assert.match(web, /reservas y pagos siempre llegan/);
  assert.doesNotMatch(notaDeNotificaciones('ios'), /En la web/);
  assert.match(pantalla, /notaDeNotificaciones\(Platform\.OS\)/);
});

test('#154: el aviso queda fuera del scroll, a la vista desde cualquier altura', () => {
  const aviso = pantalla.indexOf('{banner && (');
  const scroll = pantalla.indexOf('contentContainerStyle={styles.scroll}');
  assert.ok(aviso > 0 && scroll > 0, 'no se encontró el aviso o el scroll');
  assert.ok(aviso < pantalla.lastIndexOf('<ScrollView', scroll), 'el aviso volvió a quedar dentro del scroll');
});

test('#154: el temporizador de un aviso anterior no borra el siguiente', () => {
  assert.match(pantalla, /clearTimeout\(bannerTimerRef\.current\)/);
});

test('#155: Ajustes cambia la contraseña cerrando las otras sesiones y lo cuenta', () => {
  assert.match(servicio, /cambiarPasswordCerrandoOtras\(supabase\.auth, newPassword, currentPassword\)/);
  assert.match(pantalla, /Cerramos tus otras sesiones/);
  assert.match(pantalla, /otrasSinCerrar/);
  assert.match(pantalla, /reintentarCierreDeSesiones/);
});

/**
 * Errores bajos de la auditoría profunda (2026-12-26): acceso, perfil,
 * partidos y textos. El número es el del informe.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const leer = (r) => fs.readFileSync(path.join(__dirname, '../..', r), 'utf8');

test('17: el correo sin confirmar lleva a la verificación aunque venga con error', () => {
  const s = leer('screens/LoginScreen.js');
  const verificar = s.indexOf('if (result.needsVerification)');
  assert.ok(verificar > 0 && verificar < s.indexOf('if (result.error)'));
});

test('18: si el código no salió, la verificación lo dice y no hace esperar', async () => {
  const { avisoDeEnvio, MENSAJES_ALTA } = await import('../altaPorCorreo.js');
  assert.equal(avisoDeEnvio(undefined), null);
  assert.equal(avisoDeEnvio({ error: null, esperar: 0 }), null);
  assert.match(avisoDeEnvio({ error: {}, esperar: 38 }), /38 s/);
  assert.equal(avisoDeEnvio({ error: true, esperar: 0 }), MENSAJES_ALTA.envioFallido);

  const { guardarDatosParaVerificar, leerDatosParaVerificar } = await import('../datosParaVerificar.js');
  guardarDatosParaVerificar({ email: 'a@b.cl', envio: { error: true, esperar: 0 } });
  assert.deepEqual(leerDatosParaVerificar().envio, { error: true, esperar: 0 });
  guardarDatosParaVerificar({ email: 'a@b.cl', envio: { error: null, esperar: 0 } });
  assert.equal(leerDatosParaVerificar().envio, undefined);
});

test('20: salir a mitad de «Crea tu contraseña» se pregunta antes de cerrar la sesión', () => {
  const s = leer('screens/RecuperarContrasenaScreen.js');
  assert.ok(s.indexOf('confirmarRef.current(') < s.indexOf('signOut().finally'));
  assert.match(s, /\{dialogo\}/);
});

test('21-24: el tutorial usa las palabras de la app y ninguna persona inventada', () => {
  const s = leer('screens/TutorialScreen.js');
  for (const viejo of ['MVPs', 'Nivel B', 'Inscribirme', '>RAT<', '@camila', '@rodrigo', '@javiera', '@matias']) {
    assert.ok(!s.includes(viejo), viejo);
  }
});

test('28: con el código de dos pasos pendiente no se ofrece crear cuenta', () => {
  assert.match(leer('navigation/withAuthGuard.js'), /VistaSinSesion && !mfaPendiente && !esSalidaVoluntaria/);
  assert.match(leer('screens/UnirseClubScreen.js'), /if \(mfaPendiente\)/);
});

test('29: el saludo usa el nombre que manda Google', async () => {
  const { nombreParaSaludo } = await import('../saludo.js');
  const con = (user_metadata) => nombreParaSaludo({ user_metadata }, 'usuario');
  assert.equal(con({ full_name: 'Nombre Apellido' }), 'Nombre');
  assert.equal(con({ name: 'Nombre Apellido' }), 'Nombre');
  assert.equal(con({ nombre: 'Elegido', full_name: 'Nombre Apellido' }), 'Elegido');
  assert.equal(con({}), 'usuario');
});

test('47: /importante fuera del club se explica, sin hablar de permisos ni migraciones', () => {
  const s = leer('screens/ChatThreadScreen.js');
  assert.ok(s.indexOf("important && t?.type !== 'club'") < s.indexOf('important && !isClubAdmin'));
  assert.doesNotMatch(leer('services/messages.js'), /'[^'\n]*aplica la migración[^'\n]*'/);
});

test('53: «Ver más» cuenta los saltos de línea', async () => {
  const { biografiaPasaDe } = await import('../biografia.js');
  assert.equal(biografiaPasaDe('a\nb\nc\nd\ne', 3), true);
  assert.equal(biografiaPasaDe('corta', 3), false);
  assert.equal(biografiaPasaDe('x'.repeat(151), 3), true);
  assert.equal(biografiaPasaDe(null, 3), false);
});

test('78: la lista de espera no promete un número', async () => {
  const { textoDeEspera } = await import('../../services/matchRules.js');
  assert.equal(textoDeEspera(0, false), 'Todavía no hay nadie en la lista.');
  assert.equal(textoDeEspera(1, false), 'Hay 1 persona en la lista.');
  assert.match(textoDeEspera(2, true), /2 personas.*«Muy confiable» tienen prioridad/);
  assert.doesNotMatch(leer('screens/MatchDetailScreen.js'), /Anotarme como número|Serías el número/);
});

test('81: un partido cancelado o jugado no se comparte como invitación', () => {
  const s = leer('components/partidos/ShareSheet.js');
  assert.match(s, /Partido cancelado/);
  assert.match(s, /cierre \? null : \[cupos/);
});

test('82: en Confirmados cada jugador sale una vez', () => {
  assert.match(leer('screens/ManageMatchScreen.js'), /: contadorDeJugadores\(match\) \? null : \(\n\s+<Card/);
});

test('83: las sugerencias de la búsqueda vacía se aplican al tocarlas', () => {
  assert.match(leer('components/partidos/StateViews.js'), /onPress=\{\(\) => onAplicar\?\.\(s\)\}/);
  assert.match(leer('screens/PartidosScreen.js'), /setFilters\(s\.filtros\)/);
});

test('206: la dirección se lee como en Chile, sin lo que sobra ni la cancha repetida', async () => {
  const { direccionCorta } = await import('../direccionCorta.js');
  const larga = 'Plaza Uno, 1234, Avenida Dos, Santiago, Provincia de Santiago, Región Metropolitana de Santiago, 8320000, Chile';
  assert.equal(direccionCorta(larga, 'plaza uno'), 'Avenida Dos 1234, Santiago');
  assert.equal(direccionCorta('Avenida Dos 1234'), 'Avenida Dos 1234');
  assert.equal(direccionCorta('Avenida Dos, 1234, Santiago'), 'Avenida Dos 1234, Santiago');
  assert.equal(direccionCorta('Plaza Uno', 'Plaza Uno'), 'Plaza Uno');
  assert.equal(direccionCorta(null), '');
});

test('210: Premium con un solo integrante no repite el precio «por persona»', async () => {
  const { subtituloPremium } = await import('../premiumClub.js');
  assert.doesNotMatch(subtituloPremium({ plan: 'gratis' }, 1), /por persona/);
});

test('212: el chat de un partido sin mensajes no muestra la fecha del partido como hora', () => {
  assert.match(leer('components/chat/ConversationCard.js'), /sinMensajes \? '' : threadTimeLabel/);
});

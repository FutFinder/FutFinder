/**
 * Pruebas del cableado de sesión.
 *
 * Verifican, leyendo el código fuente, las conexiones de las que depende la
 * seguridad de la sesión y que no se ven en una prueba de lógica pura:
 * que la sesión se restaure al recargar, que cerrar sesión se propague, que
 * nadie vuelva a tratar "sin configuración" como "autenticado" y que no se
 * escriban contraseñas ni tokens en la consola.
 *
 * Son pruebas de regresión del fallo que originó este archivo: un login que
 * caía a `signUp` dejaba entrar con cualquier correo inventado, y
 * `isAuthenticated` daba true sin sesión cuando faltaban las variables de
 * entorno.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');

function leer(relativo) {
  return fs.readFileSync(path.join(RAIZ, relativo), 'utf8');
}

/** Todos los archivos .js de src/, sin las pruebas. */
function fuentesDeLaApp() {
  const salida = [];
  (function recorrer(dir) {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name !== '__tests__') recorrer(completo);
      } else if (entrada.name.endsWith('.js')) {
        salida.push({ ruta: path.relative(RAIZ, completo), texto: fs.readFileSync(completo, 'utf8') });
      }
    }
  })(RAIZ);
  return salida;
}

// --- Restauración de sesión ----------------------------------------------

test('el cliente de Supabase persiste y refresca la sesión (se recupera al recargar)', () => {
  const fuente = leer('services/supabase.js');
  assert.match(fuente, /persistSession:\s*true/, 'persistSession debe estar activo');
  assert.match(fuente, /autoRefreshToken:\s*true/, 'autoRefreshToken debe estar activo');
  // Desde el lote C la sesión va al almacén seguro del teléfono (Keychain /
  // Keystore), no a AsyncStorage sin cifrar: ver utils/almacenSeguro.js.
  assert.match(fuente, /storage: Platform\.OS === 'web' \? undefined : almacenDeSesion/,
    'en nativo la sesión se guarda en el almacén seguro');
});

test('el contexto pide la sesión guardada al montar y escucha los cambios', () => {
  const fuente = leer('contexts/AuthContext.js');
  assert.match(fuente, /supabase\.auth\.getSession\(\)/, 'debe restaurar la sesión guardada');
  assert.match(fuente, /onAuthStateChange/, 'debe escuchar cambios de sesión');
  assert.match(fuente, /unsubscribe/, 'debe soltar la suscripción al desmontar');
});

test('la navegación no se monta hasta que la sesión esté resuelta (no se filtra contenido privado)', () => {
  const fuente = leer('navigation/AppNavigator.js');
  assert.match(fuente, /if\s*\(!isReady\)/, 'debe esperar isReady antes de montar el navegador');
});

// --- El bypass que causaba el fallo --------------------------------------

test('isAuthenticated exige una sesión usable, no la ausencia de configuración', () => {
  const fuente = leer('contexts/AuthContext.js');
  assert.match(
    fuente,
    /const\s+isAuthenticated\s*=\s*isSessionUsable\(session\)/,
    'isAuthenticated debe calcularse con isSessionUsable(session)'
  );
  assert.doesNotMatch(
    fuente,
    /isAuthenticated\s*=\s*!isSupabaseConfigured/,
    'sin configuración NO se puede considerar autenticado'
  );
});

test('ningún archivo trata "sin Supabase configurado" como sesión válida', () => {
  const sospechosos = fuentesDeLaApp()
    .filter(({ texto }) => /!isSupabaseConfigured\s*\|\|\s*(!!)?session/.test(texto))
    .map(({ ruta }) => ruta);
  assert.deepEqual(sospechosos, [], `reintroducen el bypass de modo demo: ${sospechosos.join(', ')}`);
});

test('el login ya no existe como "inicia sesión o registra" (signInOrUp)', () => {
  const usos = fuentesDeLaApp()
    .filter(({ texto }) => /signInOrUp/.test(texto))
    .map(({ ruta }) => ruta);
  assert.deepEqual(usos, [], `signInOrUp reintroducido en: ${usos.join(', ')}`);
});

test('la pantalla de login no registra usuarios al iniciar sesión', () => {
  const fuente = leer('screens/LoginScreen.js');
  assert.match(fuente, /loginWithEmail/, 'debe usar loginWithEmail');
  // Login y Registro son pantallas separadas (LoginScreen / RegisterScreen):
  // ya no hay un modo isSignUp que decida entre ambas llamadas, así que
  // registrar solo puede pasar navegando a otra pantalla, nunca desde acá.
  assert.doesNotMatch(
    fuente,
    /registerWithEmail/,
    'Login no debe registrar a nadie: eso es responsabilidad exclusiva de RegisterScreen'
  );
});

test('el registro solo se alcanza navegando explícitamente a la pantalla de Registro', () => {
  const registro = leer('screens/RegisterScreen.js');
  assert.match(registro, /registerWithEmail/, 'RegisterScreen debe usar registerWithEmail');

  const login = leer('screens/LoginScreen.js');
  assert.match(
    login,
    /navigation\.navigate\('Register'\)/,
    "desde Login se llega a Register con una navegación explícita, nunca registrando de forma implícita"
  );
});

test('el registro no usa auth.signUp en ninguna parte (dejaría cuentas usables sin verificar)', () => {
  const usos = fuentesDeLaApp()
    .filter(({ texto }) => /\bauth\.signUp\(|authClient\.signUp\(/.test(soloCodigo(texto)))
    .map(({ ruta }) => ruta);
  assert.deepEqual(
    usos,
    [],
    `signUp crea una cuenta con contraseña que, con la autoconfirmación activa, sirve para iniciar sesión sin haber demostrado el correo: ${usos.join(', ')}`
  );
});

test('el registro manda un código con signInWithOtp y no crea contraseña usable antes de verificar', () => {
  const politica = leer('services/authPolicy.js');
  assert.match(politica, /authClient\.signInWithOtp\(/, 'performSignUp debe usar signInWithOtp');
  assert.match(politica, /shouldCreateUser:\s*true/, 'el registro sí crea la cuenta, pero sin contraseña');
});

test('la contraseña en tránsito vive solo en memoria, nunca en disco ni en la navegación', () => {
  const holder = soloCodigo(leer('services/pendingSignUp.js'));
  assert.doesNotMatch(holder, /AsyncStorage|localStorage|sessionStorage/, 'no se persiste');
  assert.match(holder, /pendiente = null/, 'se borra al consumirla');

  // La contraseña no puede viajar como parámetro de navegación.
  const login = leer('screens/LoginScreen.js');
  assert.doesNotMatch(
    login,
    /navigation\.navigate\('Verification',\s*\{[^}]*password/,
    'la contraseña no se pasa por parámetros de navegación'
  );
});

test('el login solo navega a una ruta privada usando decideAuthDestination', () => {
  const fuente = leer('screens/LoginScreen.js');
  assert.match(fuente, /decideAuthDestination/, 'el destino lo decide la política, no la pantalla');
  assert.match(fuente, /destino === 'login'/, 'sin sesión usable no se entra');
});

// --- Cierre de sesión ----------------------------------------------------

test('cerrar sesión llama al proveedor y saca al usuario del área privada', () => {
  const settings = leer('screens/SettingsScreen.js');
  assert.match(settings, /import\s+\{\s*signOut\s*\}/, 'Ajustes importa signOut');
  assert.match(settings, /await\s+signOut\(\{ enTodos \}\)/, 'Ajustes llama a signOut');

  const auth = leer('services/auth.js');
  assert.match(auth, /supabase\.auth\.signOut\(\{ scope: enTodos \? 'global' : 'local' \}\)/, 'signOut debe llamar al proveedor');

  // La guarda reacciona a la pérdida de sesión con un reset: sin historial que
  // permita volver atrás a una pantalla privada.
  const guarda = leer('navigation/withAuthGuard.js');
  assert.match(guarda, /reset\(\{/, 'debe usar reset, no navigate, al perder la sesión');
  assert.match(guarda, /routes:\s*\[\{\s*name:\s*'Login'\s*\}\]/, 'el reset deja solo Login en el historial');
  assert.match(guarda, /if\s*\(!isAuthenticated\)/, 'sin sesión no se renderiza la pantalla privada');
});

// --- Secretos y registros ------------------------------------------------

test('no se escriben contraseñas ni tokens en la consola', () => {
  const filtraciones = [];
  for (const { ruta, texto } of fuentesDeLaApp()) {
    const lineas = texto.split('\n');
    lineas.forEach((linea, i) => {
      if (!/console\.(log|warn|error|info|debug)/.test(linea)) return;
      if (/\b(password|contrasena|contraseña|access_token|refresh_token|anon_key|apiKey|secret)\b/i.test(linea)) {
        filtraciones.push(`${ruta}:${i + 1}`);
      }
    });
  }
  assert.deepEqual(filtraciones, [], `posibles filtraciones en consola: ${filtraciones.join(', ')}`);
});

/** Quita comentarios: varias notas del repo mencionan `service_role` justamente
 *  para documentar que esa operación NO se hace desde el cliente. */
function soloCodigo(texto) {
  return texto
    .split('\n')
    .filter((linea) => {
      const t = linea.trim();
      return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    })
    .join('\n');
}

test('no hay claves de servicio ni secretos administrativos en el código cliente', () => {
  const sospechosos = fuentesDeLaApp()
    .filter(({ texto }) =>
      /service_role|SERVICE_ROLE|SUPABASE_SERVICE|secret_key|SECRET_KEY/.test(soloCodigo(texto))
    )
    .map(({ ruta }) => ruta);
  assert.deepEqual(sospechosos, [], `claves administrativas en cliente: ${sospechosos.join(', ')}`);
});

test('no hay tokens JWT escritos a mano en el código', () => {
  const sospechosos = fuentesDeLaApp()
    .filter(({ texto }) => /['"`]eyJ[A-Za-z0-9_-]{10,}/.test(soloCodigo(texto)))
    .map(({ ruta }) => ruta);
  assert.deepEqual(sospechosos, [], `tokens escritos a mano en: ${sospechosos.join(', ')}`);
});

test('las credenciales del cliente vienen de variables de entorno EXPO_PUBLIC, no escritas a mano', () => {
  const fuente = leer('services/supabase.js');
  assert.match(fuente, /process\.env\.EXPO_PUBLIC_SUPABASE_URL/);
  assert.match(fuente, /process\.env\.EXPO_PUBLIC_SUPABASE_ANON_KEY/);
  // Una URL de proyecto real escrita en el código sería un secreto versionado.
  assert.doesNotMatch(
    fuente.replace(/placeholder\.supabase\.co/g, ''),
    /https:\/\/[a-z0-9]{20}\.supabase\.co/,
    'no debe haber una URL de proyecto real en el código'
  );
});

test('ni el registro ni el login ofrecen un inicio con terceros que no funciona', () => {
  // Eran «Continuar con Google / Apple» que sólo decían «Muy pronto»: Apple
  // rechaza funciones de relleno (guía 2.1). Desde el 2026-12-23 Google
  // funciona, pero SÓLO en la web: en la app nativa ofrecer Google obliga a
  // ofrecer también Apple (guía 4.8), y no hay ni lo uno ni lo otro. Así que
  // el botón tiene que depender de `GOOGLE.disponible`, que es «es web».
  for (const pantalla of ['screens/RegisterScreen.js', 'screens/LoginScreen.js']) {
    const fuente = leer(pantalla).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(fuente, /Continuar con Apple|Muy pronto/, `${pantalla} volvió a mostrar un botón de relleno`);
    assert.match(fuente, /GOOGLE\.disponible/, `${pantalla} muestra Google sin mirar si es web`);
  }
  assert.match(leer('services/auth.js'), /disponible: Platform\.OS === 'web'/);
});

test('ninguna pantalla de reservas ofrece algo que sólo dice «Muy pronto»', () => {
  // «Cómo llegar» en la ficha del recinto y «cambiar» la ubicación (que además
  // mostraba «Ñuñoa, Santiago» a todos) se quitaron el 2026-11-18: Apple
  // rechaza funciones de relleno (guía 2.1).
  for (const pantalla of ['screens/ReservasScreen.js', 'screens/ComplejoDetailScreen.js']) {
    const fuente = leer(pantalla).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(fuente, /Muy pronto|proximamente\(|Ñuñoa, Santiago/, `${pantalla} volvió a mostrar algo de relleno`);
  }
});

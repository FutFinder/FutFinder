/**
 * Política de autenticación de FutFinder.
 *
 * Módulo puro: no importa React Native ni el cliente de Supabase, así que
 * `npm test` lo puede ejecutar en Node y el cliente de auth se inyecta. Acá
 * vive la única decisión que importa —¿esta persona tiene sesión válida?— y
 * la traducción de los errores del proveedor a mensajes en español.
 *
 * Regla que este módulo existe para sostener: el login SOLO inicia sesión.
 * Nunca registra. Antes, un login fallido caía a `signUp` y, como el
 * proyecto tiene la confirmación de correo desactivada, Supabase autoconfirma
 * y devuelve sesión al instante: cualquier correo inventado entraba a la app
 * creando una cuenta real de paso. Registrarse es un acto explícito y
 * separado (`performSignUp`).
 *
 * La verificación de credenciales la hace Supabase Auth contra su tabla de
 * usuarios; acá jamás se compara una contraseña.
 */

// Con extensión: este módulo lo carga Node en `npm test` como ESM, y ahí la
// resolución sin extensión falla. Metro acepta las dos formas.
import { MIN_PASSWORD } from '../utils/passwordStrength.js';
import { limpiarNombre } from '../utils/saludo.js';

export { MIN_PASSWORD };

export const MENSAJES = {
  correoRequerido: 'Ingresa tu correo electrónico',
  correoInvalido: 'Revisa tu correo: parece que está mal escrito',
  passwordRequerida: 'Ingresa tu contraseña',
  credencialesInvalidas: 'Correo o contraseña incorrectos',
  correoSinConfirmar:
    'Todavía no confirmas tu correo. Te enviamos un código para activar tu cuenta.',
  yaRegistrado: 'Ya existe una cuenta con este correo. Inicia sesión.',
  correoNoRecibeMensajes:
    'Ese correo no existe o no puede recibir mensajes. Revisa que esté bien escrito.',
  passwordDebil:
    `Tu contraseña es muy débil: usa al menos ${MIN_PASSWORD} caracteres, ` +
    'con minúscula, mayúscula, número y símbolo.',
  passwordCorta: `Tu contraseña es muy corta: usa al menos ${MIN_PASSWORD} caracteres.`,
  passwordSinVariedad:
    'Tu contraseña necesita al menos una minúscula, una mayúscula, un número y un símbolo.',
  demasiadosIntentos: 'Demasiados intentos. Espera un momento y vuelve a intentar.',
  codigoInvalido: 'El código no es correcto o ya venció. Pide uno nuevo.',
  sinConexion: 'Sin conexión. Revisa tu internet e intenta de nuevo.',
  captcha:
    'No pudimos confirmar que eres una persona. Revisa tu internet o desactiva el bloqueador de anuncios, e intenta de nuevo.',
  contrasenaActual: 'La contraseña actual no es la que escribiste.',
  mismaPassword: 'Usa una contraseña distinta a la que ya tienes.',
  inesperado: 'No pudimos completar la operación. Intenta de nuevo.',
  faltaConfiguracion:
    'La app no está conectada a su servidor. Avisa al equipo de FutFinder.',
};

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Errores del proveedor → mensaje nuestro. Nunca se muestra el texto crudo. */
const POR_CODIGO = {
  invalid_credentials: MENSAJES.credencialesInvalidas,
  invalid_grant: MENSAJES.credencialesInvalidas,
  user_not_found: MENSAJES.credencialesInvalidas,
  email_not_confirmed: MENSAJES.correoSinConfirmar,
  user_already_exists: MENSAJES.yaRegistrado,
  email_exists: MENSAJES.yaRegistrado,
  weak_password: MENSAJES.passwordDebil,
  over_request_rate_limit: MENSAJES.demasiadosIntentos,
  over_email_send_rate_limit: MENSAJES.demasiadosIntentos,
  too_many_requests: MENSAJES.demasiadosIntentos,
  // Supabase valida el destino al mandar un código: un dominio que no existe
  // se rechaza acá, antes de crear nada.
  email_address_invalid: MENSAJES.correoNoRecibeMensajes,
  validation_failed: MENSAJES.correoNoRecibeMensajes,
  otp_expired: MENSAJES.codigoInvalido,
  captcha_failed: MENSAJES.captcha,
  same_password: MENSAJES.mismaPassword,
  current_password_required: MENSAJES.contrasenaActual,
  current_password_invalid: MENSAJES.contrasenaActual,
};

const PARECE_DE_RED = /network|fetch|load failed|timeout|econn|offline|revisa tu internet/i;

export function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

export function isValidEmail(email) {
  return CORREO_VALIDO.test(normalizeEmail(email));
}

/**
 * Valida lo que se escribió antes de gastar una llamada al proveedor.
 * En `signup` exigimos una contraseña mínima; en `login` no, porque el largo
 * de una contraseña vieja no es asunto nuestro: quien decide es el servidor.
 */
export function validateCredentials({ email, password, mode = 'login' } = {}) {
  const correo = normalizeEmail(email);
  if (!correo) return { valid: false, message: MENSAJES.correoRequerido, field: 'email' };
  if (!isValidEmail(correo)) return { valid: false, message: MENSAJES.correoInvalido, field: 'email' };

  const clave = typeof password === 'string' ? password : '';
  if (!clave) return { valid: false, message: MENSAJES.passwordRequerida, field: 'password' };
  if (mode === 'signup' && clave.length < MIN_PASSWORD) {
    return { valid: false, message: MENSAJES.passwordDebil, field: 'password' };
  }
  return { valid: true, email: correo, password: clave };
}

/**
 * Traduce un error de Supabase Auth. Devuelve siempre un texto propio: el
 * mensaje del proveedor puede traer detalles que no queremos mostrar, y
 * "usuario no existe" se responde igual que "contraseña incorrecta" para no
 * permitir averiguar qué correos están registrados.
 */
export function describeAuthError(error) {
  if (!error) return null;

  // `weak_password` se trata aparte porque el servidor DICE por qué, y decirlo
  // mal es peor que no decir nada: cuando se activaron los tipos de carácter
  // en el panel, el mensaje fijo hablaba del largo mientras lo que faltaba era
  // un símbolo. Los motivos vienen en `reasons` ('length', 'characters').
  if (error.code === 'weak_password' || error.error_code === 'weak_password') {
    const motivos = error.reasons || error.weak_password?.reasons || [];
    const porLargo = motivos.includes('length');
    const porVariedad = motivos.includes('characters');
    if (porLargo && !porVariedad) return MENSAJES.passwordCorta;
    if (porVariedad && !porLargo) return MENSAJES.passwordSinVariedad;
    return MENSAJES.passwordDebil;
  }

  const porCodigo = POR_CODIGO[error.code];
  if (porCodigo) return porCodigo;

  const texto = typeof error.message === 'string' ? error.message : '';
  if (/invalid login credentials/i.test(texto)) return MENSAJES.credencialesInvalidas;
  if (/email not confirmed/i.test(texto)) return MENSAJES.correoSinConfirmar;
  if (/already registered/i.test(texto)) return MENSAJES.yaRegistrado;
  if (error.name === 'AuthRetryableFetchError' || PARECE_DE_RED.test(texto)) {
    return MENSAJES.sinConexion;
  }
  return MENSAJES.inesperado;
}

/**
 * Al confirmar la contraseña ACTUAL desde Ajustes. Sólo dice «incorrecta»
 * cuando el servidor dijo eso: antes un corte de red o demasiados intentos
 * también salían como contraseña mala.
 * Devuelve `{ titulo, message }`.
 */
export function describirContrasenaActual(error) {
  if (!error) return null;
  const message = describeAuthError(error);
  if (message === MENSAJES.credencialesInvalidas) {
    return { titulo: 'Contraseña incorrecta', message: 'La contraseña actual no es la que escribiste.' };
  }
  return { titulo: 'No pudimos comprobar tu contraseña', message };
}

/** Lo mismo para el código que se manda al correo actual. */
export function describirCodigoDeCorreo(error) {
  if (!error) return null;
  const message = describeAuthError(error);
  return {
    titulo: message === MENSAJES.codigoInvalido ? 'Código incorrecto' : 'No pudimos comprobar el código',
    message,
  };
}

/** Un usuario cuenta como verificado solo si el proveedor marcó la fecha. */
export function isEmailConfirmed(user) {
  return Boolean(user && (user.email_confirmed_at || user.confirmed_at));
}

/**
 * Sesión de verdad: objeto con token de acceso y usuario. Un objeto a medias
 * (o `true`, o un string) no es sesión. Sin esto, cualquier valor "truthy"
 * abría las rutas privadas.
 */
export function hasActiveSession(session) {
  if (!session || typeof session !== 'object') return false;
  const { access_token: token, user } = session;
  return typeof token === 'string' && token.length > 0 && Boolean(user && user.id);
}

/** Sesión que además puede usarse para entrar: existe y tiene correo verificado. */
export function isSessionUsable(session) {
  return hasActiveSession(session) && isEmailConfirmed(session.user);
}

/**
 * Único lugar que decide a dónde va alguien. El default es `login`: cualquier
 * estado que no sea una sesión usable termina fuera de la app.
 */
export function decideAuthDestination({ session, onboardingDone } = {}) {
  if (!hasActiveSession(session)) return 'login';
  if (!isEmailConfirmed(session.user)) return 'verify-email';
  return onboardingDone === true ? 'main' : 'onboarding';
}

/**
 * Inicia sesión contra el proveedor. No registra en ningún caso.
 *
 * @param authClient objeto con `signInWithPassword` (en la app, `supabase.auth`)
 * @returns {{ user, session, error, needsVerification, email }}
 */
export async function performLogin({ email, password } = {}, authClient) {
  const check = validateCredentials({ email, password, mode: 'login' });
  if (!check.valid) {
    return { user: null, session: null, error: { message: check.message, field: check.field }, needsVerification: false };
  }

  const { data, error } = await authClient.signInWithPassword({
    email: check.email,
    password: check.password,
  });

  if (error) {
    const esSinConfirmar =
      error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message || '');
    return {
      user: null,
      session: null,
      error: { message: describeAuthError(error) },
      needsVerification: esSinConfirmar,
      email: check.email,
    };
  }

  const session = data?.session ?? null;
  if (!hasActiveSession(session)) {
    // Sin sesión no se entra, por más que el proveedor no haya dado error.
    return {
      user: null,
      session: null,
      error: { message: MENSAJES.inesperado },
      needsVerification: false,
      email: check.email,
    };
  }

  if (!isEmailConfirmed(session.user)) {
    return {
      user: session.user,
      session,
      error: null,
      needsVerification: true,
      email: check.email,
    };
  }

  return { user: data?.user ?? session.user, session, error: null, needsVerification: false, email: check.email };
}

/**
 * Empieza un registro pidiendo un código al correo. Acto explícito: solo se
 * llama desde el modo «registrarse».
 *
 * Usa `signInWithOtp` en vez de `signUp` a propósito, y esto es el corazón de
 * «solo se entra con correos que existen»:
 *
 *  - `signUp` crea una cuenta CON contraseña. Si el proyecto tiene la
 *    confirmación de correo desactivada, Supabase la autoconfirma y emite
 *    sesión al instante: un correo inventado entraba, y peor, quedaba
 *    confirmado para siempre, así que después servía para iniciar sesión con
 *    su contraseña. Ninguna validación en el cliente puede tapar eso.
 *  - `signInWithOtp` crea la cuenta SIN contraseña usable y sin confirmar, y
 *    manda un código de 6 dígitos. Sin acceso al buzón no hay código, no hay
 *    sesión y no hay contraseña: la cuenta no sirve para nada. Además
 *    Supabase valida el destino y rechaza dominios que no existen.
 *
 * La contraseña que la persona escribió se fija recién después de verificar
 * el código (ver `pendingSignUp.js` y `completeSignUpPassword` en auth.js).
 *
 * Responde igual exista o no la cuenta, así que no se puede averiguar qué
 * correos están registrados. Para quien ya tiene cuenta, verificar el código
 * equivale a recuperar el acceso y fijar una contraseña nueva: exige el
 * buzón, así que no es una vía para entrar a la cuenta de otro.
 */
export async function performSignUp({ email, password, username, nombre } = {}, authClient) {
  const check = validateCredentials({ email, password, mode: 'signup' });
  if (!check.valid) {
    return { user: null, session: null, error: { message: check.message, field: check.field }, needsVerification: false };
  }

  const { error } = await authClient.signInWithOtp({
    email: check.email,
    options: {
      shouldCreateUser: true,
      // `nombre` es privado: los metadatos de la cuenta sólo los lee su
      // dueño (ver utils/saludo.js). Sin nombre no se manda la clave.
      data: {
        username: username || check.email.split('@')[0],
        ...(limpiarNombre(nombre) ? { nombre: limpiarNombre(nombre) } : {}),
      },
    },
  });

  if (error) {
    return {
      user: null,
      session: null,
      error: { message: describeAuthError(error) },
      needsVerification: false,
      email: check.email,
    };
  }

  // Nunca hay sesión acá: la sesión la emite `verifyOtp` con el código.
  return {
    user: null,
    session: null,
    error: null,
    needsVerification: true,
    email: check.email,
  };
}

/* --------------------------------------------------- Continuar con Google */

export const MENSAJES_GOOGLE = {
  noActivado: 'El ingreso con Google todavía no está activado.',
  soloWeb: 'Por ahora el ingreso con Google funciona sólo en futfinder.cl.',
};

/** Lo que dice Auth cuando el proveedor no está encendido en el panel. */
const GOOGLE_APAGADO = /provider is not enabled|unsupported provider/i;

/** Traduce un error del inicio con Google (incluye el JSON crudo de /authorize). */
export function describeGoogleError(error) {
  if (!error) return null;
  const texto = [error.message, error.msg, error.error_description].filter((t) => typeof t === 'string').join(' ');
  if (GOOGLE_APAGADO.test(texto)) return MENSAJES_GOOGLE.noActivado;
  return describeAuthError({ ...error, message: texto });
}

/**
 * «Continuar con Google» (sólo web: en nativo no hay deep link de vuelta
 * configurado todavía). Pura: el cliente de auth, el sondeo y la navegación
 * se inyectan, como en el resto de este archivo.
 *
 * Por qué `skipBrowserRedirect` y un sondeo antes de salir: con el proveedor
 * apagado, `signInWithOAuth` igual redirige, y la persona terminaba en una
 * página de Supabase con `{"msg":"Unsupported provider: provider is not
 * enabled"}` en inglés y sin vuelta. El sondeo pide la misma URL sin seguir
 * la redirección: si Auth contesta un error se muestra acá; si redirige (o
 * el sondeo no se puede hacer), se sale a Google como siempre.
 *
 * @param {object} auth  supabase.auth
 * @param {{ origen: string, irA: (url: string) => void,
 *           sondear?: (url: string) => Promise<object|null> }} deps
 * @returns {Promise<{ error: {message: string}|null }>}
 */
export async function iniciarConGoogle(auth, { origen, irA, sondear } = {}) {
  let resultado;
  try {
    resultado = await auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: origen, skipBrowserRedirect: true },
    });
  } catch (e) {
    return { error: { message: describeGoogleError(e) } };
  }
  const { data, error } = resultado || {};
  if (error) return { error: { message: describeGoogleError(error) } };
  const url = data?.url;
  if (!url) return { error: { message: MENSAJES.inesperado } };
  let problema = null;
  try {
    problema = sondear ? await sondear(url) : null;
  } catch {
    problema = null;
  }
  if (problema) return { error: { message: describeGoogleError(problema) } };
  irA(url);
  return { error: null };
}

import { Platform } from 'react-native';
import { supabase, isSupabaseConfigured, crearClienteEfimero, proveedorEncendido } from './supabase';
import { marcarSalidaVoluntaria, olvidarSalidaVoluntaria } from '../utils/salidaVoluntaria.js';
import { COLUMNAS_PUBLICAS } from './perfilColumnas';
import { misAjustes } from './profile';
import {
  performLogin,
  performSignUp,
  describeAuthError,
  MENSAJES,
  MENSAJES_GOOGLE,
  iniciarConGoogle,
} from './authPolicy';
import {
  pedirCodigo,
  verificarCodigo,
  fijarNuevaPassword,
  recuperacionAparte,
} from './recuperacionPolicy';
import {
  guardarPasswordPendiente,
  verPasswordPendiente,
  olvidarPasswordPendiente,
} from './pendingSignUp';
import { segundosDeEspera } from '../utils/altaPorCorreo';
import { olvidarIntencion } from '../utils/intencionDeReserva';
import { olvidarDatosDeLaCuenta } from '../utils/datosLocales';
import { cerrarSesionEnOrden } from '../utils/cierreDeSesion';
import { limpiarNombre } from '../utils/saludo';
import { unregisterPushToken, borrarTodosMisTokens } from './notifications';
import { leerUsuarioLocal } from './sesionLocal';
import { conCaptcha } from './captcha';

/**
 * Servicio de autenticación de FutFinder.
 *
 * Solo conecta el cliente real de Supabase Auth con la política pura de
 * `authPolicy.js`. Supabase verifica las credenciales contra su tabla de
 * usuarios: acá no se comparan contraseñas ni se fabrican sesiones.
 *
 * Sin configuración (faltan las variables de entorno) estas funciones fallan
 * con un mensaje claro. Antes devolvían un usuario inventado y, junto con el
 * `isAuthenticated` del contexto, eso dejaba la app entera abierta a
 * cualquiera en un build sin `.env`.
 *
 * El trigger `handle_new_user` de la base de datos (ver supabase/schema.sql)
 * crea automáticamente un row en `profiles` cada vez que alguien se registra,
 * con username derivado del email y trust_score inicial de 100.
 */

function faltaConfiguracion() {
  return {
    user: null,
    session: null,
    error: { message: MENSAJES.faltaConfiguracion },
    needsVerification: false,
  };
}

/**
 * Inicia sesión con correo y contraseña.
 *
 * NUNCA crea una cuenta. Si las credenciales no coinciden con un usuario
 * real, devuelve error. Registrarse es un acto aparte: `registerWithEmail`.
 */
export async function loginWithEmail({ email, password }) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  return performLogin({ email, password }, conCaptcha(supabase.auth));
}

/**
 * Empieza un registro: manda un código de 6 dígitos al correo y NO deja
 * ninguna cuenta usable hasta que ese código se verifique. Un correo
 * inventado no recibe nada, así que no puede entrar ni registrándose ni
 * después iniciando sesión.
 *
 * La contraseña queda en memoria (nunca en disco ni en la navegación) para
 * fijarla al verificar, en `completeSignUpPassword`.
 */
export async function registerWithEmail({ email, password, username, nombre }) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  const result = await performSignUp({ email, password, username, nombre }, conCaptcha(supabase.auth));
  if (!result.error) {
    guardarPasswordPendiente(result.email, password);
  } else {
    olvidarPasswordPendiente();
  }
  return result;
}

/**
 * «Continuar con Google». SÓLO EN WEB: en el teléfono la vuelta desde Google
 * necesita un deep link y un build que todavía no existen, y un botón que no
 * funciona es justo lo que Apple rechaza (guía 2.1); además, ofrecer Google
 * en la app obliga a ofrecer Apple (guía 4.8). Las pantallas muestran el
 * botón sólo si `GOOGLE.disponible`.
 *
 * La etiqueta vive acá para que las tres pantallas digan lo mismo.
 * `sesionCableado.test.js` exige que cada botón dependa de `GOOGLE.disponible`.
 */
export const GOOGLE = {
  disponible: Platform.OS === 'web',
  etiqueta: 'Continuar con Google',
};

/** Pide /authorize sin seguir la redirección: devuelve el error de Auth o null. */
async function sondearAutorizacion(url) {
  if (typeof fetch !== 'function') return null;
  const techo = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
  const pedido = (async () => {
    const r = await fetch(url, { redirect: 'manual', credentials: 'omit' });
    // 302 hacia Google llega como `opaqueredirect` (status 0): todo bien.
    if (r.type === 'opaqueredirect' || r.status === 0 || (r.status >= 300 && r.status < 400)) return null;
    if (r.ok) return null;
    const cuerpo = await r.json().catch(() => ({}));
    return { message: cuerpo?.msg || cuerpo?.error_description || cuerpo?.message || '', code: cuerpo?.error_code };
  })().catch(() => null);
  return Promise.race([pedido, techo]);
}

/**
 * Sale a Google y vuelve al mismo origen con la sesión en la URL
 * (`detectSessionInUrl` en services/supabase.js). Splash la lee y, si el
 * alta no está terminada, manda a «¿Dónde juegas?», que ahí pide la fecha de
 * nacimiento y los términos que un usuario de Google nunca dio.
 */
export async function signInWithGoogle() {
  if (!isSupabaseConfigured) return { error: { message: MENSAJES.faltaConfiguracion } };
  if (!GOOGLE.disponible) return { error: { message: MENSAJES_GOOGLE.soloWeb } };
  const origen = globalThis.location?.origin;
  return iniciarConGoogle(supabase.auth, {
    origen,
    sondear: sondearAutorizacion,
    irA: (url) => globalThis.location.assign(url),
  });
}

/**
 * ¿Está encendido Google en el panel de Supabase? Se pregunta UNA vez por
 * sesión de la página, leyendo la configuración pública de Auth (pedir
 * `/authorize` dejaba un error 400 en el registro por cada visita), y las
 * pantallas muestran el botón sólo si contesta que sí: un botón que dice «no
 * está activado» es un botón de relleno. Sin poder preguntar (red caída), se
 * asume que no.
 */
let googleActivoPromesa = null;
export function googleActivo() {
  if (!GOOGLE.disponible || !isSupabaseConfigured) return Promise.resolve(false);
  if (!googleActivoPromesa) googleActivoPromesa = proveedorEncendido('google');
  return googleActivoPromesa;
}

/**
 * La edad registrada de mi perfil (`profiles.edad`), para saber si falta
 * pedirla: quien entró con Google nunca pasó por «Crear cuenta».
 * `{ edad: number|null, error }`; con error no se sabe (no es «falta»).
 */
export async function miEdadRegistrada() {
  if (!isSupabaseConfigured) return { edad: null, error: { message: MENSAJES.faltaConfiguracion } };
  const user = await getCurrentUser();
  if (!user) return { edad: null, error: { message: 'Sin sesión' } };
  const { data, error } = await supabase.from('profiles').select('edad').eq('id', user.id).maybeSingle();
  if (error) return { edad: null, error };
  return { edad: data?.edad ?? null, error: null };
}

/**
 * Mi nombre de pila, PRIVADO: va a los metadatos de la cuenta, que sólo lee su
 * dueño, y no a `profiles` (ver utils/saludo.js). Vacío lo borra.
 */
export async function guardarMiNombre(nombre) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  const { data, error } = await supabase.auth.updateUser({ data: { nombre: limpiarNombre(nombre) } });
  if (error) {
    console.error('[FutFinder] guardarMiNombre:', error);
    return { data: null, error };
  }
  return { data: data?.user ?? null, error: null };
}

/**
 * Fija la contraseña del registro, ya con la sesión que emitió `verifyOtp`.
 *
 * La contraseña sale de memoria recién cuando el servidor la aceptó: si
 * `updateUser` falla por la red se puede volver a llamar. La excepción es un
 * rechazo por débil: reintentar con la misma no sirve, así que se olvida y la
 * pantalla le pide a la persona una nueva.
 *
 * @returns {{ error: {message: string}|null, applied: boolean }}
 */
export async function completeSignUpPassword({ email }) {
  const password = verPasswordPendiente(email);
  if (!password) return { error: null, applied: false };
  if (!isSupabaseConfigured) return { error: { message: MENSAJES.faltaConfiguracion }, applied: false };

  const { error } = await supabase.auth.updateUser({ password });
  if (!error) {
    olvidarPasswordPendiente();
    return { error: null, applied: true };
  }
  // La cuenta ya tenía esa misma contraseña (o la guardó un intento cuya
  // respuesta se perdió): es lo que se quería, no un fallo.
  if (error.code === 'same_password' || error.error_code === 'same_password') {
    olvidarPasswordPendiente();
    return { error: null, applied: true };
  }
  const debil = error.code === 'weak_password' || error.error_code === 'weak_password';
  if (debil) olvidarPasswordPendiente();
  return { error: { message: describeAuthError(error) }, applied: false, rechazada: debil };
}

/** ¿Hay un registro a medias, con su contraseña esperando, para ese correo? */
export function hayRegistroPendiente(email) {
  return verPasswordPendiente(email) != null;
}

/** Descarta un registro a medias (por ejemplo, al salir de la verificación). */
export function abandonSignUp() {
  olvidarPasswordPendiente();
}

/**
 * Verifica el código OTP enviado por email (6 dígitos).
 * Requiere que en Supabase Dashboard → Auth → Email Templates
 * el template "Confirm signup" use {{ .Token }} en vez de link.
 */
export async function verifyEmailOtp({ email, token }) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  const { data, error } = await supabase.auth.verifyOtp({
    email: String(email || '').trim().toLowerCase(),
    token,
    type: 'email',
  });
  return {
    user: data?.user ?? null,
    session: data?.session ?? null,
    error: error ? { message: describeAuthError(error) } : null,
  };
}

/**
 * Reenvía el código. Va por `signInWithOtp` (no por `resend({type:'signup'})`)
 * porque el registro ahora se inicia con OTP: `resend` de tipo signup no
 * aplica a una cuenta creada así y respondía con error.
 *
 * `shouldCreateUser: false` para que reenviar no cree cuentas por su cuenta.
 *
 * `esperar` trae los segundos que faltan cuando Auth rechaza el envío por ir
 * muy seguido (0 si el error es otro): la pantalla ajusta su reloj con eso.
 */
export async function resendOtp({ email }) {
  if (!isSupabaseConfigured) return { error: { message: MENSAJES.faltaConfiguracion }, esperar: 0 };
  const { error } = await conCaptcha(supabase.auth).signInWithOtp({
    email: String(email || '').trim().toLowerCase(),
    options: { shouldCreateUser: false },
  });
  return {
    error: error ? { message: describeAuthError(error) } : null,
    esperar: segundosDeEspera(error),
  };
}

/**
 * «Olvidé mi contraseña» en tres pasos, con código de 6 dígitos (la lógica y
 * el porqué están en `recuperacionPolicy.js`; la pantalla es
 * `RecuperarContrasenaScreen`). Sirve igual desde Iniciar sesión, sin sesión,
 * que desde Ajustes, con sesión pero sin recordar la actual.
 */
export async function pedirCodigoDeRecuperacion(email) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  return pedirCodigo(email, conCaptcha(supabase.auth));
}

export async function verificarCodigoDeRecuperacion({ email, codigo }) {
  if (!isSupabaseConfigured) return { ...faltaConfiguracion(), session: null, necesitaMfa: false };
  return verificarCodigo({ email, codigo }, supabase.auth);
}

/** Los pasos del código cuando se recupera desde Ajustes (ver `recuperacionAparte`). */
export function crearRecuperacionDesdeAjustes() {
  if (!isSupabaseConfigured) return null;
  return recuperacionAparte({ crearCliente: crearClienteEfimero, principal: supabase.auth });
}

export async function fijarPasswordRecuperada({ password, confirmacion }) {
  if (!isSupabaseConfigured) return faltaConfiguracion();
  return fijarNuevaPassword({ password, confirmacion }, supabase.auth);
}

/**
 * Cierra la sesión SÓLO en este equipo. Vale también para soltar una sesión a
 * medias (código de dos pasos, recuperación): abandonar un paso acá no puede
 * sacar a la persona de su teléfono. `enTodos` cierra además las otras.
 */
export async function signOut({ enTodos = false } = {}) {
  // Salida pedida por la persona: la guarda de la pantalla privada no anota
  // destino pendiente ni manda a Login (ver utils/salidaVoluntaria.js).
  marcarSalidaVoluntaria();
  // «Vengo a reservar la cancha de este partido» vive en una variable de
  // módulo, no de sesión (ver utils/intencionDeReserva.js): sin soltarla
  // acá, quedaba viva hasta 30 minutos después de cerrar sesión, y en un
  // dispositivo compartido la siguiente persona que entrara a reservar
  // podía ver el aviso con el partido y el club rival de la cuenta anterior.
  olvidarIntencion();
  if (!isSupabaseConfigured) {
    await olvidarDatosDeLaCuenta();
    return { error: null };
  }
  // El token de push se da de baja ANTES de soltar la sesión: después, el
  // delete sale como anon y la base lo rechaza (ver utils/cierreDeSesion.js).
  const resultado = await cerrarSesionEnOrden({
    usuarioActual: async () => (await supabase.auth.getSession())?.data?.session?.user?.id ?? null,
    // En todos los equipos: ninguno debe seguir recibiendo sus avisos.
    darDeBajaToken: (uid) => (enTodos ? borrarTodosMisTokens(uid) : unregisterPushToken(uid)),
    cerrar: async () => {
      const { error } = await supabase.auth.signOut({ scope: enTodos ? 'global' : 'local' });
      return { error };
    },
  });
  // Lo que es de la cuenta y vive en el dispositivo (copia de partidos con
  // sus jugadores, club abierto, mensajes leídos): en un equipo compartido no
  // puede quedarle a la siguiente persona. Lo promete la política de cookies.
  await olvidarDatosDeLaCuenta();
  // Si no se pudo cerrar, la sesión sigue viva: la marca no puede quedar
  // puesta para una salida que no ocurrió.
  if (resultado?.error) olvidarSalidaVoluntaria();
  return resultado;
}

export async function getCurrentUser() {
  if (!isSupabaseConfigured) return null;
  const { data } = await leerUsuarioLocal();
  return data?.user ?? null;
}

export async function getCurrentProfile() {
  const user = await getCurrentUser();
  if (!user) return null;
  // Igual que `getMyProfile()`: desde la migración 148 un `select('*')`
  // falla, y las nueve preferencias vienen por `mis_ajustes()`. Inicio lee
  // de acá el `search_radius_km`, así que tienen que venir pegadas.
  const [{ data, error }, ajustes] = await Promise.all([
    supabase.from('profiles').select(COLUMNAS_PUBLICAS).eq('id', user.id).single(),
    misAjustes(),
  ]);
  if (error) return null;
  return { ...data, ...ajustes };
}

export function onAuthChange(callback) {
  if (!isSupabaseConfigured) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user ?? null);
  });
  return () => data.subscription.unsubscribe();
}

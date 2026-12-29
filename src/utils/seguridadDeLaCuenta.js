/**
 * Piezas puras de Ajustes > Cuenta (auditoría de flujos, 2026-12-20).
 */

/**
 * Corre una comprobación de identidad (contraseña, código del correo) en un
 * cliente de Supabase APARTE y después suelta esa sesión de prueba.
 *
 * Por qué aparte: `signInWithPassword` y `verifyOtp` REEMPLAZAN la sesión del
 * cliente donde corren. En el cliente principal, para quien tiene la
 * verificación en dos pasos, eso deja la sesión en `aal1` y la app la saca de
 * su cuenta a mitad del cambio de correo.
 *
 * Por qué se suelta con `scope: 'local'`: la comprobación crea una sesión de
 * verdad en el servidor. Sin cerrarla quedaba un token de refresco vivo que
 * nadie usa; y con el alcance global por omisión se cerrarían TODAS las
 * sesiones de la persona, incluida la de la app.
 *
 * @param {() => { auth: object }} crearCliente p. ej. `crearClienteEfimero`
 * @param {(auth: object) => Promise<any>} accion lo que se hace con `auth`
 */
export async function conClienteAparte(crearCliente, accion) {
  const cliente = crearCliente();
  try {
    return await accion(cliente.auth);
  } finally {
    try {
      await cliente.auth.signOut({ scope: 'local' });
    } catch {
      // Best-effort: si no se pudo soltar, el token vence solo.
    }
  }
}

/**
 * Cierra las sesiones abiertas en otros equipos, sin tocar la de este.
 *
 * `signOut` de Supabase NO lanza cuando el servidor no pudo: devuelve el
 * error. Un `try/catch` solo se lo traga, así que se miran las dos cosas.
 *
 * @returns {Promise<{ error: any }>}
 */
export async function cerrarOtrasSesiones(auth) {
  try {
    const respuesta = await auth.signOut({ scope: 'others' });
    return { error: respuesta?.error ?? null };
  } catch (error) {
    return { error };
  }
}

/**
 * Cambia la contraseña y deja fuera a quien siga adentro en otro equipo,
 * igual que la recuperación con código (`fijarNuevaPassword`).
 *
 * Si el cierre falla, la contraseña YA quedó cambiada: `error` va en null y
 * `otrasSinCerrar` en true, para avisarlo sin decir que no se cambió.
 */
export async function cambiarPasswordCerrandoOtras(auth, password, actual) {
  const { data, error } = await auth.updateUser(
    actual ? { password, current_password: actual } : { password }
  );
  if (error) return { data, error, otrasSinCerrar: false };
  const cierre = await cerrarOtrasSesiones(auth);
  return { data, error: null, otrasSinCerrar: Boolean(cierre.error) };
}

/** Lo que hay que escribir para confirmar que se quiere borrar la cuenta. */
export const PALABRA_PARA_BORRAR = 'ELIMINAR';

/** ¿Lo escrito confirma el borrado? Sin importar mayúsculas ni espacios de más. */
export function confirmaBorrado(texto) {
  return typeof texto === 'string' && texto.trim().toUpperCase() === PALABRA_PARA_BORRAR;
}

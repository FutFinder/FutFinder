/**
 * El error con que se vuelve de Google (`?error=…` o `#error=…`).
 *
 * La página se recarga al volver y nadie leía la dirección: cancelar o fallar
 * dejaba a la persona en la bienvenida sin explicación. Se lee al cargar el
 * módulo, antes de que la navegación reescriba la URL.
 */
export function leerErrorDeOAuth(lugar) {
  for (const parte of [lugar?.search, lugar?.hash]) {
    const p = new URLSearchParams(String(parte || '').replace(/^[?#]/, ''));
    const error = p.get('error');
    if (!error) continue;
    // Los de enlaces de correo vencidos no son de Google.
    if ((p.get('error_code') || '').startsWith('otp')) return null;
    return error === 'access_denied'
      ? 'Cancelaste el inicio de sesión con Google.'
      : 'Google no completó el inicio de sesión. Inténtalo de nuevo o entra con tu correo.';
  }
  return null;
}

let pendiente = leerErrorDeOAuth(globalThis.location);

/** Lo devuelve una sola vez. */
export function consumirErrorDeOAuth() {
  const mensaje = pendiente;
  pendiente = null;
  return mensaje;
}

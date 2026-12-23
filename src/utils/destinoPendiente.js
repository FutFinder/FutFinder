/**
 * El destino pendiente (el partido o club de un enlace compartido que se
 * abrió sin sesión) también en `sessionStorage`, en web.
 *
 * Vivía sólo en memoria: si Safari recargaba la pestaña mientras la persona
 * iba al correo por el código, terminaba el alta y caía en el Inicio en vez
 * del partido que le compartieron. Es de esa pestaña y se borra al cerrarla,
 * igual que `datosParaVerificar.js`. En nativo no hay `sessionStorage` y
 * basta la memoria.
 */
const CLAVE = 'futfinder.destinoPendiente';

function almacen() {
  try {
    const s = globalThis.sessionStorage;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch {
    return null;
  }
}

export function guardarDestinoPendiente(destino) {
  try {
    if (destino && typeof destino.name === 'string') {
      almacen()?.setItem(CLAVE, JSON.stringify({ name: destino.name, params: destino.params ?? undefined }));
    } else {
      almacen()?.removeItem(CLAVE);
    }
  } catch {
    // Parámetros que no se pueden serializar, o almacenamiento lleno: basta la memoria.
  }
}

export function leerDestinoPendiente() {
  try {
    const crudo = almacen()?.getItem(CLAVE);
    if (!crudo) return null;
    const d = JSON.parse(crudo);
    return d && typeof d.name === 'string' ? d : null;
  } catch {
    return null;
  }
}

export function olvidarDestinoPendiente() {
  try {
    almacen()?.removeItem(CLAVE);
  } catch {
    // nada que hacer
  }
}

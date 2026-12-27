/**
 * El correo y la fecha de nacimiento con que se abre «Verificación de cuenta», en memoria.
 *
 * Igual que `correoParaRecuperar.js`: no viajan como parámetros de
 * navegación porque en web React Navigation los escribe en la URL
 * (`?email=…&fecha=…`) y quedan en el historial del navegador. Se guardan acá
 * justo antes de navegar y la pantalla los lee al abrirse.
 *
 * A diferencia de aquel, leer no borra: si la pantalla se vuelve a montar
 * (la flecha y de nuevo adelante, un re-render del navegador) tiene que seguir
 * sabiendo a qué correo se mandó el código. Se olvidan al terminar o abandonar
 * el alta.
 *
 * En web también se copian a `sessionStorage` (de esa pestaña, se borra al
 * cerrarla, no va al historial ni a ningún servidor): con los parámetros en
 * la URL, recargar la página seguía sabiendo el correo y el alta podía
 * terminarse; sólo en memoria, la recarga dejaba la pantalla sin correo al
 * que verificar.
 */
const CLAVE = 'futfinder.datosParaVerificar';
let datos = null;

function almacen() {
  try {
    const s = globalThis.sessionStorage;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch {
    return null;
  }
}

export function guardarDatosParaVerificar({ email, fechaNacimiento, registro, envio } = {}) {
  datos = {
    email: typeof email === 'string' ? email.trim() : '',
    fechaNacimiento: fechaNacimiento ?? null,
    registro: Boolean(registro),
  };
  try {
    almacen()?.setItem(CLAVE, JSON.stringify(datos));
  } catch {
    // Sin almacenamiento (modo privado lleno, nativo): basta la memoria.
  }
  // Cómo salió el envío del código: sólo en memoria. Al recargar la página ya
  // no dice nada cierto.
  if (envio?.error || envio?.esperar > 0) datos = { ...datos, envio };
}

export function leerDatosParaVerificar() {
  if (datos) return datos;
  try {
    const crudo = almacen()?.getItem(CLAVE);
    if (!crudo) return null;
    const leido = JSON.parse(crudo);
    if (!leido || typeof leido.email !== 'string') return null;
    datos = {
      email: leido.email,
      fechaNacimiento: typeof leido.fechaNacimiento === 'string' ? leido.fechaNacimiento : null,
      registro: Boolean(leido.registro),
    };
    return datos;
  } catch {
    return null;
  }
}

export function olvidarDatosParaVerificar() {
  datos = null;
  try {
    almacen()?.removeItem(CLAVE);
  } catch {
    // Nada que borrar.
  }
}

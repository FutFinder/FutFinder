/**
 * El captcha en el teléfono: Turnstile sólo existe como página web, así que
 * corre en un visor que monta `CaptchaHost`. Acá está la cola que los une.
 *
 * Puede haber más de un host: en iOS una hoja (`Modal`) tapa lo que está en
 * la raíz de la app, así que las de Ajustes traen el suyo y atiende el último
 * que se montó.
 */
const hosts = [];
let turno = Promise.resolve();

export function registrarHost(atender) {
  hosts.push(atender);
  return () => {
    const i = hosts.indexOf(atender);
    if (i >= 0) hosts.splice(i, 1);
  };
}

/** Un comprobante nuevo, o null si no se pudo. Nunca lanza. */
export function pedirComprobante(clave) {
  const pedido = turno.then(() => {
    const atender = hosts[hosts.length - 1];
    return atender ? atender(clave) : null;
  }).catch(() => null);
  turno = pedido;
  return pedido;
}

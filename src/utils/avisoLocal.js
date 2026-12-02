/**
 * Un aviso dentro de la app: alguien avisa y quienes se suscribieron se
 * enteran, sin pasar por la red.
 *
 * PARA QUÉ. El número de no leídos del tab Chat (`get_chat_unread_total`) se
 * volvía a pedir en CADA cambio de navegación, por si el usuario acababa de
 * leer una conversación. Es la RPC más cara por llamada del cliente (43 ms de
 * promedio, hasta 3 s, medido el 2026-12-01), y crece con el total de
 * mensajes de la app. Ahora quien cambia los no leídos —marcar un hilo como
 * leído, silenciarlo— lo avisa, y el badge recarga sólo entonces.
 *
 * Un oyente que lanza no impide que los demás se enteren.
 */
export function crearAvisoLocal() {
  const oyentes = new Set();
  return {
    /** Devuelve la función que cancela la suscripción. */
    suscribir(fn) {
      if (typeof fn !== 'function') return () => {};
      oyentes.add(fn);
      return () => {
        oyentes.delete(fn);
      };
    },
    avisar(...args) {
      for (const fn of [...oyentes]) {
        try {
          fn(...args);
        } catch (e) {
          console.warn('[FutFinder] avisoLocal: un oyente falló:', e?.message || e);
        }
      }
    },
  };
}

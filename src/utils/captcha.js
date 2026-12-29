/**
 * Captcha (Cloudflare Turnstile) de las llamadas que mandan un correo o
 * prueban una contraseña. Lo valida Supabase Auth, no la app; acá sólo se
 * consigue el comprobante y se adjunta. Piezas puras, para `npm test`.
 */

/** El marcador de `.env.example` no cuenta como clave: queda apagado. */
export function claveDeCaptcha(valor) {
  const clave = String(valor || '').trim();
  return /^[0-3]x[A-Za-z0-9_-]{16,}$/.test(clave) ? clave : null;
}

/**
 * El mismo cliente de auth, pero con un comprobante nuevo en cada llamada que
 * Supabase protege. Cada uno sirve una sola vez, así que no se guarda.
 *
 * Sin comprobante la llamada se hace IGUAL: si el captcha está apagado en
 * Supabase no hace falta, y si está encendido contesta `captcha_failed`, que
 * tiene su propio mensaje. Cortar acá dejaría fuera a quien usa un bloqueador
 * aunque el servidor no pida nada.
 */
export function authConCaptcha(auth, pedirComprobante) {
  if (!pedirComprobante) return auth;
  const proteger = (metodo) => async (credenciales) => {
    let captchaToken = null;
    try {
      captchaToken = await pedirComprobante();
    } catch {
      captchaToken = null;
    }
    if (!captchaToken) return auth[metodo](credenciales);
    return auth[metodo]({
      ...credenciales,
      options: { ...credenciales?.options, captchaToken },
    });
  };
  return {
    signInWithPassword: proteger('signInWithPassword'),
    signInWithOtp: proteger('signInWithOtp'),
  };
}

export const ORIGEN_TURNSTILE = 'https://challenges.cloudflare.com';
export const SCRIPT_TURNSTILE = `${ORIGEN_TURNSTILE}/turnstile/v0/api.js?render=explicit`;

/** Sin respuesta en este rato se sigue sin comprobante. */
export const ESPERA_MS = 15000;
/** Con el desafío a la vista (la persona tiene que tocarlo) se espera más. */
export const ESPERA_CON_DESAFIO_MS = 120000;

/** Opciones comunes a la web y al teléfono. */
export const OPCIONES_TURNSTILE = {
  // Sólo se ve si Cloudflare duda; casi nadie llega a verlo.
  appearance: 'interaction-only',
  execution: 'execute',
  retry: 'never',
  theme: 'dark',
  language: 'es',
};

/** ¿Puede el visor del teléfono abrir esta dirección? El resto va al navegador. */
export function direccionDelVisor(url, base) {
  const u = String(url || '');
  return u.startsWith('about:') || u === base || u.startsWith(`${base}/`) || u.startsWith(`${ORIGEN_TURNSTILE}/`);
}

/** La página mínima que corre dentro del visor del teléfono. */
export function paginaDelCaptcha(clave) {
  const opciones = JSON.stringify({ ...OPCIONES_TURNSTILE, sitekey: clave }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;background:transparent}#c{display:flex;justify-content:center}</style></head>
<body><div id="c"></div><script>
function avisar(tipo,token){window.ReactNativeWebView.postMessage(JSON.stringify({tipo:tipo,token:token||null}))}
function listo(){try{
var o=${opciones};
o.callback=function(t){avisar('token',t)};
o['error-callback']=function(){avisar('error');return true};
o['timeout-callback']=function(){avisar('error')};
o['unsupported-callback']=function(){avisar('error')};
o['before-interactive-callback']=function(){avisar('desafio')};
turnstile.render('#c',o);turnstile.execute('#c');
}catch(e){avisar('error')}}
</script><script src="${SCRIPT_TURNSTILE}&onload=listo" onerror="avisar('error')" async defer></script></body></html>`;
}

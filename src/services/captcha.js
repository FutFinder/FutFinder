import { authConCaptcha, claveDeCaptcha } from '../utils/captcha.js';
import { pedirComprobante } from './captchaDesafio';

/**
 * Clave PÚBLICA del widget de Turnstile. Sin ella no hay captcha y nada
 * cambia. La secreta sólo vive en el panel de Supabase.
 */
const CLAVE = claveDeCaptcha(process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY);

/** Envuelve `supabase.auth` (o el de un cliente aparte). Ver utils/captcha.js. */
export function conCaptcha(auth) {
  return authConCaptcha(auth, CLAVE ? () => pedirComprobante(CLAVE) : null);
}

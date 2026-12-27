import { useEffect, useState } from 'react';
import { GOOGLE, googleActivo } from '../services/auth';

/**
 * `true` cuando «Continuar con Google» funciona de verdad: sólo en la web y
 * con el proveedor encendido en Supabase. Mientras no se sabe, `false`.
 */
/**
 * El navegador de adentro de Instagram, Facebook, TikTok y compañía: Google
 * bloquea ahí su inicio de sesión («403 disallowed_useragent»), y es justo
 * por donde llega la gente del lanzamiento. Ahí el botón no se ofrece; queda
 * el correo.
 */
const NAVEGADOR_INTEGRADO = /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly|Snapchat/i;
export function esNavegadorIntegrado(ua = globalThis.navigator?.userAgent || '') {
  return NAVEGADOR_INTEGRADO.test(ua);
}

export default function useGoogleActivo() {
  const [activo, setActivo] = useState(false);
  useEffect(() => {
    if (!GOOGLE.disponible || esNavegadorIntegrado()) return undefined;
    let vivo = true;
    googleActivo().then((v) => { if (vivo) setActivo(!!v); });
    return () => { vivo = false; };
  }, []);
  return GOOGLE.disponible && activo;
}

/**
 * `true` cuando Google funciona en FutFinder pero no en ESTE navegador (el de
 * adentro de Instagram o TikTok): quien creó su cuenta con Google necesita
 * saber por qué no ve el botón.
 */
export function useGoogleBloqueadoAqui() {
  const [bloqueado, setBloqueado] = useState(false);
  useEffect(() => {
    if (!GOOGLE.disponible) return undefined;
    if (!esNavegadorIntegrado()) return undefined;
    let vivo = true;
    googleActivo().then((v) => { if (vivo) setBloqueado(!!v); });
    return () => { vivo = false; };
  }, []);
  return bloqueado;
}

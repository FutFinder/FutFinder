import { useEffect, useState } from 'react';
import { GOOGLE, googleActivo } from '../services/auth';

/**
 * `true` cuando «Continuar con Google» funciona de verdad: sólo en la web y
 * con el proveedor encendido en Supabase. Mientras no se sabe, `false`.
 */
export default function useGoogleActivo() {
  const [activo, setActivo] = useState(false);
  useEffect(() => {
    if (!GOOGLE.disponible) return undefined;
    let vivo = true;
    googleActivo().then((v) => { if (vivo) setActivo(!!v); });
    return () => { vivo = false; };
  }, []);
  return GOOGLE.disponible && activo;
}

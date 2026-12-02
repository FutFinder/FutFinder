import { supabase } from './supabase';
import { leerUsuarioDeSesion } from '../utils/usuarioDeSesion';

/**
 * El usuario de la sesión local, con la forma de `supabase.auth.getUser()`
 * pero sin ir al servidor de Auth. Ver `utils/usuarioDeSesion.js` para el
 * porqué. `auth.getUser()` queda sólo para lo que necesita el dato fresco del
 * servidor (cambiar correo o contraseña, MFA).
 */
export function leerUsuarioLocal() {
  return leerUsuarioDeSesion(() => supabase.auth.getSession());
}

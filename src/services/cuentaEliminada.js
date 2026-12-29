import { supabase } from './supabase';
import { cuentaEliminada } from '../utils/routing';
import { olvidarDatosDeLaCuenta } from '../utils/datosLocales';

/**
 * Cierra la sesión guardada en este equipo si su cuenta ya no existe, y dice si
 * lo hizo. Es de lo poco que tiene que preguntarle al servidor de Auth: la
 * sesión local no sabe que la cuenta se eliminó desde otro equipo.
 */
export async function cerrarSiLaCuentaNoExiste() {
  const { error } = await supabase.auth.getUser();
  if (!cuentaEliminada(error)) return false;
  await supabase.auth.signOut({ scope: 'local' });
  await olvidarDatosDeLaCuenta();
  return true;
}

import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { crearAlmacenSeguro } from '../utils/almacenSeguro';
import { fetchEnEspanol } from '../utils/fetchEnEspanol.js';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  // No tirar error en producción, sólo aviso. Las pantallas mostrarán placeholders.
  console.warn(
    '⚠️  Faltan EXPO_PUBLIC_SUPABASE_URL o EXPO_PUBLIC_SUPABASE_ANON_KEY. ' +
      'Crea un archivo .env (ver .env.example).'
  );
}

/**
 * Dónde vive la sesión en el teléfono: el almacén seguro (Keychain en iOS,
 * Keystore en Android), en trozos, con la migración desde AsyncStorage para
 * quien ya tenía la app. Ver `utils/almacenSeguro.js`.
 *
 * `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: el refresco del token sigue
 * funcionando con la app en segundo plano después del primer desbloqueo, y
 * la sesión no viaja a otro teléfono en un respaldo (allá habría que volver
 * a entrar, que es lo correcto). En Android, el plugin de expo-secure-store
 * (app.config.js) la saca del respaldo automático por lo mismo.
 */
const almacenDeSesion =
  Platform.OS === 'web'
    ? undefined
    : crearAlmacenSeguro({
        secureStore: SecureStore,
        asyncStorage: AsyncStorage,
        opciones: { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY },
      });

/**
 * Cliente único de Supabase.
 * - En web usa localStorage por defecto (no necesitamos pasar storage)
 * - En nativo usa el almacén seguro del teléfono (antes, AsyncStorage sin cifrar)
 */
export const supabase = createClient(
  SUPABASE_URL || 'http://placeholder.supabase.co',
  SUPABASE_ANON_KEY || 'placeholder-key',
  {
    auth: {
      storage: Platform.OS === 'web' ? undefined : almacenDeSesion,
      autoRefreshToken: true,
      persistSession: true,
      // PKCE en la web: la vuelta de Google trae un código que sólo sirve en el
      // navegador que lo pidió. Con el flujo implícito, cualquier enlace con
      // `#access_token=…` cambiaba la sesión de quien lo abría. En el teléfono
      // no se lee ninguna dirección.
      flowType: Platform.OS === 'web' ? 'pkce' : 'implicit',
      // La función decide sólo sobre los tokens de la dirección (flujo
      // implícito): nunca se aceptan. El código de PKCE sigue su camino.
      detectSessionInUrl: Platform.OS === 'web' ? () => false : false,
    },
    global: { fetch: fetchEnEspanol },
  }
);

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/**
 * ¿Está encendido este proveedor de ingreso en el panel de Supabase? Lo dice
 * la configuración pública de Auth. Sin poder preguntar, `false`.
 */
export async function proveedorEncendido(nombre) {
  if (!isSupabaseConfigured || typeof fetch !== 'function') return false;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    if (!r.ok) return false;
    const cuerpo = await r.json();
    return cuerpo?.external?.[nombre] === true;
  } catch {
    return false;
  }
}

/**
 * Un cliente aparte, sin sesión guardada, para comprobar una contraseña.
 *
 * `signInWithPassword` REEMPLAZA la sesión del cliente. Con la verificación
 * en dos pasos eso es un problema: volver a entrar «sólo para confirmar la
 * contraseña» devuelve una sesión `aal1` y deja a la persona fuera de su
 * propia cuenta. Un cliente efímero comprueba la contraseña sin tocar la
 * sesión de verdad.
 */
export function crearClienteEfimero() {
  return createClient(
    SUPABASE_URL || 'http://placeholder.supabase.co',
    SUPABASE_ANON_KEY || 'placeholder-key',
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'futfinder-comprobar-password',
      },
      global: { fetch: fetchEnEspanol },
    }
  );
}

import { Linking, Platform } from 'react-native';

/**
 * Abre la ventana de Flow. Devuelve `false` si no se pudo.
 *
 * EN LA WEB SE ABRE A MANO. `Linking.openURL` de react-native-web llama a
 * `window.open(…, 'noopener')`, que devuelve `null` SIEMPRE, y nunca falla:
 * un popup bloqueado (Safari en iPhone bloquea todo `window.open` que no sale
 * directo de un toque, y acá va después de esperar al servidor) pasaba por
 * abierto y la persona quedaba esperando una ventana que no existía. Sin
 * `noopener` el `null` sí significa «bloqueado», y se corta el `opener` a mano.
 */
export async function abrirPago(url) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const ventana = window.open(url, '_blank');
    if (!ventana) return false;
    try { ventana.opener = null; } catch { /* da lo mismo */ }
    return true;
  }
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

import { Platform, Share } from 'react-native';

import { entregarTexto } from './entregarTexto';

/**
 * Comparte un mensaje con la hoja del sistema, o lo copia si el navegador no
 * tiene hoja. Devuelve 'hoja', 'copiado' o 'error'; quien llama avisa sólo en
 * los dos últimos.
 */
export function compartirTexto(mensaje, copia = mensaje) {
  return entregarTexto({
    mensaje,
    copia,
    esWeb: Platform.OS === 'web',
    navegador: globalThis.navigator,
    share: (contenido) => Share.share(contenido),
  });
}

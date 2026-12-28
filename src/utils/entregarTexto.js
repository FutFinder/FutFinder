/**
 * La decisión de `compartirTexto`, sin React Native para poder probarla.
 *
 * Cerrar la hoja sin compartir NO es un error: Safari la rechaza con
 * AbortError, y el perfil y el club mostraban «No se pudo compartir» a quien
 * sólo se arrepintió. Tampoco se copia ahí: ya no queda el permiso del toque.
 */
export async function entregarTexto({ mensaje, copia, esWeb, navegador, share }) {
  if (!esWeb || typeof navegador?.share === 'function') {
    try {
      await share({ message: mensaje });
    } catch {
      // Cerró la hoja.
    }
    return 'hoja';
  }
  // Navegador de escritorio, sin hoja de compartir: se copia.
  try {
    await navegador.clipboard.writeText(copia);
    return 'copiado';
  } catch {
    return 'error';
  }
}

import { Platform, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

import { descargarArchivo } from './descargaWeb';
import { entregarArchivoNativo } from './entregarArchivo';

/** Entrega un CSV como archivo, en la web y en el teléfono. Devuelve si se pudo. */
export async function entregarCsv(texto, nombre) {
  if (Platform.OS === 'web') return descargarArchivo(texto, nombre, { tipo: 'text/csv' });
  try {
    await entregarArchivoNativo({
      json: texto, nombre, tipo: 'text/csv', plataforma: Platform.OS, fs: FileSystem,
      share: (contenido) => Share.share(contenido),
    });
    return true;
  } catch {
    return false;
  }
}

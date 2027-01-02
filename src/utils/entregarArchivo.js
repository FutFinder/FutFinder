/**
 * Entrega un archivo de verdad en el teléfono (auditoría 176). Antes el export
 * se compartía como texto, miles de líneas que no se podían guardar.
 *
 * iOS comparte el archivo; Android no puede con `Share`, así que se guarda en
 * la carpeta que la persona elige. Sin módulos nativos nuevos: `fs` es
 * `expo-file-system/legacy`, que `expo` ya trae.
 *
 * @returns {Promise<{cancelado: boolean}>} lanza si no se pudo
 */
export async function entregarArchivoNativo({ json, nombre, plataforma, fs, share, tipo = 'application/json' }) {
  if (plataforma === 'android') {
    const saf = fs.StorageAccessFramework;
    const permiso = await saf.requestDirectoryPermissionsAsync();
    if (!permiso.granted) return { cancelado: true };
    // La extensión la pone Android según el tipo.
    const destino = await saf.createFileAsync(permiso.directoryUri, nombre.replace(/\.\w+$/, ''), tipo);
    await fs.writeAsStringAsync(destino, json);
    return { cancelado: false };
  }
  const uri = `${fs.cacheDirectory}${nombre}`;
  await fs.writeAsStringAsync(uri, json);
  try {
    await share({ url: uri });
  } finally {
    // Son datos personales: no se quedan en la caché.
    await fs.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
  return { cancelado: false };
}

/**
 * La foto elegida en la web pasa a vivir en memoria.
 *
 * En la web, `expo-image-picker` entrega la foto como un `File` y una URL
 * `blob:` que apuntan al archivo elegido en el teléfono. El selector ya lee
 * una copia en base64 al elegir: con ella se arma un `Blob` en memoria y una
 * URL nueva, y el ajuste, la compresión y la subida dejan de depender de que
 * ese archivo siga pudiendo leerse.
 *
 * OJO CON LA HISTORIA (2026-12-10/12): esto se hizo creyendo que el archivo
 * de Fotos del iPhone era la causa del «Load failed» al subir el logo. No
 * lo era: la causa fue el CSP de vercel.json, cuyo `connect-src` no permitía
 * `blob:` (arreglado en be0f358; lo cuida `cspDeLaWeb.test.js`). Se deja como
 * defensa, porque no cuesta nada y evita depender del archivo del sistema.
 *
 * Puro —sin React Native— para probarlo con `node --test`.
 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** base64 → Uint8Array, sin dependencias (sirve igual en nativo y en web). */
export function base64ABytes(base64) {
  const limpio = (base64 || '').replace(/[^A-Za-z0-9+/]/g, '');
  const largo = limpio.length;
  const bytes = new Uint8Array((largo * 3) >> 2);
  let p = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < largo; i++) {
    const c = B64.indexOf(limpio[i]);
    if (c === -1) continue;
    buffer = (buffer << 6) | c;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[p++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes.subarray(0, p);
}

/**
 * La misma foto, con `file` y `uri` en memoria. Sin base64 (o sin `Blob`)
 * la devuelve tal cual: mejor el archivo del sistema que nada.
 * `crearUrl` es `URL.createObjectURL`; se recibe para poder probarlo.
 */
export function fotoEnMemoria(asset, { crearUrl } = {}) {
  if (!asset?.base64 || typeof Blob === 'undefined' || typeof crearUrl !== 'function') return asset;
  const tipo = asset.mimeType || 'image/jpeg';
  const blob = new Blob([base64ABytes(asset.base64)], { type: tipo });
  return { ...asset, file: blob, uri: crearUrl(blob) };
}

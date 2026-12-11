/**
 * La foto elegida en la web pasa a vivir en memoria.
 *
 * EL FALLO (2026-12-10): en un iPhone, «Guardar cambios» de Editar club
 * respondía «No se pudo subir el logo: Load failed», y antes se quedaba
 * cargando. Ninguna de esas subidas llegó nunca al servidor (registros de
 * Storage vacíos esos días). En la web, `expo-image-picker` entrega la foto
 * como un `File` y una URL `blob:` que apuntan al archivo de Fotos del
 * teléfono; iOS puede dejar de dejar leerlo un rato después (al pasar a otra
 * app, por ejemplo), y Safari entonces rechaza el envío con «Load failed»
 * sin mandar nada.
 *
 * El selector ya lee una copia en base64 en el momento de elegir. Con ella
 * se arma un `Blob` en memoria y una URL nueva: el ajuste, la compresión y
 * la subida ya no tocan el archivo del sistema.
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

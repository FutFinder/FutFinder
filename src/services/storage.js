import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase, isSupabaseConfigured } from './supabase';
import { recorteParaProporcion, PROPORCION_PORTADA } from '../utils/encuadre';
import { computeTargetDimensions } from '../utils/profileEdit';
import { leerUsuarioLocal } from './sesionLocal';
import { conLimite } from '../utils/pasosDeGuardado';
import { base64ABytes, fotoEnMemoria } from '../utils/fotoEnMemoria';
import { describirFalla } from '../utils/diagnosticoSubida';

/**
 * Servicio de fotos:
 *  - pickImage: abre el picker nativo / del navegador
 *  - uploadAvatar: sube mi foto de perfil al bucket `avatars` y devuelve URL pública
 *  - uploadMatchCover: sube portada del partido al bucket `match-covers`
 *
 * Paths:
 *   avatars/<userId>/avatar.<ext>
 *   match-covers/<matchId>/cover.<ext>
 *
 * Las políticas RLS de storage.objects validan que solo el dueño escriba.
 */

/**
 * Pide permiso (en nativo) y abre el picker. Devuelve:
 *   { ok, asset?, reason? }
 *  asset: { uri, base64?, mimeType?, fileSize?, width, height, fileName? }
 */
/**
 * En la web, la foto elegida pasa a vivir en memoria (ver
 * `utils/fotoEnMemoria.js`): el archivo de Fotos de un iPhone puede dejar de
 * poder leerse y Safari rechaza la subida con «Load failed» sin mandar
 * nada. Por eso en la web el selector siempre lee el base64, aunque quien
 * llama haya pedido `base64: false` (eso es para ahorrar memoria en nativo);
 * si no lo pidió, se descarta después de copiar.
 */
function aMemoriaEnWeb(asset, pidioBase64) {
  if (Platform.OS !== 'web' || !asset) return asset;
  const copia = fotoEnMemoria(asset, { crearUrl: (b) => URL.createObjectURL(b) });
  if (pidioBase64 || copia === asset) return copia;
  const { base64: _sinBase64, ...resto } = copia;
  return resto;
}

export async function pickImage({ aspect = [1, 1], quality = 0.7, base64 = true } = {}) {
  try {
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        return { ok: false, reason: 'Permiso de fotos denegado' };
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect,
      quality,
      // Por defecto true: necesario para subir bien en nativo (RN no maneja
      // blob de file://). Los llamadores que redimensionan antes de subir
      // (ver `resizeAndCompress`) pueden pedir base64:false acá y obtener el
      // base64 recién del resultado ya redimensionado, mucho más liviano.
      // En la web se lee siempre: ver `aMemoriaEnWeb`.
      base64: base64 || Platform.OS === 'web',
    });

    if (result.canceled) return { ok: false, reason: 'Cancelado' };
    const asset = result.assets?.[0];
    if (!asset) return { ok: false, reason: 'No se pudo leer la imagen' };
    return { ok: true, asset: aMemoriaEnWeb(asset, base64) };
  } catch (e) {
    return { ok: false, reason: e?.message || 'Error abriendo el picker' };
  }
}

/**
 * Igual que pickImage pero permite elegir VARIAS fotos a la vez.
 * La selección múltiple desactiva el recorte por imagen (allowsEditing).
 * Devuelve { ok, assets?, reason? } con assets = array.
 *   selectionLimit: tope de fotos (0 = sin tope en iOS).
 */
export async function pickImages({ quality = 0.7, selectionLimit = 0, base64 = true } = {}) {
  try {
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        return { ok: false, reason: 'Permiso de fotos denegado' };
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: true,
      selectionLimit, // iOS respeta el límite; en otras plataformas lo validamos aparte
      quality,
      // necesario para subir bien en nativo si no se redimensiona antes; en la
      // web se lee siempre (ver `aMemoriaEnWeb`).
      base64: base64 || Platform.OS === 'web',
    });

    if (result.canceled) return { ok: false, reason: 'Cancelado' };
    const assets = result.assets || [];
    if (assets.length === 0) return { ok: false, reason: 'No se pudo leer la imagen' };
    return { ok: true, assets: assets.map((a) => aMemoriaEnWeb(a, base64)) };
  } catch (e) {
    return { ok: false, reason: e?.message || 'Error abriendo el picker' };
  }
}

// Saca una extensión razonable del asset
function extFromAsset(asset) {
  const fromMime = (asset.mimeType || '').split('/').pop();
  if (fromMime && ['jpeg', 'jpg', 'png', 'webp', 'gif'].includes(fromMime)) {
    return fromMime === 'jpeg' ? 'jpg' : fromMime;
  }
  const fromName = (asset.fileName || asset.uri || '').split('.').pop();
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  return 'jpg';
}


// Devuelve el cuerpo correcto para subir según la plataforma.
//  - Web con File → el File directo
//  - Nativo con base64 → Uint8Array (la forma confiable en RN)
//  - Fallback → blob vía fetch
async function getUploadBody(asset) {
  if (Platform.OS === 'web' && asset.file) return asset.file;
  if (asset.base64) return base64ABytes(asset.base64);
  const response = await fetch(asset.uri);
  return await response.blob();
}

async function uploadToBucket(bucket, path, body, contentType) {
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, body, {
      upsert: true,
      contentType,
      cacheControl: '3600',
    });
  if (error) return { error };
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  // Cache-bust por si actualizamos la misma URL
  const url = data?.publicUrl ? `${data.publicUrl}?t=${Date.now()}` : null;
  return { url };
}

async function removeFromBucket(bucket, path) {
  if (!path) return { error: null };
  const { error } = await supabase.storage.from(bucket).remove([path]);
  if (error) console.warn(`[FutFinder] removeFromBucket ${bucket}/${path}:`, error);
  return { error };
}

/**
 * Extrae el path dentro de un bucket a partir de la URL pública que
 * devuelve Supabase (incluyendo el `?t=` de cache-bust). Devuelve `null`
 * si la URL no corresponde a ese bucket — no hay como inventar un path
 * a partir de algo que no calza.
 */
export function pathFromPublicUrl(url, bucket) {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const path = url.slice(idx + marker.length).split('?')[0];
  return path ? decodeURIComponent(path) : null;
}

/**
 * Redimensiona (si excede el máximo) y comprime una imagen antes de
 * subirla, para no cargar en memoria ni transferir más de lo necesario.
 * Reencoda siempre a JPEG: es lo único que necesitamos para avatar/portada
 * y evita mantener casos especiales por formato de origen.
 *
 * Pide base64 solo en nativo (ahí `getUploadBody` lo necesita porque RN no
 * maneja bien blob de file://); en web el resultado se sube directo por
 * blob, así que no hace falta cargar un base64 en memoria.
 *
 * Si `expo-image-manipulator` falla en alguna plataforma, no bloqueamos la
 * subida: se sigue con la imagen original sin redimensionar.
 */
async function resizeAndCompress(asset, { maxDimension, compress = 0.7, recorte = null } = {}) {
  try {
    // El recorte va PRIMERO y en píxeles de la foto original: si se
    // redimensionara antes, el rectángulo que calculó `recorteParaProporcion`
    // ya no correspondería a esta imagen y se recortaría cualquier cosa.
    const acciones = recorte ? [{ crop: recorte }] : [];
    const anchoTrasRecorte = recorte ? recorte.width : asset.width;
    const altoTrasRecorte = recorte ? recorte.height : asset.height;
    const target = computeTargetDimensions(anchoTrasRecorte, altoTrasRecorte, maxDimension);
    const actions = target ? [...acciones, { resize: target }] : acciones;
    const result = await ImageManipulator.manipulateAsync(asset.uri, actions, {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: Platform.OS !== 'web',
    });
    return {
      uri: result.uri,
      base64: result.base64,
      mimeType: 'image/jpeg',
      width: result.width,
      height: result.height,
    };
  } catch (e) {
    console.warn('[FutFinder] resizeAndCompress fallback a original:', e?.message);
    return asset;
  }
}

/**
 * Recorta la foto al rectángulo que eligió la persona en `AjustarFotoSheet`
 * (agrandar, achicar, mover) y la deja de `maxDimension` como mucho.
 *
 * Devuelve un asset nuevo, con su `uri`, `width` y `height`: quien llama lo
 * guarda como la foto elegida y se sube igual que antes, así que ninguna de
 * las funciones de subida cambia. Si el recorte falla, vuelve la foto
 * original (lo mismo que hace `resizeAndCompress`): mejor subir la foto
 * entera que no poder subir nada.
 */
/**
 * Deja una foto lista para subir: como mucho 1600 px por lado y en JPEG al
 * 70 %. Es lo mismo que ya hacían el avatar, la portada y la galería de
 * perfil, abierto para los servicios que viven en otro archivo (la galería
 * del club subía el original: fotos de 1,2 MB de promedio y hasta 2,6 MB,
 * medido el 2026-12-01). Si la compresión falla, vuelve la foto original:
 * mejor subirla pesada que no poder subirla.
 */
export async function comprimirParaSubir(asset) {
  if (!asset) return asset;
  return resizeAndCompress(asset);
}

/** Lado máximo del logo y del banner del club al subirlos. */
export const LADO_LOGO_CLUB = 800;
export const LADO_BANNER_CLUB = 1600;

/** Lo que se espera a la compresión antes de subir la foto tal cual. */
const LIMITE_COMPRIMIR_MS = 20000;

/**
 * Comprime con tiempo límite. La compresión en el navegador dibuja la foto
 * en un `canvas`, y en un iPhone una foto grande puede no terminar nunca
 * (2026-12-08: «Guardar cambios» de Editar club giró más de un minuto sin
 * llegar al servidor). Si no termina a tiempo, se sube la original: mejor
 * pesada que nunca.
 */
async function comprimirConLimite(asset, opciones) {
  try {
    return await conLimite(() => resizeAndCompress(asset, opciones), LIMITE_COMPRIMIR_MS);
  } catch (e) {
    console.warn('[FutFinder] comprimirConLimite: se sube la original:', e?.message);
    return asset;
  }
}

export async function recortarFoto(asset, recorte, { maxDimension = 1600 } = {}) {
  if (!asset) return asset;
  return resizeAndCompress(asset, { maxDimension, compress: 0.85, recorte });
}

/**
 * Redimensiona/comprime y sube mi foto de perfil al bucket `avatars`.
 * A propósito NO toca `profiles`: quien llama decide cuándo confirmar el
 * cambio (ver `commitProfileSave` en `utils/profileEdit.js`), para poder
 * limpiar el archivo huérfano si el guardado del perfil falla después.
 * Devuelve { url, path, error }.
 */
export async function uploadAvatarFile(asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset) return { error: { message: 'Sin imagen' } };

  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { error: { message: 'No autenticado' } };

  const processed = await resizeAndCompress(asset);
  const ext = extFromAsset(processed);
  const path = `${user.id}/avatar.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error, url } = await uploadToBucket('avatars', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadAvatarFile:', error);
    return { error };
  }

  return { url, path };
}

/**
 * Sube portada de un partido y actualiza matches.foto_url.
 * RLS valida que sea el organizador.
 */
export async function uploadMatchCover(matchId, asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !matchId) return { error: { message: 'Faltan datos' } };

  const ext = extFromAsset(asset);
  const path = `${matchId}/cover.${ext}`;
  const contentType = asset.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(asset);
  const { error, url } = await uploadToBucket('match-covers', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadMatchCover:', error);
    return { error };
  }

  await supabase
    .from('matches')
    .update({ foto_url: url })
    .eq('id', matchId);

  return { url };
}

/**
 * Sube el logo de un club al bucket `club-logos` y actualiza clubs.foto_url.
 * RLS valida que el usuario sea admin del club.
 */
export async function uploadClubLogo(clubId, asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !clubId) return { error: { message: 'Faltan datos' } };

  // TEMPORAL (2026-12-12): cada etapa queda anotada para que el error diga
  // dónde se cortó (ver `utils/diagnosticoSubida.js`).
  let etapa = 'comprimir';
  let processed = asset;
  let body = null;
  let url;
  try {
    // Una foto sin ajustar llegaba tal como salió del teléfono (varios MB):
    // más lenta de subir y a veces sobre el tope de 5 MB del bucket.
    processed = await comprimirConLimite(asset, { maxDimension: LADO_LOGO_CLUB });
    const ext = extFromAsset(processed);
    const path = `${clubId}/logo.${ext}`;
    const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

    etapa = 'leer la foto';
    body = await getUploadBody(processed);
    etapa = 'enviar';
    const subida = await uploadToBucket('club-logos', path, body, contentType);
    if (subida.error) throw subida.error;
    url = subida.url;
  } catch (e) {
    const diagnostico = describirFalla({ etapa, comprimida: processed !== asset, cuerpo: body, uri: processed?.uri, error: e });
    console.error('[FutFinder] uploadClubLogo:', diagnostico, e);
    return { error: { message: e?.message || 'Error desconocido', name: e?.name, diagnostico } };
  }

  await supabase
    .from('clubs')
    .update({ foto_url: url })
    .eq('id', clubId);

  return { url };
}

/**
 * Sube el banner (portada) de un club. Reutiliza el bucket `club-logos`
 * en <clubId>/banner.<ext> y actualiza clubs.banner_url.
 * RLS valida que el usuario sea admin del club.
 */
export async function uploadClubBanner(clubId, asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !clubId) return { error: { message: 'Faltan datos' } };

  // TEMPORAL (2026-12-12): cada etapa queda anotada para que el error diga
  // dónde se cortó (ver `utils/diagnosticoSubida.js`).
  let etapa = 'comprimir';
  let processed = asset;
  let body = null;
  let url;
  try {
    // Una foto sin ajustar llegaba tal como salió del teléfono (varios MB):
    // más lenta de subir y a veces sobre el tope de 5 MB del bucket.
    processed = await comprimirConLimite(asset, { maxDimension: LADO_BANNER_CLUB });
    const ext = extFromAsset(processed);
    const path = `${clubId}/banner.${ext}`;
    const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

    etapa = 'leer la foto';
    body = await getUploadBody(processed);
    etapa = 'enviar';
    const subida = await uploadToBucket('club-logos', path, body, contentType);
    if (subida.error) throw subida.error;
    url = subida.url;
  } catch (e) {
    const diagnostico = describirFalla({ etapa, comprimida: processed !== asset, cuerpo: body, uri: processed?.uri, error: e });
    console.error('[FutFinder] uploadClubBanner:', diagnostico, e);
    return { error: { message: e?.message || 'Error desconocido', name: e?.name, diagnostico } };
  }

  await supabase
    .from('clubs')
    .update({ banner_url: url })
    .eq('id', clubId);

  return { url };
}

/**
 * Redimensiona/comprime y sube la portada del perfil al bucket `avatars`,
 * en `<user_id>/banner.<ext>` — mismo espacio del avatar, hereda sus
 * políticas de acceso.
 *
 * Igual que `uploadAvatarFile`, NO escribe `profiles.banner_url`: eso lo
 * hace `commitProfileSave` recién cuando confirma que todo lo demás salió
 * bien (incluyendo el caso migración-30-no-aplicada, que ahora maneja
 * `updateMyProfile` en `profile.js`).
 * Devuelve { url, path, error }.
 */
export async function uploadBannerFile(asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset) return { error: { message: 'Falta la imagen' } };

  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { error: { message: 'No autenticado' } };

  const processed = await resizeAndCompress(asset);
  const ext = extFromAsset(processed);
  const path = `${user.id}/banner.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error, url } = await uploadToBucket('avatars', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadBannerFile:', error);
    return { error };
  }

  return { url, path };
}

/**
 * Sube la captura de pantalla adjunta a un reporte ("Reportar un
 * problema") al bucket `support-screenshots`, en `<userId>/<timestamp>.<ext>`
 * — un archivo por reporte, a diferencia de avatar/portada que ocupan un
 * único slot fijo. No toca ninguna tabla: quien llama decide cuándo
 * asociarla a la fila del reporte (mismo criterio que `uploadAvatarFile`).
 *
 * Devuelve { path, error } y NADA MÁS, a propósito: el bucket es privado
 * (migración 174), así que una dirección directa al archivo no abre. Lo que
 * identifica la captura es su ruta; el enlace para verla lo firma la Edge
 * Function `reportar-problema` al avisar al equipo.
 */
export async function uploadSupportScreenshot(asset, userId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !userId) return { error: { message: 'Faltan datos' } };

  const processed = await resizeAndCompress(asset);
  const ext = extFromAsset(processed);
  const path = `${userId}/${Date.now()}.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error } = await uploadToBucket('support-screenshots', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadSupportScreenshot:', error);
    return { error };
  }

  return { path };
}

/** Borra un archivo del bucket `support-screenshots` por su path. */
export const removeSupportScreenshotFile = (path) => removeFromBucket('support-screenshots', path);

/** Borra un archivo del bucket `avatars` (avatar o portada) por su path. */
export const removeAvatarBucketFile = (path) => removeFromBucket('avatars', path);

/**
 * Sube la portada del recinto al bucket `complejo-fotos` y actualiza
 * `complejos.foto_url` (migración 75).
 *
 * La ruta es `<complejoId>/portada.<ext>` y esa primera carpeta es lo que
 * mira la política de storage: escribe solo quien administra ESE complejo,
 * comprobado con `es_admin_complejo()`. La lectura es pública porque la foto
 * es lo primero que se ve en el buscador.
 *
 * Se redimensiona antes de subir, igual que las otras portadas: una foto de
 * cámara moderna pesa más que el límite de 5 MB del bucket, y subirla entera
 * también castiga a quien la mira desde el celular.
 *
 * `upsert` en el mismo path: cambiar la foto reemplaza la anterior en vez de
 * ir dejando archivos huérfanos. Como la ruta no cambia, el caché seguiría
 * mostrando la vieja; el parámetro con la hora que ya agrega `uploadToBucket`
 * es el que lo evita — antes se le sumaba OTRO con `?`, lo que dejaba una
 * query string malformada (`?t=1?v=2`).
 */
export async function uploadComplejoFoto(complejoId, asset, { posicion = 0.5 } = {}) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !complejoId) return { error: { message: 'Faltan datos' } };

  const processed = await resizeAndCompress(asset, {
    maxDimension: 1600,
    recorte: recorteParaProporcion(asset.width, asset.height, PROPORCION_PORTADA, posicion),
  });
  const ext = extFromAsset(processed);
  const path = `${complejoId}/portada.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error, url } = await uploadToBucket('complejo-fotos', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadComplejoFoto:', error);
    return { error };
  }

  const { error: errorFicha } = await supabase.rpc('admin_actualizar_complejo', {
    p_complejo_id: complejoId,
    p_nombre: null,
    p_descripcion: null,
    p_direccion: null,
    p_foto_url: url,
  });
  if (errorFicha) {
    console.error('[FutFinder] uploadComplejoFoto (ficha):', errorFicha);
    return { error: { message: errorFicha.message || 'La foto se subió pero no se pudo guardar.' } };
  }

  return { url };
}

/**
 * Sube una foto a la GALERÍA del recinto (migración 80).
 *
 * Ruta `<complejoId>/galeria/<marca>.<ext>`, y esa primera carpeta es lo
 * único que mira la política de storage de la 75: por eso la galería no
 * necesitó políticas nuevas.
 *
 * A diferencia de la portada, acá el nombre del archivo es único: son varias
 * fotos y `upsert` en un path fijo las pisaría entre sí. Como el nombre
 * cambia en cada subida, tampoco hace falta el `?v=` de cache-bust.
 *
 * Devuelve también el `path` para poder borrar el archivo cuando la foto se
 * quite de la galería; si no, cada foto quitada dejaría un archivo huérfano.
 */
export async function uploadFotoGaleria(complejoId, asset, { posicion = 0.5 } = {}) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !complejoId) return { error: { message: 'Faltan datos' } };

  const processed = await resizeAndCompress(asset, {
    maxDimension: 1600,
    recorte: recorteParaProporcion(asset.width, asset.height, PROPORCION_PORTADA, posicion),
  });
  const ext = extFromAsset(processed);
  const marca = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `${complejoId}/galeria/${marca}.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error, url } = await uploadToBucket('complejo-fotos', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadFotoGaleria:', error);
    return { error };
  }
  return { url, path };
}

/**
 * Sube la foto de UNA cancha (migración 80).
 *
 * Ruta `<complejoId>/canchas/<canchaId>.<ext>`: cuelga del complejo para que
 * la política de storage la cubra, y lleva el id de la cancha para que
 * cambiarla reemplace la anterior en vez de ir dejando archivos sueltos. El
 * `?t=` que ya agrega `uploadToBucket` es el que evita que el caché siga
 * mostrando la foto anterior.
 */
export async function uploadFotoCancha(complejoId, canchaId, asset, { posicion = 0.5 } = {}) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!asset || !complejoId || !canchaId) return { error: { message: 'Faltan datos' } };

  const processed = await resizeAndCompress(asset, {
    maxDimension: 1600,
    recorte: recorteParaProporcion(asset.width, asset.height, PROPORCION_PORTADA, posicion),
  });
  const ext = extFromAsset(processed);
  const path = `${complejoId}/canchas/${canchaId}.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error, url } = await uploadToBucket('complejo-fotos', path, body, contentType);
  if (error) {
    console.error('[FutFinder] uploadFotoCancha:', error);
    return { error };
  }
  return { url, path };
}

/** Borra un archivo del bucket `complejo-fotos` por su path. */
export const removeComplejoFotoFile = (path) => removeFromBucket('complejo-fotos', path);

/**
 * Sube una foto de una SOLICITUD de recinto al bucket `solicitud-fotos`
 * (migración 110), en `<userId>/<marca>.<ext>`.
 *
 * DEVUELVE LA RUTA Y NO UNA URL, y es la diferencia de fondo con
 * `uploadFotoGaleria`. Ese bucket es público porque su foto es lo primero que
 * se ve en el buscador; este es PRIVADO, porque son fotos de un recinto que
 * todavía no acepta nada y que quizá nunca entre: son para que el equipo
 * decida, no para publicarlas. Con la ruta guardada, el enlace para mirarlas
 * se firma cuando hace falta y vence solo.
 *
 * LA PRIMERA CARPETA ES EL uid, que es justo lo que miran las tres políticas
 * del bucket y lo que vuelve a comprobar `crear_solicitud_recinto`: no hay
 * forma de que una solicitud termine llevando la foto de otra persona.
 *
 * NO SE REDIMENSIONA A UNA PROPORCIÓN FIJA, al revés que la portada: al equipo
 * le sirve ver el recinto entero, no un recorte apaisado. Solo se achica lo
 * que no cabe en el límite de 5 MB del bucket.
 */
export async function uploadFotoSolicitud(asset) {
  if (!isSupabaseConfigured) return { error: { message: 'Sin conexión a la base' } };
  if (!asset) return { error: { message: 'Falta la imagen' } };

  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { error: { message: 'Inicia sesión para adjuntar fotos.' } };

  const processed = await resizeAndCompress(asset, { maxDimension: 1600 });
  const ext = extFromAsset(processed);
  const marca = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `${user.id}/${marca}.${ext}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error } = await supabase.storage
    .from('solicitud-fotos')
    .upload(path, body, { contentType, cacheControl: '3600' });
  if (error) {
    console.error('[FutFinder] uploadFotoSolicitud:', error);
    return { error: { message: 'No pudimos subir la foto. Inténtalo de nuevo.' } };
  }

  // La copia local es la que se muestra mientras se llena el formulario: el
  // bucket es privado, así que no hay URL pública que mirar.
  return { path, uri: processed.uri || asset.uri };
}

/** Borra una foto de una solicitud por su ruta. */
export const removeFotoSolicitudFile = (path) => removeFromBucket('solicitud-fotos', path);

/**
 * Enlaces para MIRAR las fotos ya guardadas de una solicitud (migración 120).
 *
 * Hace falta al corregir una solicitud: la fila guarda rutas y el bucket es
 * privado, así que sin firmar no hay nada que mostrar. Los enlaces duran una
 * hora, que es más que de sobra para rellenar un formulario.
 *
 * NO FALLA NUNCA: si no se pudo firmar, devuelve la foto con `uri: null` y la
 * pantalla dibuja un hueco. Una foto que no se ve es un detalle; una pantalla
 * de corrección que no abre por eso perdería la corrección entera.
 */
export async function urlsDeFotosSolicitud(paths) {
  const rutas = (paths || []).filter((p) => typeof p === 'string' && p.length > 0);
  if (!rutas.length || !isSupabaseConfigured) return rutas.map((path) => ({ path, uri: null }));

  const { data, error } = await supabase.storage
    .from('solicitud-fotos')
    .createSignedUrls(rutas, 60 * 60);
  if (error) {
    console.error('[FutFinder] urlsDeFotosSolicitud:', error);
    return rutas.map((path) => ({ path, uri: null }));
  }
  // El orden que devuelve el proveedor es el mismo que se pidió, pero se
  // reconstruye por ruta igual: si algún día no lo fuera, las fotos se verían
  // barajadas y nadie se daría cuenta.
  const porRuta = new Map((data || []).map((f) => [f.path, f.signedUrl]));
  return rutas.map((path) => ({ path, uri: porRuta.get(path) || null }));
}

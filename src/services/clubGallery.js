import { Platform } from 'react-native';
import { supabase, isSupabaseConfigured } from './supabase';
import { errorDeSubida } from '../utils/errorDeSubida';
import { leerUsuarioLocal } from './sesionLocal';
import { comprimirParaSubir } from './storage';

/**
 * Galería de fotos de un club (tabla club_photos + bucket club-gallery).
 * Espejo de gallery.js (galería de perfil), pero la escritura/borrado los
 * limita la RLS a los admins del club.
 */

const MAX_PHOTOS = 12;
export { MAX_PHOTOS };

export async function getClubPhotos(clubId) {
  if (!isSupabaseConfigured || !clubId) return { data: [], error: null };
  const { data, error } = await supabase
    .from('club_photos')
    .select('id, photo_url, created_at, uploaded_by')
    .eq('club_id', clubId)
    .order('created_at', { ascending: false });
  if (error) console.error('[FutFinder] getClubPhotos:', error);
  return { data: data || [], error };
}

// Helpers de upload (misma lógica que gallery.js / storage.js)
export function extFromAsset(asset) {
  const fromMime = (asset.mimeType || '').split('/').pop();
  if (fromMime && ['jpeg', 'jpg', 'png', 'webp', 'gif'].includes(fromMime)) {
    return fromMime === 'jpeg' ? 'jpg' : fromMime;
  }
  const fromName = (asset.fileName || asset.uri || '').split('.').pop();
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  return 'jpg';
}

function base64ToBytes(base64) {
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = (base64 || '').replace(/[^A-Za-z0-9+/]/g, '');
  const len = clean.length;
  const bytes = new Uint8Array((len * 3) >> 2);
  let p = 0, buffer = 0, bits = 0;
  for (let i = 0; i < len; i++) {
    const c = B64.indexOf(clean[i]);
    if (c === -1) continue;
    buffer = (buffer << 6) | c;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[p++] = (buffer >> bits) & 0xff; }
  }
  return bytes.subarray(0, p);
}

export async function getUploadBody(asset) {
  if (Platform.OS === 'web' && asset.file) return asset.file;
  if (asset.base64) return base64ToBytes(asset.base64);
  const response = await fetch(asset.uri);
  return await response.blob();
}

export async function uploadClubPhoto(asset, clubId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  if (!asset || !clubId) return { data: null, error: { message: 'Faltan datos' } };

  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { data: null, error: { message: 'No autenticado' } };

  // Redimensionada y en JPEG antes de subir: la galería del club se mira
  // entera y cada foto sale del ancho de banda del plan.
  const processed = await comprimirParaSubir(asset);
  const ext = extFromAsset(processed);
  const filename = `${Date.now()}.${ext}`;
  const path = `${clubId}/${filename}`;
  const contentType = processed.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const body = await getUploadBody(processed);
  const { error: uploadError } = await supabase.storage
    .from('club-gallery')
    .upload(path, body, { contentType, cacheControl: '3600' });

  if (uploadError) {
    console.error('[FutFinder] uploadClubPhoto storage:', uploadError);
    return { data: null, error: errorDeSubida(uploadError) };
  }

  const { data: urlData } = supabase.storage
    .from('club-gallery')
    .getPublicUrl(path);
  const url = `${urlData.publicUrl}?t=${Date.now()}`;

  const { data, error } = await supabase
    .from('club_photos')
    .insert({ club_id: clubId, photo_url: url, uploaded_by: user.id })
    .select()
    .single();

  if (error) {
    console.error('[FutFinder] uploadClubPhoto db:', error);
    // El archivo ya quedó en el storage antes de este fallo (RLS, red): sin
    // esto se quedaba huérfano ahí para siempre, sin fila que lo referencie
    // y sin que nadie lo vea ni lo borre. Best-effort: si el borrado
    // también falla, no tapa el error real de la subida.
    await supabase.storage.from('club-gallery').remove([path]).catch(() => {});
    return { data: null, error };
  }
  return { data, error: null };
}

export async function deleteClubPhoto(id, photoUrl, clubId) {
  if (!isSupabaseConfigured) return { error: null };

  // Primero la fila: si algo falla a medias queda un archivo que nadie ve,
  // no un cuadro roto en la galería.
  const { data, error } = await supabase
    .from('club_photos')
    .delete()
    .eq('id', id)
    .eq('club_id', clubId)
    .select('id');

  if (error) {
    console.error('[FutFinder] deleteClubPhoto db:', error);
    return { error };
  }
  if (!data?.length) return { error: { message: 'No se pudo eliminar la foto. Vuelve a cargar la galería.' } };

  // Extraer path del storage desde la URL pública
  const match = (photoUrl || '').match(/club-gallery\/(.+?)(?:\?|$)/);
  if (match?.[1]) {
    const { error: storageErr } = await supabase.storage
      .from('club-gallery')
      .remove([match[1]]);
    if (storageErr) console.warn('[FutFinder] deleteClubPhoto storage:', storageErr);
  }
  return { error: null };
}

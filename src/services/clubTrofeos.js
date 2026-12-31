import { supabase, isSupabaseConfigured } from './supabase';
import { errorDeSubida } from '../utils/errorDeSubida';
import { extFromAsset, getUploadBody } from './clubGallery';
import { comprimirParaSubir } from './storage';
import { filaDeTrofeo, normalizarTrofeo, rutaDeTrofeo } from '../utils/trofeos';

/**
 * Galería de Trofeos (Premium, migración 212): tabla `club_trofeos` y fotos
 * en `club-gallery/<club>/trofeos/`. La RLS hace todo el trabajo: sólo un
 * admin de un club Premium agrega o quita, y sin Premium la lista vuelve
 * vacía (los trofeos no se borran).
 */

export async function getClubTrofeos(clubId) {
  if (!isSupabaseConfigured || !clubId) return { data: [], error: null };
  const { data, error } = await supabase
    .from('club_trofeos')
    .select('id, foto_url, titulo, descripcion, fecha, created_at, created_by')
    .eq('club_id', clubId)
    .order('fecha', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[FutFinder] getClubTrofeos:', error);
    return { data: [], error };
  }
  return { data: (data || []).map(normalizarTrofeo), error: null };
}

export async function agregarTrofeo(clubId, asset, formulario) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  if (!clubId || !asset) return { data: null, error: { message: 'Falta la foto del trofeo' } };

  // Como la galería del club: redimensionada y en JPEG antes de subir.
  const foto = await comprimirParaSubir(asset);
  const ext = extFromAsset(foto);
  const path = rutaDeTrofeo(clubId, ext);
  const contentType = foto.mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;
  const body = await getUploadBody(foto);

  const { error: subidaError } = await supabase.storage
    .from('club-gallery')
    .upload(path, body, { contentType, cacheControl: '3600' });
  if (subidaError) {
    console.error('[FutFinder] agregarTrofeo storage:', subidaError);
    return { data: null, error: errorDeSubida(subidaError) };
  }

  const { data: urlData } = supabase.storage.from('club-gallery').getPublicUrl(path);
  const { data, error } = await supabase
    .from('club_trofeos')
    .insert({ club_id: clubId, foto_url: urlData.publicUrl, ...filaDeTrofeo(formulario) })
    .select('id, foto_url, titulo, descripcion, fecha, created_at')
    .single();

  if (error) {
    console.error('[FutFinder] agregarTrofeo db:', error);
    // Sin fila que la nombre, la foto quedaría huérfana en el bucket.
    await supabase.storage.from('club-gallery').remove([path]).catch(() => {});
    return { data: null, error };
  }
  return { data: normalizarTrofeo(data), error: null };
}

export async function quitarTrofeo(trofeo) {
  if (!isSupabaseConfigured) return { error: null };
  const { error } = await supabase.from('club_trofeos').delete().eq('id', trofeo.id);
  if (error) {
    console.error('[FutFinder] quitarTrofeo db:', error);
    return { error };
  }
  // La foto se borra después de la fila: si esto falla, queda un archivo
  // sin fila, que es menos malo que una fila apuntando a nada.
  const match = (trofeo.fotoUrl || '').match(/club-gallery\/(.+?)(?:\?|$)/);
  if (match?.[1]) {
    const { error: storageErr } = await supabase.storage.from('club-gallery').remove([match[1]]);
    if (storageErr) console.warn('[FutFinder] quitarTrofeo storage:', storageErr);
  }
  return { error: null };
}

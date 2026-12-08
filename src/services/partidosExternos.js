import { supabase, isSupabaseConfigured } from './supabase';
import { normalizarFormularioExterno, partidoExternoParaGuardar } from '../utils/partidosExternos';

/**
 * Partidos fuera de la app (Premium, migración 218). Todo pasa por RPC: las
 * tablas no tienen privilegios para el cliente.
 *
 * Estos partidos suman a las estadísticas del club (aparte, como «Fuera de
 * la app») y NUNCA al registro público ni al TrueScore.
 */

/** Lo que necesita el formulario; con `partidoId`, para editar ese partido. */
export async function getPartidoExterno(clubId, partidoId = null) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('partido_externo_club', {
    p_club_id: clubId,
    p_partido_id: partidoId,
  });
  if (error) {
    console.error('[FutFinder] getPartidoExterno:', error);
    return { data: null, error };
  }
  return { data: normalizarFormularioExterno(data), error: null };
}

/** Crea (sin `partidoId`) o edita. Devuelve `{ id }`. */
export async function guardarPartidoExterno(clubId, partidoId, datos, filas) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const payload = partidoExternoParaGuardar(datos, filas);
  const { data, error } = await supabase.rpc('guardar_partido_externo', {
    p_club_id: clubId,
    p_partido_id: partidoId || null,
    p_datos: payload.datos,
    p_filas: payload.filas,
  });
  if (error) {
    console.error('[FutFinder] guardarPartidoExterno:', error);
    return { data: null, error };
  }
  return { data: { id: data?.id || null }, error: null };
}

export async function borrarPartidoExterno(partidoId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { error } = await supabase.rpc('borrar_partido_externo', { p_partido_id: partidoId });
  if (error) {
    console.error('[FutFinder] borrarPartidoExterno:', error);
    return { data: null, error };
  }
  return { data: { ok: true }, error: null };
}

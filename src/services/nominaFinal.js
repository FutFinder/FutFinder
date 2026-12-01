import { supabase, isSupabaseConfigured } from './supabase';
import { normalizarEstadisticas, normalizarNomina, filasParaGuardar } from '../utils/nominaFinal';

/**
 * Nómina final y estadísticas del club (Premium, migración 209). Todo pasa
 * por RPC: las tablas no tienen privilegios para el cliente.
 *
 * Un club sin Premium no es un error: las lecturas vuelven con
 * `premium: false` y la pantalla lo explica. Los datos no se borran.
 */

export async function getNominaFinal(matchId, clubId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('nomina_final_club', {
    p_match_id: matchId,
    p_club_id: clubId,
  });
  if (error) {
    console.error('[FutFinder] getNominaFinal:', error);
    return { data: null, error };
  }
  return { data: normalizarNomina(data), error: null };
}

export async function guardarNominaFinal(matchId, clubId, filas, { cerrar = false } = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('guardar_nomina_final', {
    p_match_id: matchId,
    p_club_id: clubId,
    p_filas: filasParaGuardar(filas),
    p_cerrar: cerrar,
  });
  if (error) {
    console.error('[FutFinder] guardarNominaFinal:', error);
    return { data: null, error };
  }
  return { data: { cerrada: data?.cerrada === true }, error: null };
}

export async function getEstadisticasPremium(clubId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('estadisticas_club_premium', { p_club_id: clubId });
  if (error) {
    console.error('[FutFinder] getEstadisticasPremium:', error);
    return { data: null, error };
  }
  return { data: normalizarEstadisticas(data), error: null };
}

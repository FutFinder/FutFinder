import { supabase, isSupabaseConfigured } from './supabase';
import {
  normalizarEstadisticas,
  normalizarNomina,
  normalizarCobros,
  filasParaGuardar,
  cobroParaGuardar,
} from '../utils/nominaFinal';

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

/**
 * Guarda la nómina con su cobro (210). `cobro` es `{ pagadorId, monto }`;
 * sin pagador, el servidor quita el cobro de ese partido.
 */
export async function guardarNominaFinal(matchId, clubId, filas, { cerrar = false, cobro = null } = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('guardar_nomina_final', {
    p_match_id: matchId,
    p_club_id: clubId,
    p_filas: filasParaGuardar(filas, cobro?.pagadorId || null),
    p_cerrar: cerrar,
    p_cobro: cobroParaGuardar(cobro),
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

// ── Cobros (migración 210) ───────────────────────────────────────────

export async function getCobrosClub(clubId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('cobros_club', { p_club_id: clubId });
  if (error) {
    // 42501 es la respuesta normal al mirar un club ajeno, no un fallo.
    if (error.code !== '42501') console.error('[FutFinder] getCobrosClub:', error);
    return { data: null, error };
  }
  return { data: normalizarCobros(data), error: null };
}

/** Quien puso la plata marca que le pagaron: un partido, o todo si `matchId` va vacío. */
export async function marcarDeudaPagada(clubId, deudorId, matchId = null) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('marcar_deuda_pagada', {
    p_club_id: clubId,
    p_deudor_id: deudorId,
    p_match_id: matchId,
  });
  if (error) {
    console.error('[FutFinder] marcarDeudaPagada:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/** Manda el recordatorio (push) al deudor. Uno cada 12 horas por persona. */
export async function recordarDeuda(clubId, deudorId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('recordar_deuda', {
    p_club_id: clubId,
    p_deudor_id: deudorId,
  });
  if (error) {
    console.error('[FutFinder] recordarDeuda:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/** El tramo siguiente de una de las dos listas de estadísticas (289). */
export async function getMasPartidos(clubId, { fuera, saltar }) {
  if (!isSupabaseConfigured) return { data: [], error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('partidos_de_estadisticas', {
    p_club_id: clubId, p_fuera: fuera, p_saltar: saltar,
  });
  if (error) console.error('[FutFinder] getMasPartidos:', error);
  return { data: data || [], error };
}

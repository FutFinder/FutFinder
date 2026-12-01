import { supabase, isSupabaseConfigured } from './supabase';
import { normalizarEstadoPremium } from '../utils/premiumClub';

/**
 * Estado del Premium del club (migración 213): si está en los 7 días de
 * gracia, quiénes quedarían en pausa (sólo para admins) y quiénes ya lo
 * están.
 */
export async function getEstadoPremium(clubId) {
  if (!isSupabaseConfigured || !clubId) return { data: null, error: null };
  const { data, error } = await supabase.rpc('estado_premium_club', { p_club_id: clubId });
  if (error) {
    console.error('[FutFinder] getEstadoPremium:', error);
    return { data: null, error };
  }
  return { data: normalizarEstadoPremium(data), error: null };
}

/** Un admin marca (o desmarca) a un integrante para que se quede si el club deja de pagar. */
export async function protegerIntegrante(clubId, userId, proteger) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { error } = await supabase.rpc('proteger_integrante', {
    p_club_id: clubId,
    p_user_id: userId,
    p_proteger: proteger,
  });
  if (error) console.error('[FutFinder] protegerIntegrante:', error);
  return { error };
}

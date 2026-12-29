import { supabase, isSupabaseConfigured } from './supabase';

/**
 * La pieza de moderación (migraciones 151, 164 y 47c).
 *
 * LA AUTORIDAD ES EL SERVIDOR, y acá más que en ningún otro servicio.
 * `es_moderador()` decide, y cada RPC lo vuelve a comprobar por su
 * cuenta antes de hacer nada: `soyModerador()` sirve para pintar la pantalla
 * y esconder la entrada del menú, **no** para autorizar. Quien llame la RPC
 * sin estar en el padrón recibe `NO_MODERA` (42501) pase lo que pase.
 *
 * EL PADRÓN NO SE LEE NI SE ESCRIBE DESDE LA APP. `public.moderadores` no
 * tiene políticas ni privilegios de cliente: nombrar a alguien es un
 * `insert` desde el panel. Por eso acá no hay ninguna función que liste
 * moderadores — no es un olvido.
 *
 * LOS REPORTES DE USUARIO se resuelven desde la migración 194 con
 * `resolverReporte()`. Qué significa cada decisión vive en
 * `utils/moderacion.js`.
 */

/**
 * ¿Estoy en el padrón?
 *
 * Devuelve `false` ante cualquier problema: es lo seguro, y además lo único
 * que se pierde es que la entrada del menú no aparezca. Un `true` de más
 * mostraría una pantalla que después falla en cada botón.
 */
export async function soyModerador() {
  if (!isSupabaseConfigured) return false;
  const { data, error } = await supabase.rpc('es_moderador');
  if (error) {
    console.warn('[FutFinder] soyModerador:', error.message);
    return false;
  }
  return data === true;
}

/**
 * Las cinco colas en una llamada.
 *
 * `{ data, error }` y no sólo `data`: una cola vacía y una cola que no se
 * pudo leer se ven igual en pantalla si quien llama no puede distinguirlas,
 * y lo que hay detrás son sanciones sin resolver.
 */
export async function getColaModeracion() {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_cola');
  if (error) {
    if (error.code !== '42501') console.error('[FutFinder] getColaModeracion:', error);
    return { data: null, error };
  }
  return { data: data || {}, error: null };
}

/**
 * Resuelve una revisión de sanción.
 *
 * `decision` es 'retirar' o 'mantener' — lo que acepta
 * `resolver_revision_sancion()` desde la 47c. La RPC devuelve
 * `{ ok, reason }` en vez de lanzar cuando el problema es de datos (una
 * revisión que no existe, una ya resuelta), así que un `ok:false` llega por
 * `data` y no por `error`: quien llama tiene que mirar los dos.
 */
export async function resolverRevision(reviewId, decision, nota = null) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_resolver_revision', {
    p_review_id: reviewId,
    p_decision: decision,
    p_nota: nota,
  });
  if (error) {
    console.error('[FutFinder] resolverRevision:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/**
 * Devuelve un encuentro de `resultado_en_disputa` a `esperando_resultado`
 * para que los dos clubes vuelvan a proponer.
 *
 * No manda ningún aviso: deja su evento en el hilo, que los dos clubes ven
 * al abrirlo. Un aviso nuevo necesitaría un tipo nuevo en
 * `notifications_type_check` y, sobre todo, un texto que alguien tiene que
 * escribir (ver la cabecera de la migración 151).
 */
export async function reabrirResultado(challengeId, nota = null) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_reabrir_resultado', {
    p_challenge_id: challengeId,
    p_nota: nota,
  });
  if (error) {
    console.error('[FutFinder] reabrirResultado:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/**
 * Resuelve un reporte de usuario (migración 194).
 *
 * `decision`: 'descartar', 'advertir', 'quitar_contenido' o 'suspender'
 * (esta última con `dias`, de 1 a 365). Cierra también los otros reportes
 * pendientes sobre lo mismo y avisa a la persona reportada, salvo al
 * descartar. Como las demás, un problema de datos (un reporte ya resuelto)
 * llega como `{ ok:false, reason }` por `data`.
 */
export async function resolverReporte(reporteId, decision, { dias = null, nota = null } = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_resolver_reporte', {
    p_reporte_id: reporteId,
    p_decision: decision,
    p_dias: dias,
    p_nota: nota,
  });
  if (error) {
    console.error('[FutFinder] resolverReporte:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/**
 * Marca un recinto como aprobado por FutFinder (migración 164).
 *
 * NO LO PUBLICA, y la diferencia importa: publicar lo decide el dueño desde
 * su panel. Aprobar sólo abre esa puerta —`admin_publicar_complejo()` exige
 * la aprobación y seguirá exigiéndola—. Un recinto aprobado que nadie
 * publica no aparece en el buscador y está bien así.
 *
 * Devuelve `{ ok, ya_estaba, nombre }` o `{ ok:false, reason }` por `data`:
 * aprobar dos veces no es un error, y un recinto borrado tampoco revienta.
 */
export async function aprobarRecinto(complejoId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_aprobar_recinto', {
    p_complejo_id: complejoId,
  });
  if (error) {
    console.error('[FutFinder] aprobarRecinto:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

/**
 * Atiende una solicitud de «Quiero sumar mi recinto» (migración 275).
 * `decision`: 'contactada', 'descartada' o 'autorizar' (deja a la persona
 * crear UN recinto; no lo publica).
 */
export async function resolverSolicitud(solicitudId, decision, nota = null) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('moderacion_resolver_solicitud', {
    p_solicitud_id: solicitudId,
    p_decision: decision,
    p_nota: nota,
  });
  if (error) {
    console.error('[FutFinder] resolverSolicitud:', error);
    return { data: null, error };
  }
  return { data, error: null };
}

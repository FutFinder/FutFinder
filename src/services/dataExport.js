import { isSupabaseConfigured, supabase } from './supabase';
import { getMyProfile, getAttendanceHistoryFor, miFechaNacimiento } from './profile';
import { listMyFriends } from './friends';
import { getMyClubs } from './clubs';
import { misAceptacionesLegales } from './aceptacionLegal';

/**
 * Arma un export en JSON de los datos propios del usuario, para descargar
 * antes de un `delete_my_account` (migración 21) — buena práctica de
 * privacidad, no una obligación legal formal de esta app.
 *
 * ALCANCE: perfil, fecha de nacimiento (migración 238), historial de partidos, amigos, clubes y las versiones de
 * los términos aceptadas (migración 181), armados acá; y todo lo demás que es
 * de la persona —teléfono, ubicación guardada, reservas, pagos, movimientos de
 * saldo, calificaciones que dio, reportes que hizo, tickets, solicitudes de
 * recinto, bloqueos, fotos de la galería, datos de pago y acuerdos de los recintos
 * propios, historial de puntaje y los últimos 5.000 mensajes que
 * escribió— desde `exportar_mis_datos` (migraciones 192 y 288), porque varias de esas
 * tablas el cliente no las puede leer enteras. Nada escrito por otras
 * personas (ni mensajes recibidos ni calificaciones recibidas con su autor).
 *
 * Si la función falla, el archivo sale igual con lo de acá y lo dice en
 * `incompleto`: es mejor entregar algo que nada, pero sin hacerlo pasar por
 * completo.
 */
export async function buildMyDataExport() {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };

  const profile = await getMyProfile();
  if (!profile) return { data: null, error: { message: 'No se pudo cargar tu perfil' } };

  const [historial, amigos, clubes, aceptaciones, servidor, nacimiento] = await Promise.all([
    // No `getMyAttendanceHistory`: convierte el fallo en lista vacía.
    getAttendanceHistoryFor(profile.id, 1000),
    listMyFriends(),
    getMyClubs(),
    misAceptacionesLegales(),
    supabase.rpc('exportar_mis_datos'),
    miFechaNacimiento(),
  ]);
  if (servidor.error) console.error('[FutFinder] exportar_mis_datos:', servidor.error.code);
  const faltan = [
    historial === null ? 'tu historial de partidos' : null,
    amigos.error ? 'tus amigos' : null,
    clubes.error ? 'tus clubes' : null,
    aceptaciones.error ? 'los términos que aceptaste' : null,
    nacimiento.error ? 'tu fecha de nacimiento' : null,
    servidor.data?.datos_de_pago_de_tus_recintos?.some((d) => d.protegido)
      ? 'los datos de pago de tu recinto (entra con tu código de dos pasos para incluirlos)' : null,
    servidor.error ? 'reservas, pagos, mensajes y el resto de tus datos del servidor' : null,
  ].filter(Boolean);
  const delServidor = servidor.data && typeof servidor.data === 'object' ? servidor.data : {};

  return {
    data: {
      generado_en: new Date().toISOString(),
      perfil: profile,
      fecha_nacimiento: nacimiento.fecha,
      historial_partidos: historial || [],
      amigos: amigos.data || [],
      clubes: clubes.data || [],
      terminos_aceptados: aceptaciones.data || [],
      ...delServidor,
      ...(faltan.length
        ? { incompleto: `No pudimos traer ${faltan.join('; ')}. Vuelve a intentarlo.` }
        : {}),
    },
    error: null,
  };
}

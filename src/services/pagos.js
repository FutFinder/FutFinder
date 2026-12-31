import { supabase, isSupabaseConfigured } from './supabase';
import { conLimite } from '../utils/pasosDeGuardado.js';

/** Lo que se espera a saber si hay medio de pago. */
const ESPERA_PASARELA_MS = 8000;

/**
 * Pago con tarjeta de una reserva.
 *
 * TRES PIEZAS Y UNA SOLA QUE SABE DE FLOW. La base (migración 78) maneja
 * órdenes, montos y estados sin nombrar a ningún proveedor; la Edge Function
 * `pagar-reserva` es la única que tiene credenciales y la única que habla con
 * Flow; esto de acá solo las junta. Cambiar de proveedor no toca este archivo.
 *
 * LA APP NUNCA DECIDE SI UN PAGO SALIÓ. Lo único que hace después de mandar a
 * alguien a pagar es preguntar cómo quedó la fila en la base, que la escribe
 * el aviso firmado del proveedor. Un cliente que se cree a sí mismo que pagó
 * es exactamente la manera de regalar canchas.
 */

const SIN_CONFIG = { data: null, error: { message: 'Sin conexión a la base' } };

/**
 * ¿Hay pasarela conectada?
 *
 * Se pregunta ANTES de dejar apretar el botón, y no después, para no crear
 * una reserva que no se va a poder pagar. Mientras no exista la cuenta de
 * comercio esto devuelve `false` y la pantalla lo dice; el día que se carguen
 * las credenciales empieza a devolver `true` sin tocar una línea de la app.
 */
export async function estadoPasarela() {
  if (!isSupabaseConfigured) return { data: { configurada: false, pausada: false }, error: null };
  try {
    // Con techo: el resumen de una reserva espera esta respuesta para dibujarse.
    const { data, error } = await conLimite(
      () => supabase.functions.invoke('pagar-reserva', { method: 'GET' }),
      ESPERA_PASARELA_MS,
    );
    if (error) throw error;
    return {
      data: {
        configurada: !!data?.configurada,
        ambiente: data?.ambiente || null,
        // Migración 179: los cobros nuevos están cortados por un momento. Una
        // función desplegada sin ese campo contesta `undefined`, que es «no».
        pausada: data?.pausada === true,
      },
      error: null,
    };
  } catch (e) {
    // Que la consulta falle NO es «no hay pasarela»: puede ser la red. Se
    // devuelve el error y la pantalla deja el botón quieto en vez de afirmar
    // algo que no sabe.
    console.error('[FutFinder] estadoPasarela:', e);
    return { data: null, error: { message: 'No pudimos comprobar el medio de pago.' } };
  }
}

/**
 * Arma el cobro y devuelve la URL del proveedor.
 *
 * No abre nada: quién abre la ventana es la pantalla, porque en web y en
 * nativo se hace distinto.
 */
export async function iniciarPagoReserva(reservaId) {
  if (!isSupabaseConfigured) return SIN_CONFIG;
  if (!reservaId) return { data: null, error: { message: 'Falta la reserva' } };
  try {
    const { data, error } = await supabase.functions.invoke('pagar-reserva', {
      body: { reservaId },
    });
    if (error) throw error;
    if (!data?.ok) {
      return {
        data: {
          configurada: data?.configurada !== false,
          pausada: data?.pausada === true,
          codigo: data?.codigo || null,
        },
        error: { message: data?.reason || 'No se pudo iniciar el pago.' },
      };
    }
    return { data, error: null };
  } catch (e) {
    console.error('[FutFinder] iniciarPagoReserva:', e?.context?.status ?? e?.name);
    // Con un error HTTP la función igual manda su motivo, y a veces importa:
    // «No pudimos revisar tu intento de pago anterior» NO es «no se te cobró
    // nada» (ese intento pudo haberse pagado).
    let motivo = null;
    try {
      motivo = (await e?.context?.json?.())?.reason || null;
    } catch {
      // sin cuerpo legible
    }
    return { data: null, error: { message: motivo || 'No se pudo iniciar el pago. No se te cobró nada.' } };
  }
}

/**
 * Cómo quedó: el último pago de la reserva y el estado de la reserva.
 *
 * Lectura directa y no RPC: `pagos_select` deja ver los propios y
 * `reservas_select` la reserva de quien organiza, así que la RLS ya hace el
 * filtro exacto. Se piden las dos en paralelo porque se leen juntas — un pago
 * `pagado` sin la reserva no dice nada (ver `faseDePago`).
 */
export async function estadoDePago(reservaId) {
  if (!isSupabaseConfigured) return SIN_CONFIG;
  if (!reservaId) return { data: null, error: { message: 'Falta la reserva' } };

  const [{ data: pagos, error: e1 }, { data: reserva, error: e2 }] = await Promise.all([
    supabase
      .from('pagos')
      .select('id, estado, monto, orden_comercio, pagado_at')
      .eq('reserva_id', reservaId)
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('reservas')
      .select('id, estado, precio_total, total_jugador, fecha, hora_inicio')
      .eq('id', reservaId)
      .maybeSingle(),
  ]);

  if (e1 || e2) {
    console.error('[FutFinder] estadoDePago:', e1 || e2);
    return { data: null, error: { message: (e1 || e2).message || 'No se pudo consultar el pago.' } };
  }
  return { data: { pago: pagos?.[0] || null, reserva: reserva || null }, error: null };
}

/**
 * Cuánto puede cargar esta persona hoy y por qué tope (migración 219).
 *
 * Lo decide la base (`mis_limites_de_carga`): la pantalla sólo lo lee para no
 * ofrecer lo que el servidor va a rechazar. Un error NO es «no puede cargar»:
 * se devuelve y la pantalla deja que la base decida al apretar.
 */
export async function limitesDeCarga() {
  if (!isSupabaseConfigured) return SIN_CONFIG;
  const { data, error } = await supabase.rpc('mis_limites_de_carga');
  if (error || !data?.ok) {
    console.error('[FutFinder] limitesDeCarga:', error?.code ?? data?.reason);
    return { data: null, error: { message: 'No pudimos leer tus límites de carga.' } };
  }
  return { data, error: null };
}

/**
 * Arma el cobro de una carga de saldo y devuelve la URL del proveedor.
 *
 * NO ACREDITA NADA y la app no puede hacerlo: el saldo lo suma el servidor
 * cuando Flow confirma (`confirmar_pago`). Con `reservaId` la carga es para
 * pagar esa reserva: al acreditar, el servidor la paga en el mismo paso. Igual que `iniciarPagoReserva`, no
 * abre la ventana; eso lo hace la pantalla.
 */
export async function iniciarCargaSaldo(monto, reservaId = null) {
  if (!isSupabaseConfigured) return SIN_CONFIG;
  // Con reserva (migración 222) el monto lo calcula el servidor: lo que falta
  // para pagarla. Sin reserva, el monto es obligatorio.
  if (!reservaId && (!Number.isInteger(monto) || monto < 1)) {
    return { data: null, error: { message: 'El monto no es válido.' } };
  }
  try {
    const { data, error } = await supabase.functions.invoke('cargar-saldo', {
      body: reservaId ? { reservaId } : { monto },
    });
    if (error) throw error;
    if (!data?.ok) {
      return {
        data: {
          configurada: data?.configurada !== false,
          pausada: data?.pausada === true,
          codigo: data?.codigo || null,
        },
        error: { message: data?.reason || 'No se pudo iniciar la carga.' },
      };
    }
    return { data, error: null };
  } catch (e) {
    console.error('[FutFinder] iniciarCargaSaldo:', e?.context?.status ?? e?.name);
    let motivo = null;
    try {
      motivo = (await e?.context?.json?.())?.reason || null;
    } catch {
      // sin cuerpo legible
    }
    return { data: null, error: { message: motivo || 'No se pudo iniciar la carga. No se te cobró nada.' } };
  }
}

/**
 * Cómo quedó el cobro de una carga: la fila de `pagos`.
 *
 * Lectura directa: `pagos_select` deja ver los propios, así que la RLS ya
 * hace el filtro exacto.
 */
export async function estadoDeCarga(pagoId) {
  if (!isSupabaseConfigured) return SIN_CONFIG;
  if (!pagoId) return { data: null, error: { message: 'Falta el pago' } };
  const { data, error } = await supabase
    .from('pagos')
    .select('id, estado, monto, pagado_at, para_reserva_id')
    .eq('id', pagoId)
    .maybeSingle();
  if (error) {
    console.error('[FutFinder] estadoDeCarga:', error);
    return { data: null, error: { message: error.message || 'No se pudo consultar la carga.' } };
  }
  return { data: data || null, error: null };
}

/**
 * La carga con tarjeta que quedó a medias, si hay una (o `null`).
 *
 * Quien sale de «Cargar saldo» antes de que el banco confirme pierde el
 * rastro del cobro; «Mi saldo» lo muestra con esto para poder retomarlo.
 * `reserva_id` nulo = carga (el pago directo de una reserva lo llena). La
 * RLS ya deja ver sólo los propios; qué tan reciente vale la pena mostrar
 * lo decide `cargaEnCursoVisible`. Un error se trata como «no hay»: es un
 * aviso de comodidad, no puede tapar el saldo.
 */
export async function cargaEnCurso() {
  if (!isSupabaseConfigured) return { data: null, error: null };
  // `para_reserva_id` recién se puede leer con la migración 225; sin ella
  // Postgres contesta 42501 y se pide lo de antes.
  const ultima = (consulta) => consulta
    .eq('estado', 'pendiente')
    .is('reserva_id', null)
    .order('created_at', { ascending: false })
    .limit(1);
  let { data, error } = await ultima(supabase
    .from('pagos')
    .select('id, estado, monto, reserva_id, created_at, para_reserva_id'));
  if (error?.code === '42501') {
    ({ data, error } = await ultima(supabase
      .from('pagos')
      .select('id, estado, monto, reserva_id, created_at')));
  }
  if (error) {
    console.error('[FutFinder] cargaEnCurso:', error.code ?? error.message);
    return { data: null, error: { message: 'No pudimos revisar tus cargas en curso.' } };
  }
  return { data: data?.[0] || null, error: null };
}

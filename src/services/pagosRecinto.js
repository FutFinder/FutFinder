import { supabase, isSupabaseConfigured } from './supabase';

/**
 * Datos de pago del recinto y tesorería (migración 279).
 *
 * Las tablas no tienen permisos de cliente: todo pasa por estas RPC. Las que
 * tocan datos bancarios exigen verificación en dos pasos; cuando falta, el
 * error trae `pideDosPasos` para que la pantalla lleve a hacerla.
 *
 * NO SE REGISTRA NADA EN LA CONSOLA salvo el código del error: los argumentos
 * traen un RUT y una cuenta bancaria.
 */
async function llamar(fn, args) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) {
      if (error.details === 'MFA_REQUERIDA') return { data: null, error: { message: error.message, pideDosPasos: true } };
      console.warn(`[FutFinder] ${fn}: ${error.code || 'sin código'}`);
      // 42501 y P0001 traen un texto nuestro; lo demás es la red o un fallo.
      const propio = error.code === '42501' || error.code === 'P0001';
      return { data: null, error: { message: propio ? error.message : 'No pudimos conectarnos. Revisa tu conexión e inténtalo de nuevo.' } };
    }
    if (data?.ok === false) return { data: null, error: { message: data.reason || 'No se pudo completar la acción.' } };
    return { data, error: null };
  } catch {
    return { data: null, error: { message: 'No pudimos conectarnos. Revisa tu conexión e inténtalo de nuevo.' } };
  }
}

/** Qué le falta al recinto para recibir pagos, sin datos bancarios. */
export const estadoDePago = (complejoId) => llamar('admin_estado_pago', { p_complejo_id: complejoId });

/** Cuenta, acuerdo vigente y ejemplo del descuento. Sólo dueño y con dos pasos. */
export const datosDePago = (complejoId) => llamar('admin_datos_pago', { p_complejo_id: complejoId });

export const guardarDatosDePago = (complejoId, f) => llamar('admin_guardar_datos_pago', {
  p_complejo_id: complejoId, p_rut: f.rut, p_razon_social: f.razonSocial, p_correo: f.correo,
  p_banco: f.banco, p_tipo_cuenta: f.tipoCuenta, p_numero_cuenta: f.numeroCuenta,
});

export const aceptarMandato = (complejoId, version) => llamar('admin_aceptar_mandato', { p_complejo_id: complejoId, p_version: version });

/* ── Tesorería ── */

/** Sólo para mostrar la entrada del menú: el servidor vuelve a comprobarlo. */
export async function soyTesorero() {
  const { data } = await llamar('soy_tesorero');
  return data === true;
}

export const recintosDeTesoreria = () => llamar('tesoreria_recintos');
export const fijarTelefonoDePagos = (complejoId, telefono) => llamar('tesoreria_fijar_telefono', { p_complejo_id: complejoId, p_telefono: telefono });
/** `version` es la de la cuenta que se leyó: si cambió entre medio, se rechaza. */
export const confirmarCuenta = (complejoId, version) => llamar('tesoreria_confirmar_cuenta', { p_complejo_id: complejoId, p_version: version });

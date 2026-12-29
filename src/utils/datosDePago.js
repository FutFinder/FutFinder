/**
 * Datos de pago del recinto (migración 279): reglas de formulario y textos.
 *
 * El servidor valida todo otra vez (`admin_guardar_datos_pago`); acá se
 * adelanta para decir qué campo está mal sin esperar la respuesta.
 */

export const BANCOS = [
  'Banco de Chile', 'BancoEstado', 'Santander', 'BCI', 'Itaú', 'Scotiabank', 'Falabella', 'Ripley',
  'BICE', 'Security', 'Consorcio', 'Internacional', 'Coopeuch', 'Mercado Pago', 'Tenpo', 'Prepago Los Héroes',
];

export const TIPOS_DE_CUENTA = [
  { clave: 'corriente', nombre: 'Cuenta corriente' },
  { clave: 'vista', nombre: 'Cuenta vista o RUT' },
  { clave: 'ahorro', nombre: 'Cuenta de ahorro' },
];

export const nombreTipoCuenta = (clave) => TIPOS_DE_CUENTA.find((t) => t.clave === clave)?.nombre || clave || '';

const limpiarRut = (rut) => String(rut || '').replace(/[.\-\s]/g, '').toLowerCase();

/** «76.543.210-3» → «76543210-3»; `null` si el dígito verificador no calza. */
export function normalizarRut(rut) {
  const v = limpiarRut(rut);
  if (!/^\d{7,8}[\dk]$/.test(v)) return null;
  const numero = v.slice(0, -1);
  let suma = 0;
  let factor = 2;
  for (let i = numero.length - 1; i >= 0; i -= 1) {
    suma += Number(numero[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  const dv = resto === 11 ? '0' : resto === 10 ? 'k' : String(resto);
  return v.slice(-1) === dv ? `${numero.replace(/^0+/, '')}-${dv}` : null;
}

/** Con puntos y guion para leerlo. Lo incompleto se devuelve como está. */
export function formatearRut(rut) {
  const v = limpiarRut(rut);
  if (!/^\d{7,8}[\dk]$/.test(v)) return String(rut || '');
  return `${v.slice(0, -1).replace(/\B(?=(\d{3})+$)/g, '.')}-${v.slice(-1).toUpperCase()}`;
}

/** `{ campo: mensaje }` con lo que falta o está mal; vacío si se puede guardar. */
export function problemasDeDatosPago(f = {}) {
  const p = {};
  if (!String(f.rut || '').trim()) p.rut = 'Escribe el RUT del titular.';
  else if (!normalizarRut(f.rut)) p.rut = 'Revisa el RUT: no coincide con su dígito verificador.';
  if (String(f.razonSocial || '').trim().length < 3) p.razonSocial = 'Escribe el nombre o razón social del titular.';
  if (!f.banco) p.banco = 'Elige el banco.';
  if (!TIPOS_DE_CUENTA.some((t) => t.clave === f.tipoCuenta)) p.tipoCuenta = 'Elige el tipo de cuenta.';
  if (!/^\d{5,20}$/.test(String(f.numeroCuenta || '').replace(/[\s.-]/g, ''))) {
    p.numeroCuenta = 'Escribe sólo números, entre 5 y 20.';
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(f.correo || '').trim())) p.correo = 'Revisa el correo.';
  return p;
}

const ESTADOS = {
  faltan_datos: {
    fila: 'Falta tu cuenta para pagarte',
    titulo: 'Dinos dónde pagarte',
    cuerpo: 'Agrega la cuenta donde quieres recibir el dinero de tus reservas y acepta el acuerdo de pagos.',
    tono: 'warning',
  },
  falta_mandato: {
    fila: 'Falta aceptar el acuerdo de pagos',
    titulo: 'Falta aceptar el acuerdo',
    cuerpo: 'Ya tenemos tu cuenta. Lee el acuerdo de pagos, más abajo, y acéptalo.',
    tono: 'warning',
  },
  por_confirmar: {
    fila: 'Te llamaremos para confirmar tu cuenta',
    titulo: 'Te llamaremos para confirmar',
    cuerpo: 'Confirmamos cada cuenta por teléfono antes de pagar. No tienes que hacer nada más.',
    tono: 'info',
  },
  listo: {
    fila: 'Cuenta confirmada',
    titulo: 'Todo listo para pagarte',
    cuerpo: 'Tu cuenta está confirmada. Pagamos cada jueves lo jugado hasta el domingo anterior.',
    tono: 'success',
  },
};

/** Qué mostrar según `admin_estado_pago`; `null` si no se pudo leer. */
export function textoEstadoPago(e) {
  const base = ESTADOS[e?.estado];
  if (!base) return null;
  // Lo que hoy impide pagar va primero; el acuerdo nuevo tiene plazo.
  if (e.mandato_nuevo && e.estado === 'listo') {
    return { ...base, fila: 'Hay un acuerdo de pagos nuevo por aceptar', titulo: 'El acuerdo de pagos cambió',
      cuerpo: 'Léelo más abajo y acéptalo antes de la fecha indicada para seguir recibiendo reservas.', tono: 'warning' };
  }
  if (e.obligatorio && e.estado !== 'listo') {
    return { ...base, cuerpo: `${base.cuerpo} Mientras tanto, tu recinto no recibe reservas nuevas.` };
  }
  return base;
}

/** Los datos en líneas, para pegarlos en el banco. */
export function textoTransferencia(d) {
  return [d.razon_social, formatearRut(d.rut), d.banco, nombreTipoCuenta(d.tipo_cuenta), d.numero_cuenta, d.correo]
    .filter(Boolean).join('\n');
}

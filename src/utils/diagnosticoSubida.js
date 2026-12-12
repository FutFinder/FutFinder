/**
 * TEMPORAL (2026-12-12): diagnóstico de una subida de foto que falla.
 *
 * En el iPhone, subir el logo del club falla con «Load failed» sin que la
 * petición llegue nunca a Storage (registros vacíos), y dos arreglos a ciegas
 * —la foto en memoria y la compresión— no bastaron. Este texto se agrega al
 * mensaje de error para saber en qué etapa se corta (comprimir, leer la foto
 * preparada o enviarla) y con qué cuerpo. Es evidencia, no un arreglo: se
 * retira cuando aparezca la causa.
 *
 * Puro para probarlo con `node --test`.
 */

function tamano(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n)) return '?';
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

function describirCuerpo(cuerpo) {
  if (!cuerpo) return 'sin cuerpo';
  const tipo = cuerpo.constructor?.name || typeof cuerpo;
  const bytes = cuerpo.size ?? cuerpo.byteLength;
  return [`cuerpo ${tipo}`, tamano(bytes), cuerpo.type].filter(Boolean).join(' ');
}

function describirError(error) {
  if (!error) return 'sin error';
  const propio = `${error.name || 'Error'}: ${error.message || '?'}`;
  const causa = error.originalError || error.cause;
  return causa ? `${propio} ← ${causa.name || 'Error'}: ${causa.message || '?'}` : propio;
}

export function describirFalla({ etapa, comprimida, cuerpo, uri, error }) {
  const esquema = typeof uri === 'string' ? uri.split(':')[0] : 'sin uri';
  return [
    `etapa ${etapa}`,
    `comprimida ${comprimida ? 'sí' : 'no'}`,
    describirCuerpo(cuerpo),
    `uri ${esquema}`,
    describirError(error),
  ].join(' · ');
}

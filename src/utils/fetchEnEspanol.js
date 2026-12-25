/**
 * El `fetch` de Supabase, con el corte de red dicho en español.
 *
 * supabase-js pega el error del navegador en `error.message` («TypeError:
 * Failed to fetch», en Safari «Load failed») y las pantallas lo muestran tal
 * cual. En vez de traducir en cada una, se traduce donde nace: la biblioteca
 * arma `${name}: ${message}`, y con estos dos queda «Sin conexión: revisa tu
 * internet e inténtalo de nuevo.»
 *
 * Un corte pedido por la app (AbortError) pasa intacto: supabase-js lo
 * distingue por su nombre.
 */
export const MENSAJE_SIN_RED = 'revisa tu internet e inténtalo de nuevo.';

export async function fetchEnEspanol(...args) {
  try {
    return await fetch(...args);
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || e?.code === 'ABORT_ERR') throw e;
    const error = new Error(MENSAJE_SIN_RED);
    error.name = 'Sin conexión';
    throw error;
  }
}

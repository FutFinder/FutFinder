/**
 * Qué contenedor de Postgres es el de FutFinder.
 *
 * POR QUÉ. `construir-base` y `correr-arneses` tomaban el PRIMER contenedor
 * `supabase_db_*` que listara Docker. Con dos proyectos levantados a la vez
 * (pasó el 2026-12-20: estaba arriba el de otra app) el primero era el ajeno,
 * y las migraciones o los arneses de FutFinder habrían corrido sobre la base
 * de otro proyecto.
 *
 * Reglas: manda `CONTENEDOR_DB` si está; si no, el que se llame futfinder; si
 * hay uno solo, ése (en el CI el nombre sale de la carpeta). Con varios y
 * ninguno de FutFinder, no se adivina.
 */
export function elegirContenedor(nombres, pedido = '') {
  const lista = (nombres || []).map((n) => String(n).trim()).filter(Boolean);
  if (pedido) return pedido;
  const propio = lista.find((n) => /futfinder/i.test(n));
  if (propio) return propio;
  return lista.length === 1 ? lista[0] : null;
}

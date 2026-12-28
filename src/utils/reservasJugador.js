/**
 * Traducción de lo que devuelve la base a lo que muestran las pantallas del
 * JUGADOR (buscar, complejo, elegir cancha, fecha y hora, resumen).
 *
 * Sin React y sin Supabase. Existe porque `src/services/reservas.js` dejó de
 * devolver datos de ejemplo y ahora traduce filas reales: esa traducción
 * tiene reglas —el tipo de cancha, cuánta gente entra, de dónde sale el
 * precio— y ninguna debería estar escrita dos veces.
 *
 * DOS COSAS QUE SE EQUIVOCAN SOLAS:
 *
 * 1. EL PRECIO DE UNA RESERVA SALE DEL BLOQUE, NO DE LA CANCHA. Con tarifas
 *    por franja (migración 64) la misma cancha vale distinto a las 13:00 que
 *    a las 21:00. `precio_hora` es solo el precio BASE, que sirve para el
 *    «desde» del listado y para las horas que ninguna tarifa cubre. Cobrar el
 *    base sería cobrar de más en las horas baratas.
 *
 * 2. EL JUGADOR NUNCA VE LA COMISIÓN. La paga el recinto (migración 62). El
 *    total que ve y paga es el precio de la cancha más los adicionales que
 *    haya elegido, y nada más. Acá no se suma ningún cargo.
 */

const TIPOS = {
  futbol_5: { nombre: 'Fútbol 5', jugadores: 10 },
  futbol_7: { nombre: 'Fútbol 7', jugadores: 14 },
  futbol_11: { nombre: 'Fútbol 11', jugadores: 22 },
};

/** 'futbol_7' → 'Fútbol 7'. Si llega algo desconocido se devuelve tal cual. */
export function nombreDeTipo(tipo) {
  return TIPOS[tipo]?.nombre || String(tipo || '').replace('_', ' ');
}

/**
 * Cuánta gente entra en una cancha de ese tipo, contando los dos equipos.
 *
 * Es una SUGERENCIA para el reparto del pago dividido, no un límite: el
 * servidor acepta de 2 a 30 y no mira el tipo de cancha. Si alguien quiere
 * jugar 5 contra 5 en una de fútbol 7, puede.
 */
export function jugadoresDeTipo(tipo) {
  return TIPOS[tipo]?.jugadores || 14;
}

/** La línea corta bajo el nombre de la cancha: «Fútbol 7 · bloques de 60 min». */
export function notaDeCancha(cancha) {
  if (!cancha) return null;
  const min = Number(cancha.duracion_slot_min);
  if (!Number.isFinite(min) || min <= 0) return nombreDeTipo(cancha.tipo);
  // Espacios duros: al partirse la línea, «de 60 min» viaja junto.
  return `bloques de\u00A0${min}\u00A0min`;
}

/**
 * Una fila de `buscar_complejos()` con los nombres que usan las pantallas.
 *
 * `desde` puede venir en null cuando el recinto está publicado pero sin
 * canchas activas — el servidor permite ese estado y la pantalla del recinto
 * empuja a salir de él, pero mientras tanto el jugador lo puede ver. Se deja
 * en null y la interfaz omite el precio en vez de mostrar «$0».
 */
export function comoComplejoDeLista(fila) {
  if (!fila) return null;
  return {
    id: fila.id,
    nombre: fila.nombre,
    descripcion: fila.descripcion,
    direccion: fila.direccion,
    sector: fila.comuna,
    region: fila.region,
    latitud: fila.latitud,
    longitud: fila.longitud,
    fotoUrl: fila.foto_url,
    verificado: !!fila.verificado_futfinder,
    rating: fila.rating_avg,
    reseñas: Number(fila.rating_count) || 0,
    tipos: (fila.tipos || []).map(nombreDeTipo),
    canchasActivas: Number(fila.canchas_activas) || 0,
    desde: fila.desde ?? null,
    proximaHoraLibre: fila.proxima_hora_libre || null,
    distanciaKm: fila.distancia_km ?? null,
  };
}

/**
 * El bloque «juega hoy» a partir de la lista que ya se pidió.
 *
 * Es un FILTRO sobre `listComplejosCerca()`, no otra consulta: la próxima
 * hora libre ya viene en cada fila de `buscar_complejos()`. Se separó acá
 * para que la pantalla pueda pedir la lista UNA vez y sacar las dos cosas;
 * antes pedía la misma RPC dos veces para mostrar dos vistas de lo mismo.
 */
export function horasLibresDeHoy(complejos, limite = 6) {
  return (complejos || [])
    .filter((c) => c && c.proximaHoraLibre)
    .slice(0, limite)
    .map((c) => ({
      id: `hoy-${c.id}`,
      hora: c.proximaHoraLibre,
      complejoId: c.id,
      nombre: c.nombre,
      meta: (c.tipos || []).join(' · '),
      precio: c.desde,
    }));
}

/**
 * La unidad del precio de una cancha. El precio es POR BLOQUE
 * (`precio_de_bloque` no multiplica por la duración), así que «/ hora» decía
 * lo que no es en una de 90 minutos, donde se paga eso por hora y media.
 */
export function unidadDePrecio(minutos) {
  const n = Number(minutos);
  return Number.isFinite(n) && n > 0 ? `bloque de ${n} min` : 'bloque';
}

/** Lo mismo para una frase: «por bloque de 90 minutos». */
export function precioPorBloque(minutos) {
  const n = Number(minutos);
  return Number.isFinite(n) && n > 0 ? `por bloque de ${n} minutos` : 'por bloque';
}

/**
 * El «desde» de un recinto: lo más barato que se puede pagar por un bloque,
 * contando las tarifas por franja. Es la misma cuenta de `buscar_complejos`
 * (migración 74): `least(precio_hora, min(tarifas))` por cancha y el mínimo
 * entre canchas. Con solo el precio base, la ficha decía «desde $25.000» y
 * el listado «$20.000» para el mismo recinto.
 */
export function desdeDeCanchas(filas) {
  const precios = (filas || []).filter(Boolean).map((k) => {
    const base = Number(k.precio_hora);
    const tarifas = (k.cancha_tarifas || []).map((t) => Number(t.precio)).filter(Number.isFinite);
    return Math.min(Number.isFinite(base) ? base : Infinity, ...tarifas);
  }).filter(Number.isFinite);
  return precios.length ? Math.min(...precios) : null;
}

/**
 * Una cancha, con los nombres que usan las pantallas.
 *
 * `base` y `total` valen lo mismo y los dos son el precio BASE: el total de
 * verdad depende del bloque que se elija y se calcula recién ahí (regla 1 del
 * encabezado). Se conservan los dos nombres porque las pantallas del handoff
 * ya los usaban; el día que ninguna los use, se van.
 */
export function comoCancha(fila) {
  if (!fila) return null;
  const base = Number(fila.precio_hora) || 0;
  return {
    id: fila.id,
    nombre: fila.nombre,
    tipo: nombreDeTipo(fila.tipo),
    tipoCrudo: fila.tipo,
    nota: notaDeCancha(fila),
    duracionSlotMin: Number(fila.duracion_slot_min) || 60,
    jugadoresHabitual: jugadoresDeTipo(fila.tipo),
    fotoUrl: fila.foto_url || null,
    base,
    total: base,
    // Lo que se muestra en las tarjetas: la franja más barata, igual que el
    // «Desde» del pie y del listado.
    desde: desdeDeCanchas([fila]) ?? base,
    desdeVaria: (fila.cancha_tarifas || []).some((t) => Number(t.precio) !== base),
  };
}

/**
 * El total que paga el grupo: el precio del BLOQUE elegido, los adicionales
 * tomados y el cargo por servicio.
 *
 * El `cargo` lo calcula el servidor (`calcular_cargo_servicio`, migración 205)
 * y llega por parámetro: acá no hay tasa, piso ni techo, a propósito. Si el
 * cargo todavía no llega, vale 0 y la pantalla no debe mostrar ese total.
 */
export function totalDeReserva({ precioBloque, cobros = [], cargo } = {}) {
  const cancha = Number(precioBloque) || 0;
  const extras = (cobros || []).reduce((suma, c) => suma + (Number(c?.precio) || 0), 0);
  const cargoServicio = Number(cargo) || 0;
  return { cancha, extras, cargo: cargoServicio, total: cancha + extras + cargoServicio };
}

/**
 * La base sobre la que se pide el cargo por servicio: el precio de la cancha.
 *
 * `null` si falta o no es un número (la pantalla NO debe habilitar el pago con
 * un total sin cargo); 0 si es un número 0 o negativo, igual que el servidor.
 */
export function baseDeCargoValida(base) {
  if (base === null || base === undefined || base === '') return null;
  const monto = Number(base);
  if (!Number.isFinite(monto)) return null;
  return monto > 0 ? Math.round(monto) : 0;
}

/**
 * La línea de referencia de la cancha en la propuesta del desafío. El «por
 * club» es la mitad de lo que paga el jugador (cancha + cargo por servicio),
 * o sea lo mismo que muestra el Resumen; sin ese total no se inventa un
 * «por club».
 */
export function referenciaDeCancha({ precio, totalJugador } = {}, formato = String) {
  const valor = Number(precio);
  if (!Number.isFinite(valor) || valor <= 0) return null;
  const total = Number(totalJugador);
  if (!Number.isFinite(total) || total <= 0) return `Valor de la cancha: ${formato(valor)}. Tú decides la cuota.`;
  return `Valor de la cancha: ${formato(valor)} (referencia, ${formato(Math.ceil(total / 2))} por club, con cargo por servicio). Tú decides la cuota.`;
}

/**
 * ¿Se puede mandar esta reserva al servidor?
 *
 * Repite lo que el servidor exige para no ofrecer un botón que va a fallar:
 * bloque elegido, nombre y teléfono. El mensaje de rechazo, si igual se
 * envía, es siempre el del servidor.
 */
export function reservaLista({ canchaId, fecha, hora, contactoNombre, contactoTelefono } = {}) {
  return Boolean(
    canchaId && fecha && hora
    && String(contactoNombre || '').trim().length >= 2
    && String(contactoTelefono || '').trim().length > 0,
  );
}

/**
 * Qué dato de contacto falta para poder pagar, o `null`. Se escribe al lado del
 * botón: los campos quedan fuera de la primera pantalla y el botón apagado, sin
 * decir por qué, dejaba a quien reservaba por primera vez sin saber qué hacer.
 */
export function contactoQueFalta({ nombre, telefono, telefonoOk = true } = {}) {
  const sinNombre = String(nombre || '').trim().length < 2;
  const sinTelefono = !String(telefono || '').trim();
  if (sinNombre && sinTelefono) return 'Falta tu nombre y un teléfono de contacto.';
  if (sinNombre) return 'Falta tu nombre.';
  if (sinTelefono) return 'Falta un teléfono de contacto.';
  return telefonoOk ? null : 'Revisa el teléfono: son 9 dígitos y parte con 9.';
}

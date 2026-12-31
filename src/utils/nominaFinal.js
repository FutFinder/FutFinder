/**
 * Nómina final y estadísticas del club (Premium, migración 209).
 *
 * Lógica pura para `ClubNominaFinalScreen` y `ClubEstadisticasScreen`: no
 * importa red ni React, así que se prueba con `node --test`.
 *
 * El servidor manda: `guardar_nomina_final()` valida lo mismo que
 * `validarNomina()` y además quién puede guardar. Esto es para avisar antes
 * de mandar, no para autorizar.
 */

/** Topes por campo. Son los CHECK de `club_nomina_jugadores` (209). */
export const TOPES_NOMINA = Object.freeze({
  goles: 30,
  asistencias: 30,
  amarillas: 2,
  rojas: 1,
});

const CAMPOS = Object.keys(TOPES_NOMINA);

function entero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** Una fila como la usa la pantalla, venga de donde venga. */
export function normalizarFila(fila = {}) {
  return {
    userId: fila.user_id ?? fila.userId ?? null,
    username: fila.username || 'Jugador',
    fotoUrl: fila.foto_url ?? fila.fotoUrl ?? null,
    asistio: fila.asistio !== false,
    goles: entero(fila.goles),
    asistencias: entero(fila.asistencias),
    amarillas: entero(fila.amarillas),
    rojas: entero(fila.rojas),
    mvp: fila.mvp === true,
    pago: fila.pago === 'pagado' || fila.pago === 'debe' ? fila.pago : null,
  };
}

/** La respuesta de `nomina_final_club()` lista para dibujar. */
export function normalizarNomina(respuesta) {
  if (!respuesta || respuesta.premium !== true) {
    return { premium: false, filas: [] };
  }
  return {
    premium: true,
    puedeEditar: respuesta.puede_editar === true,
    jugado: respuesta.jugado === true,
    hora: respuesta.hora || null,
    rivalNombre: respuesta.rival_nombre || 'Rival',
    golesAFavor: respuesta.goles_a_favor ?? null,
    golesEnContra: respuesta.goles_en_contra ?? null,
    cerrada: Boolean(respuesta.cerrada_at),
    yo: respuesta.yo || null,
    precioCuota: Number(respuesta.precio_cuota) > 0 ? Math.round(Number(respuesta.precio_cuota)) : null,
    cobro: {
      pagadorId: respuesta.pagador_id || null,
      pagadorUsername: respuesta.pagador_username || null,
      monto: Number(respuesta.monto_por_persona) > 0 ? Number(respuesta.monto_por_persona) : null,
    },
    integrantes: (respuesta.integrantes || []).map((i) => ({
      userId: i.user_id,
      username: i.username || 'Jugador',
      rol: i.rol || 'jugador',
    })),
    filas: (respuesta.filas || []).map(normalizarFila),
  };
}

/**
 * Suma o resta en un campo, dentro de sus topes. Quien no asistió no suma
 * nada: el servidor lo guarda en cero igual.
 */
export function ajustarCampo(filas, userId, campo, delta) {
  if (!CAMPOS.includes(campo)) return filas;
  return filas.map((f) => {
    if (f.userId !== userId || !f.asistio) return f;
    const valor = Math.min(TOPES_NOMINA[campo], Math.max(0, f[campo] + delta));
    return valor === f[campo] ? f : { ...f, [campo]: valor };
  });
}

/**
 * Marca o desmarca la asistencia. Desmarcarla deja en cero lo que tenía y
 * le quita el MVP: es lo que el servidor guardaría.
 */
export function alternarAsistencia(filas, userId) {
  // Alguien recién sumado que no fue, simplemente no va.
  const recien = filas.find((f) => f.userId === userId);
  if (recien?.agregado && recien.asistio) return filas.filter((f) => f.userId !== userId);
  return filas.map((f) => {
    if (f.userId !== userId) return f;
    if (f.asistio) {
      return { ...f, asistio: false, goles: 0, asistencias: 0, amarillas: 0, rojas: 0, mvp: false, pago: null };
    }
    return { ...f, asistio: true };
  });
}

/** Quienes son del club y no están en la nómina: jugaron sin inscribirse. */
export function integrantesPorSumar(integrantes = [], filas = []) {
  const estan = new Set(filas.map((f) => f.userId));
  return integrantes.filter((i) => !estan.has(i.userId));
}

/** Suma a un integrante como que asistió. */
export function sumarIntegrante(filas, integrante) {
  if (!integrante?.userId || filas.some((f) => f.userId === integrante.userId)) return filas;
  return [...filas, { ...normalizarFila({ userId: integrante.userId, username: integrante.username }), agregado: true }];
}

/**
 * Quién puede figurar como el que pagó: los integrantes y, si ya no lo es,
 * quien estaba guardado. Salir del club no borra lo que le deben.
 */
export function opcionesDePagador(nomina) {
  const lista = nomina?.integrantes || [];
  const { pagadorId, pagadorUsername } = nomina?.cobro || {};
  if (!pagadorId || lista.some((i) => i.userId === pagadorId)) return lista;
  return [...lista, { userId: pagadorId, username: `${pagadorUsername || 'Jugador'} (ya no está)`, rol: 'jugador' }];
}

/**
 * Los goles o asistencias anotados pasan del marcador confirmado, o `null`.
 * Menos sí se puede: hay autogoles.
 */
export function excesoSobreElMarcador(filas, golesAFavor) {
  if (golesAFavor === null || golesAFavor === undefined) return null;
  const suma = (campo) => filas.reduce((s, f) => s + (f.asistio ? f[campo] : 0), 0);
  if (suma('goles') > golesAFavor) return `Los goles de los jugadores suman ${suma('goles')} y el club hizo ${golesAFavor}.`;
  if (suma('asistencias') > golesAFavor) return `Hay ${suma('asistencias')} asistencias y el club hizo ${golesAFavor} ${golesAFavor === 1 ? 'gol' : 'goles'}.`;
  return null;
}

/** Un MVP por partido: marcar a uno desmarca al anterior; tocarlo otra vez lo quita. */
export function alternarMvp(filas, userId) {
  const objetivo = filas.find((f) => f.userId === userId);
  if (!objetivo || !objetivo.asistio) return filas;
  const quitar = objetivo.mvp;
  return filas.map((f) => {
    if (f.userId === userId) return { ...f, mvp: !quitar };
    return f.mvp ? { ...f, mvp: false } : f;
  });
}

// ── Cobro (migración 210) ────────────────────────────────────────────

/** Tope del monto por persona: el CHECK de `club_nominas` (210). */
export const MONTO_MAXIMO = 200000;

/**
 * ¿A esta fila le corresponde «pagó / debe»? Sólo si alguien puso la plata,
 * la persona asistió y no es quien la puso. Es la misma regla con la que
 * el servidor deja en null lo demás.
 */
export function aplicaPago(fila, pagadorId) {
  return Boolean(pagadorId) && fila.asistio && fila.userId !== pagadorId;
}

/** El estado que se muestra: sin marcar todavía cuenta como «debe». */
export function pagoDeFila(fila, pagadorId) {
  if (!aplicaPago(fila, pagadorId)) return null;
  return fila.pago === 'pagado' ? 'pagado' : 'debe';
}

/** Tocar el chip: «debe» pasa a «pagó» y al revés. */
export function alternarPago(filas, userId, pagadorId) {
  return filas.map((f) => {
    if (f.userId !== userId || !aplicaPago(f, pagadorId)) return f;
    return { ...f, pago: pagoDeFila(f, pagadorId) === 'pagado' ? 'debe' : 'pagado' };
  });
}

/** Lo que se le manda a `guardar_nomina_final()`. */
export function filasParaGuardar(filas, pagadorId = null) {
  return filas.map((f) => ({
    user_id: f.userId,
    asistio: f.asistio,
    goles: f.asistio ? f.goles : 0,
    asistencias: f.asistio ? f.asistencias : 0,
    amarillas: f.asistio ? f.amarillas : 0,
    rojas: f.asistio ? f.rojas : 0,
    mvp: f.asistio && f.mvp,
    pago: pagoDeFila(f, pagadorId),
  }));
}

/** El `p_cobro` de `guardar_nomina_final()`. */
export function cobroParaGuardar(cobro) {
  if (!cobro?.pagadorId) return { pagador_id: null };
  return { pagador_id: cobro.pagadorId, monto_por_persona: Math.round(Number(cobro.monto)) };
}

/** Lo que el servidor rechazaría del cobro, o `null`. */
export function validarCobro(cobro) {
  if (!cobro?.pagadorId) return null;
  const monto = Number(cobro.monto);
  if (!Number.isFinite(monto) || monto < 1) return 'Escribe cuánto le debe cada uno a quien pagó por todos.';
  if (monto > MONTO_MAXIMO) return `El monto por persona no puede pasar de ${pesos(MONTO_MAXIMO)}.`;
  return null;
}

/** «$8.000», con punto de miles, sin depender del motor de Intl. */
export function pesos(monto) {
  const n = Math.round(Number(monto) || 0);
  return '$' + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Sólo los dígitos de lo que se escribe en el campo del monto. */
export function montoDesdeTexto(texto) {
  const digitos = String(texto ?? '').replace(/\D/g, '').slice(0, 7);
  return digitos ? Number(digitos) : null;
}

/** «Deben 3 · $12.000» para el pie del cobro, o `null` sin cobro. */
export function resumenCobro(filas, cobro) {
  if (!cobro?.pagadorId) return null;
  const deben = filas.filter((f) => pagoDeFila(f, cobro.pagadorId) === 'debe').length;
  if (deben === 0) return 'Todos pagaron';
  const total = deben * (Number(cobro.monto) || 0);
  return `${deben} ${deben === 1 ? 'debe' : 'deben'} · ${pesos(total)}`;
}

// ── Cobros del club: «Te deben» y «Debes» ───────────────────────────

/** La respuesta de `cobros_club()` lista para dibujar. */
export function normalizarCobros(respuesta) {
  if (!respuesta) return { premium: false, teDeben: [], debes: [] };
  const persona = (p) => ({
    userId: p.user_id,
    username: p.username || 'Jugador',
    total: entero(p.total),
    partidos: entero(p.partidos),
    ultimoRecordatorioAt: p.ultimo_recordatorio_at || null,
    detalle: (p.detalle || []).map((d) => ({
      matchId: d.match_id,
      hora: d.hora || null,
      rivalNombre: d.rival_nombre || 'Rival',
      monto: entero(d.monto),
    })),
  });
  // Sin Premium no hay «Te deben», pero lo que uno debe sí llega (225).
  if (respuesta.premium !== true) {
    return { premium: false, teDeben: [], debes: (respuesta.debes || []).map(persona) };
  }
  return {
    premium: true,
    teDeben: (respuesta.te_deben || []).map(persona),
    debes: (respuesta.debes || []).map(persona),
  };
}

/** «$8.000 (2 partidos)». */
export function textoDeuda(p) {
  return `${pesos(p.total)} (${p.partidos} ${p.partidos === 1 ? 'partido' : 'partidos'})`;
}

/** Horas que faltan para poder volver a recordar (tope de 12 h), o 0. */
export function horasParaRecordar(ultimoRecordatorioAt, ahora = Date.now()) {
  if (!ultimoRecordatorioAt) return 0;
  const t = new Date(ultimoRecordatorioAt).getTime();
  if (Number.isNaN(t)) return 0;
  const faltan = t + 12 * 3600 * 1000 - ahora;
  // Acotado a 12: recién mandado, el reloj del teléfono puede ir unos
  // milisegundos detrás del servidor y «12 h y un poco» redondeaba a 13.
  return faltan > 0 ? Math.min(12, Math.ceil(faltan / 3600000)) : 0;
}

/**
 * Errores que el servidor rechazaría, dichos como los leería el capitán.
 * Devuelve `null` si la nómina se puede mandar.
 */
export function validarNomina(filas, golesAFavor = null) {
  if (!filas.length) return 'No hay jugadores en la nómina.';
  if (!filas.some((f) => f.asistio)) return 'Marca al menos a un jugador que asistió.';
  if (filas.filter((f) => f.mvp).length > 1) return 'Sólo puede haber un MVP por partido.';
  if (filas.some((f) => f.mvp && !f.asistio)) return 'El MVP tiene que haber asistido.';
  return excesoSobreElMarcador(filas, golesAFavor);
}

/** «12 asistieron · 7 goles · MVP: pedro» para el pie de la nómina. */
export function resumenNomina(filas) {
  const asistieron = filas.filter((f) => f.asistio).length;
  const goles = filas.reduce((s, f) => s + (f.asistio ? f.goles : 0), 0);
  const mvp = filas.find((f) => f.mvp);
  const partes = [
    `${asistieron} ${asistieron === 1 ? 'asistió' : 'asistieron'}`,
    `${goles} ${goles === 1 ? 'gol' : 'goles'}`,
  ];
  if (mvp) partes.push(`MVP: ${mvp.username}`);
  return partes.join(' · ');
}

// ── Estadísticas ─────────────────────────────────────────────────────

const partidoDeLaApp = (p) => ({
  matchId: p.match_id,
  hora: p.hora || null,
  rivalNombre: p.rival_nombre || 'Rival',
  golesAFavor: p.goles_a_favor ?? null,
  golesEnContra: p.goles_en_contra ?? null,
  nomina: p.nomina || 'pendiente',
});

const partidoDeAfuera = (p) => ({
  id: p.id,
  jugadoEl: p.jugado_el ? String(p.jugado_el).slice(0, 10) : null,
  rivalNombre: p.rival_nombre || 'Rival',
  golesAFavor: entero(p.goles_a_favor),
  golesEnContra: entero(p.goles_en_contra),
  lugar: p.lugar || null,
  creadoPor: p.creado_por_username || null,
  jugadores: entero(p.jugadores),
});

/** Suma un tramo de `partidos_de_estadisticas()` a lo que ya se ve, sin repetir. */
export function sumarTramo(datos, fuera, tramo) {
  const [campo, clave, leer] = fuera ? ['externos', 'id', partidoDeAfuera] : ['partidos', 'matchId', partidoDeLaApp];
  const vistos = new Set(datos[campo].map((p) => p[clave]));
  return { ...datos, [campo]: [...datos[campo], ...(tramo || []).map(leer).filter((p) => !vistos.has(p[clave]))] };
}

/** La respuesta de `estadisticas_club_premium()` lista para dibujar. */
export function normalizarEstadisticas(respuesta) {
  if (!respuesta || respuesta.premium !== true) {
    return { premium: false, puedeEditar: respuesta?.puede_editar === true, jugadores: [], partidos: [], externos: [] };
  }
  return {
    premium: true,
    puedeEditar: respuesta.puede_editar === true,
    jugadores: (respuesta.jugadores || []).map((j) => ({
      userId: j.user_id,
      username: j.username || 'Jugador',
      fotoUrl: j.foto_url || null,
      partidos: entero(j.partidos),
      convocados: entero(j.convocados),
      goles: entero(j.goles),
      asistencias: entero(j.asistencias),
      amarillas: entero(j.amarillas),
      rojas: entero(j.rojas),
      mvps: entero(j.mvps),
      // 218: lo de partidos fuera de la app, siempre aparte. Los campos de
      // arriba son sólo lo jugado en la app.
      externos: {
        partidos: entero(j.ext_partidos),
        goles: entero(j.ext_goles),
        asistencias: entero(j.ext_asistencias),
        amarillas: entero(j.ext_amarillas),
        rojas: entero(j.ext_rojas),
        mvps: entero(j.ext_mvps),
      },
    })),
    partidos: (respuesta.partidos || []).map(partidoDeLaApp),
    partidosTotal: entero(respuesta.partidos_total),
    // 211: racha actual de victorias y logros obtenidos.
    racha: entero(respuesta.racha),
    logros: (respuesta.logros || []).map((l) => ({ codigo: l.codigo, obtenidoAt: l.obtenido_at || null })),
    // 218: partidos registrados fuera de la app (no suman al registro público).
    externos: (respuesta.externos || []).map(partidoDeAfuera),
    externosTotal: entero(respuesta.externos_total),
  };
}

/**
 * Los líderes del club: goleador, asistidor, más MVP y más presente. Un
 * empate en el primer lugar se muestra como empate, no se elige a uno al
 * azar; y con todos en cero no hay líder.
 */
export function lideresDelClub(jugadores) {
  const lider = (campo) => {
    const maximo = Math.max(0, ...jugadores.map((j) => j[campo]));
    if (maximo === 0) return null;
    const empatados = jugadores.filter((j) => j[campo] === maximo);
    return { valor: maximo, nombres: empatados.map((j) => j.username) };
  };
  return {
    goleador: lider('goles'),
    asistidor: lider('asistencias'),
    mvp: lider('mvps'),
    presente: lider('partidos'),
  };
}

/** «pedro» o «pedro y juan» o «pedro, juan y 2 más». */
export function nombresDeLider(lider) {
  if (!lider) return '';
  const n = lider.nombres;
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} y ${n[1]}`;
  return `${n[0]}, ${n[1]} y ${n.length - 2} más`;
}

/** Ranking por un campo, sin los que están en cero. */
export function rankingPor(jugadores, campo) {
  return jugadores
    .filter((j) => j[campo] > 0)
    .sort((a, b) => b[campo] - a[campo] || a.username.localeCompare(b.username, 'es'));
}

/** Rótulo y tono del estado de la nómina de un partido. */
export function estadoNomina(nomina) {
  if (nomina === 'cerrada') return { label: 'Nómina cerrada', tono: 'ok' };
  if (nomina === 'borrador') return { label: 'Nómina sin cerrar', tono: 'aviso' };
  return { label: 'Sin nómina', tono: 'pendiente' };
}

/** «Ganamos 5-3», «Empatamos 2-2», «Perdimos 1-4» o `null` sin marcador. */
export function textoMarcador(golesAFavor, golesEnContra) {
  if (golesAFavor == null || golesEnContra == null) return null;
  const verbo =
    golesAFavor > golesEnContra ? 'Ganamos' : golesAFavor < golesEnContra ? 'Perdimos' : 'Empatamos';
  return `${verbo} ${golesAFavor}-${golesEnContra}`;
}

/**
 * «sáb 29 nov» con la hora del dispositivo, como `formatHora()` del
 * historial. `null` si la fecha no sirve.
 */
export function fechaPartido(hora) {
  if (!hora) return null;
  const d = new Date(hora);
  if (Number.isNaN(d.getTime())) return null;
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  return `${dias[d.getDay()]} ${d.getDate()} ${meses[d.getMonth()]}`;
}

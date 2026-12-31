const test = require('node:test');
const assert = require('node:assert/strict');

const {
  accionesDeReserva, comoReserva, comoRetomarPago, puedeRetomarPago, enlaceDeMapa, etiquetaDeEstado, lineaDePrecio,
  estaCerrada, pendientesDeArmar, separaReservas, soloMiraElDesafio, solicitudDeCancelacion, textoDeCancelacion, textoTrasCancelar,
} = require('../misReservas.js');

const AHORA = new Date('2026-09-14T18:00:00Z');
const r = (extra) => ({
  id: extra.id || 'x', estado: 'confirmada', soyOrganizador: true,
  medioPago: 'tarjeta', puedeCancelar: true,
  puedoCancelar: (extra.puedeCancelar ?? true) && (extra.soyOrganizador ?? true), ...extra,
});

test('«próxima» es que todavía va a pasar, no solo que la fecha sea futura', () => {
  // Una cancelada del sábado que viene no es una próxima: no hay que ir, y
  // ponerla ahí haría que alguien cuente con una cancha que no tiene.
  const lista = [
    r({ id: 'futura-viva', inicio: '2026-09-20T18:00:00Z', estado: 'confirmada' }),
    r({ id: 'futura-cancelada', inicio: '2026-09-21T18:00:00Z', estado: 'cancelada' }),
    r({ id: 'pasada', inicio: '2026-09-10T18:00:00Z', estado: 'confirmada' }),
  ];
  const { proximas, historial } = separaReservas(lista, AHORA);
  assert.deepEqual(proximas.map((x) => x.id), ['futura-viva']);
  assert.deepEqual(historial.map((x) => x.id), ['futura-cancelada', 'pasada']);
});

test('las próximas van de la más cercana; el historial, de la más reciente', () => {
  const lista = [
    r({ id: 'lejana', inicio: '2026-09-30T18:00:00Z' }),
    r({ id: 'cercana', inicio: '2026-09-15T18:00:00Z' }),
    r({ id: 'vieja', inicio: '2026-08-01T18:00:00Z', estado: 'cancelada' }),
    r({ id: 'menos-vieja', inicio: '2026-09-01T18:00:00Z', estado: 'cancelada' }),
  ];
  const { proximas, historial } = separaReservas(lista, AHORA);
  assert.deepEqual(proximas.map((x) => x.id), ['cercana', 'lejana']);
  assert.deepEqual(historial.map((x) => x.id), ['menos-vieja', 'vieja']);
});

test('una reserva sin fecha usable no se cuela entre las próximas', () => {
  const { proximas, historial } = separaReservas([r({ id: 'rota', inicio: null })], AHORA);
  assert.equal(proximas.length, 0);
  assert.equal(historial.length, 1);
});

test('lista vacía o con huecos no revienta', () => {
  assert.deepEqual(separaReservas([], AHORA), { proximas: [], historial: [] });
  assert.deepEqual(separaReservas([null, undefined], AHORA), { proximas: [], historial: [] });
  assert.deepEqual(separaReservas(undefined, AHORA), { proximas: [], historial: [] });
});

test('«procesando» se le muestra al jugador como «Falta pagar»', () => {
  // Nadie sabe qué es «procesando». Lo que hay que saber es que la hora NO
  // es suya hasta que pague.
  assert.equal(etiquetaDeEstado({ estado: 'procesando' }).texto, 'Falta pagar');
  assert.equal(etiquetaDeEstado({ estado: 'confirmada' }).texto, 'Confirmada');
  assert.equal(etiquetaDeEstado({ estado: 'rechazada' }).tono, 'red');
  assert.equal(etiquetaDeEstado({ estado: 'inventado' }).texto, 'inventado');
  assert.equal(etiquetaDeEstado(null).texto, '—');
});

test('a un invitado no se le ofrece pagar ni cancelar el partido de otro', () => {
  const invitado = r({ estado: 'procesando', soyOrganizador: false });
  assert.deepEqual(accionesDeReserva(invitado), []);
});

test('sin pagar se ofrece pagar y cancelar; confirmada, solo cancelar', () => {
  const sinPagar = accionesDeReserva(r({ estado: 'procesando', medioPago: 'balance', modalidad: 'completa' }));
  assert.deepEqual(sinPagar.map((a) => a.clave), ['pagar', 'cancelar']);
  const confirmada = accionesDeReserva(r({ estado: 'confirmada' }));
  assert.deepEqual(confirmada.map((a) => a.clave), ['cancelar']);
});

test('fuera de la ventana no se ofrece cancelar', () => {
  assert.deepEqual(accionesDeReserva(r({ estado: 'confirmada', puedeCancelar: false })), []);
});

test('una completa por saldo abandonada ofrece retomar el pago (migración 222)', () => {
  // Era la reserva huérfana: «armando», por saldo, y sólo «Cancelar».
  const huerfana = accionesDeReserva(r({ estado: 'armando', medioPago: 'balance', modalidad: 'completa' }));
  assert.deepEqual(huerfana.map((a) => a.clave), ['pagar', 'cancelar']);
});

test('una vieja con tarjeta o una dividida no ofrecen «Continuar al pago»', () => {
  // El servidor ya no cobra con tarjeta directa: ofrecerlo sería un botón muerto.
  const vieja = accionesDeReserva(r({ estado: 'armando', medioPago: 'tarjeta', modalidad: 'completa' }));
  assert.deepEqual(vieja.map((a) => a.clave), ['cancelar']);
  const dividida = accionesDeReserva(r({ estado: 'armando', medioPago: 'balance', modalidad: 'jugadores', cupos: 4 }));
  assert.ok(!dividida.some((a) => a.clave === 'pagar'));
});

test('retomar el pago: con saldo si alcanza, si no (o si no se sabe) con tarjeta', () => {
  const base = r({ estado: 'armando', medioPago: 'balance', modalidad: 'completa', totalJugador: 20000 });
  assert.deepEqual(comoRetomarPago(base, 25000), { medio: 'saldo', monto: 20000 });
  assert.deepEqual(comoRetomarPago(base, 20000), { medio: 'saldo', monto: 20000 });
  assert.deepEqual(comoRetomarPago(base, 5000), { medio: 'tarjeta', monto: 20000 });
  // `null` (no se pudo leer) NO es «cero alcanza»: se va por la tarjeta y el
  // servidor recalcula.
  assert.deepEqual(comoRetomarPago(base, null), { medio: 'tarjeta', monto: 20000 });
  assert.equal(comoRetomarPago({ ...base, soyOrganizador: false }, 25000), null);
  assert.equal(comoRetomarPago({ ...base, estado: 'confirmada' }, 25000), null);
  assert.equal(puedeRetomarPago(null), false);
});

test('el texto de cancelación dice la regla entera cuando ya se cerró', () => {
  // Es donde alguien reclama, así que no puede quedar en «no se puede».
  const cerrada = textoDeCancelacion(r({ estado: 'confirmada', puedeCancelar: false }));
  assert.match(cerrada, /12 horas/);
  const abierta = textoDeCancelacion(r({ estado: 'confirmada', puedeCancelar: true }));
  assert.match(abierta, /devolución/);
  const sinPagar = textoDeCancelacion(r({ estado: 'procesando', puedeCancelar: true }));
  assert.match(sinPagar, /no pagas/i);
  assert.equal(textoDeCancelacion(r({ estado: 'cancelada', puedeCancelar: false })), null);
});

test('el enlace del mapa usa las coordenadas y, si no hay, la dirección', () => {
  assert.match(enlaceDeMapa({ latitud: -33.5, longitud: -70.7 }, 'android'), /google\.com\/maps\/dir\/.*destination=-33\.5,-70\.7/);
  const porTexto = enlaceDeMapa({ complejoNombre: 'Cancha Norte', direccion: 'Calle 1', comuna: 'Maipú' }, 'android');
  assert.match(porTexto, /Cancha%20Norte/);
  assert.equal(enlaceDeMapa({}, 'android'), null);
  assert.equal(enlaceDeMapa(null, 'android'), null);
});

test('en iPhone, Mis reservas abre Apple Maps, como la ficha del recinto', () => {
  assert.match(
    enlaceDeMapa({ latitud: -33.5, longitud: -70.7, complejoNombre: 'Cancha Norte' }, 'ios'),
    /^https:\/\/maps\.apple\.com\/\?daddr=-33\.5,-70\.7&q=Cancha%20Norte$/
  );
});

test('la fila del servidor se traduce sin perder nada importante', () => {
  const fila = comoReserva({
    id: 'a', fecha: '2026-09-20', hora_inicio: '19:00:00', hora_fin: '20:00:00',
    inicio: '2026-09-20T23:00:00Z', estado: 'confirmada', modalidad: 'completa',
    medio_pago: 'tarjeta', precio_total: 18000, soy_organizador: true,
    cancha_nombre: 'Cancha 1', complejo_nombre: 'Norte', complejo_direccion: 'Calle 1',
    pago_estado: 'pagado', cobros: [{ nombre: 'Petos', precio: 2000 }],
    puede_cancelar: true, cancelacion_hasta: '2026-09-20T11:00:00Z',
  });
  assert.equal(fila.horaInicio, '19:00');
  assert.equal(fila.horaFin, '20:00');
  assert.equal(fila.soyOrganizador, true);
  assert.equal(fila.pagoEstado, 'pagado');
  assert.deepEqual(fila.cobros, [{ nombre: 'Petos', precio: 2000 }]);
  assert.equal(comoReserva(null), null);
  // Sin cobros, una lista vacía y no `undefined`: la pantalla la recorre.
  assert.deepEqual(comoReserva({ id: 'b' }).cobros, []);
});

/* ── Reservas divididas (migración 90) ─────────────────────────── */

const dividida = (extra) => ({
  id: 'd1', estado: 'armando', soyOrganizador: true, medioPago: 'balance',
  puedeCancelar: true, puedoCancelar: (extra?.puedeCancelar ?? true) && (extra?.soyOrganizador ?? true),
  cupos: 3, listos: 1, miEstado: 'aceptado', ...extra,
});

test('en una dividida la insignia muestra el avance, no la palabra', () => {
  // «Armando el grupo» no dice si falta uno o faltan cinco. «1 de 3» sí, y es
  // lo único que la persona quiere saber de un vistazo en la lista.
  assert.equal(etiquetaDeEstado(dividida()).texto, '1 de 3');
  assert.equal(etiquetaDeEstado(dividida({ listos: 3 })).texto, '3 de 3');
  // Una reserva normal en 'armando' no tiene avance que mostrar.
  assert.equal(etiquetaDeEstado(dividida({ cupos: 1 })).texto, 'Armando el grupo');
  // Y una ya confirmada muestra su estado, no el conteo.
  assert.equal(etiquetaDeEstado(dividida({ estado: 'confirmada' })).texto, 'Confirmada');
});

test('EL INVITADO TAMBIÉN ENTRA AL GRUPO, aunque no organice', () => {
  // Es la única acción que no es del organizador. Sin ella el invitado ve la
  // reserva en su lista y no tiene por dónde poner su parte: el flujo entero
  // se corta ahí.
  const inv = dividida({ soyOrganizador: false, miEstado: 'pendiente' });
  const claves = accionesDeReserva(inv).map((a) => a.clave);
  assert.deepEqual(claves, ['grupo']);
  assert.equal(accionesDeReserva(inv)[0].label, 'Poner mi parte');
  // Y al que ya puso lo suyo se le ofrece mirar, no pagar de nuevo.
  assert.equal(accionesDeReserva(dividida({ soyOrganizador: false }))[0].label, 'Ver el grupo');
});

test('al organizador de una dividida se le ofrece el grupo y cancelar', () => {
  const claves = accionesDeReserva(dividida()).map((a) => a.clave);
  assert.deepEqual(claves, ['grupo', 'cancelar']);
});

test('UNA DIVIDIDA CONFIRMADA SIGUE DEJANDO VER EL GRUPO', () => {
  // La primera versión las dejaba fuera —«ya no hay nada que armar»— y era
  // mirar el botón en vez de mirar para qué sirve: después de confirmar es
  // justo cuando uno quiere ver quiénes van, y para un invitado es la única
  // forma de saber con quién juega. Salió probándolo en el teléfono.
  assert.deepEqual(
    accionesDeReserva(dividida({ estado: 'confirmada' })).map((a) => a.clave),
    ['grupo', 'cancelar'],
  );
  assert.deepEqual(
    accionesDeReserva(dividida({ estado: 'confirmada', soyOrganizador: false })).map((a) => a.clave),
    ['grupo'],
  );
  // Una muerta no: ahí ya no hay partido que mirar.
  for (const estado of ['cancelada', 'vencida', 'rechazada']) {
    assert.deepEqual(accionesDeReserva(dividida({ estado, puedeCancelar: false })), [], estado);
  }
});

test('EN UNA DIVIDIDA EL NÚMERO GRANDE ES LO QUE PAGA QUIEN MIRA', () => {
  // La tarjeta decía «Total del partido $18.000» a alguien a quien le
  // cobraron $9.000: el único número que esa persona puede comprobar contra
  // su saldo aparecía mal.
  const p = lineaDePrecio(dividida({ cupos: 2, cuota: 9000, precioTotal: 18000 }));
  assert.equal(p.etiqueta, 'Tu parte');
  assert.equal(p.monto, 9000);
  assert.equal(p.total, 18000);
  assert.equal(p.cupos, 2);
});

test('sin cuota guardada se calcula igual que el servidor', () => {
  // 'capitanes' no guarda `cuota`: es la mitad, redondeada hacia arriba.
  const p = lineaDePrecio(dividida({ cupos: 2, cuota: null, precioTotal: 18001 }));
  assert.equal(p.monto, 9001);
});

test('el número del jugador incluye el cargo por servicio (total_jugador)', () => {
  const normal = lineaDePrecio(dividida({ cupos: 1, cuota: null, precioTotal: 20000, totalJugador: 21000 }));
  assert.equal(normal.monto, 21000);
  const grupo = lineaDePrecio(dividida({ cupos: 3, cuota: 7000, precioTotal: 20000, totalJugador: 21000 }));
  assert.equal(grupo.monto, 7000);
  assert.equal(grupo.total, 21000);
  const sinCuota = lineaDePrecio(dividida({ cupos: 2, cuota: null, precioTotal: 20001, totalJugador: 21001 }));
  assert.equal(sinCuota.monto, 10501);
});

test('comoReserva trae el cargo y el total del jugador', () => {
  const f = comoReserva({ id: 'a', precio_total: 20000, cargo_servicio: 1000, total_jugador: 21000 });
  assert.equal(f.cargoServicio, 1000);
  assert.equal(f.totalJugador, 21000);
});

test('una reserva normal muestra el total, como siempre', () => {
  const mio = lineaDePrecio(dividida({ cupos: 1, cuota: null, precioTotal: 18000 }));
  assert.equal(mio.etiqueta, 'Total');
  assert.equal(mio.monto, 18000);
  assert.equal(mio.total, null);
  const ajeno = lineaDePrecio(dividida({ cupos: 1, cuota: null, soyOrganizador: false }));
  assert.equal(ajeno.etiqueta, 'Total del partido');
});

test('una reserva normal no cambió: el invitado sigue sin acciones', () => {
  assert.deepEqual(accionesDeReserva(r({ soyOrganizador: false })), []);
});

/* ── La cancelación de un desafío (migración 101) ───────────────── */

const desafio = (extra) => ({
  id: 'd', estado: 'confirmada', soyOrganizador: false, medioPago: 'balance',
  puedeCancelar: true, cupos: 2, listos: 2, esDesafioClub: true,
  cancelacionEstado: 'ninguna', puedoResponderCancelacion: false, ...extra,
});

test('LA SOLICITUD SOLO LE APARECE AL CLUB QUE NO LA PIDIÓ', () => {
  // Era un callejón sin salida: se pedía, llegaba el aviso, y no había
  // ninguna pantalla para aceptar o rechazar. Una reserva confirmada quedaba
  // cobrada y sin forma de cancelarse.
  assert.equal(solicitudDeCancelacion(desafio()), null);
  assert.equal(solicitudDeCancelacion(desafio({ cancelacionEstado: 'solicitada' })), null);

  const mia = solicitudDeCancelacion(desafio({
    cancelacionEstado: 'solicitada', puedoResponderCancelacion: true,
  }));
  assert.equal(mia.titulo, 'El otro club quiere cancelar');
  assert.match(mia.texto, /se les devuelve a los dos capitanes/);
});

test('el texto cambia si todavía no se cobró nada', () => {
  // Hablar de devoluciones cuando nadie puso plata asusta sin motivo.
  const armando = solicitudDeCancelacion(desafio({
    estado: 'armando', listos: 0, cancelacionEstado: 'solicitada', puedoResponderCancelacion: true,
  }));
  assert.match(armando.texto, /Todavía no se le cobró nada/);

  // Con el cobro al unirse (214) puede estar «armando» y ya haber dinero puesto.
  const conUnaParte = solicitudDeCancelacion(desafio({
    estado: 'armando', listos: 1, cancelacionEstado: 'solicitada', puedoResponderCancelacion: true,
  }));
  assert.match(conUnaParte.texto, /vuelve a su saldo/);
});

test('a quien pidió se le dice que espere, no la regla de las 12 horas', () => {
  assert.equal(
    textoDeCancelacion(desafio({ cancelacionEstado: 'solicitada' })),
    'Pediste cancelar: falta que el otro club responda.',
  );
  // Y al que le toca responder no se le repite: ya tiene la tarjeta arriba.
  assert.equal(
    textoDeCancelacion(desafio({ cancelacionEstado: 'solicitada', puedoResponderCancelacion: true })),
    null,
  );
});

test('un rechazo se cuenta, no se traga', () => {
  // Sin esto, quien pidió cancelar no se entera nunca de que le dijeron que no.
  assert.match(
    textoDeCancelacion(desafio({ cancelacionEstado: 'rechazada' })),
    /No hubo acuerdo para cancelar/,
  );
});

test('una reserva normal sigue con el texto de siempre', () => {
  assert.match(textoDeCancelacion(r({ estado: 'confirmada', puedeCancelar: true })),
    /hasta 12 horas antes/);
});

test('el tipo de cancha se lee como persona: «Fútbol 7», no «futbol_7»', () => {
  // Encontrado en «Mis reservas» con una reserva real (2026-11-27): la
  // tarjeta decía «Cancha 2 · Techada · futbol_7».
  assert.equal(comoReserva({ id: 'c', cancha_tipo: 'futbol_7' }).canchaTipo, 'Fútbol 7');
  assert.equal(comoReserva({ id: 'd' }).canchaTipo, null);
});

/* ── #124: la solicitud de cancelación vence 12 horas antes ─────── */

test('la solicitud de cancelación vence 12 horas antes del partido', () => {
  const ahora = new Date('2026-09-14T18:00:00Z');
  const pedida = (extra) => desafio({ cancelacionEstado: 'solicitada', puedoResponderCancelacion: true, ...extra });
  // Faltan 13 horas: todavía se puede responder. Faltan 11, o ya se jugó: no.
  assert.ok(solicitudDeCancelacion(pedida({ inicio: '2026-09-15T07:00:00Z' }), ahora));
  assert.equal(solicitudDeCancelacion(pedida({ inicio: '2026-09-15T05:00:00Z' }), ahora), null);
  assert.equal(solicitudDeCancelacion(pedida({ inicio: '2026-09-10T18:00:00Z' }), ahora), null);
  // Manda el plazo que calcula el servidor cuando viene.
  assert.equal(solicitudDeCancelacion(pedida({
    inicio: '2026-09-15T07:00:00Z', cancelacionHasta: '2026-09-14T17:00:00Z',
  }), ahora), null);
});

test('con la solicitud vencida no se sigue diciendo «falta que respondan»', () => {
  const ahora = new Date('2026-09-14T18:00:00Z');
  for (const puedoResponderCancelacion of [true, false]) {
    assert.match(textoDeCancelacion(desafio({
      cancelacionEstado: 'solicitada', puedoResponderCancelacion, inicio: '2026-09-15T05:00:00Z',
    }), ahora), /venció/);
  }
});

test('los botones de «Mis reservas» caben: la acción principal va en su propia fila', () => {
  const fuente = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../screens/MisReservasScreen.js'), 'utf8'
  );
  assert.match(fuente, /accionPrincipal: \{ flexBasis: '100%' \}/);
  assert.match(fuente, /acciones: \{[^}]*flexWrap: 'wrap'/);
});

test('al cancelar se dice dónde quedó el dinero', () => {
  assert.match(textoTrasCancelar(r({ modalidad: 'jugadores', listos: 2 })), /cada uno ya volvió a su saldo/);
  assert.match(textoTrasCancelar(r({ modalidad: 'jugadores', listos: 1, estado: 'armando' })), /cada uno/);
  assert.match(textoTrasCancelar(r({ modalidad: 'completa' })), /volvió a tu saldo/);
  assert.match(textoTrasCancelar(r({ modalidad: 'completa', estado: 'procesando' })), /No se cobró nada/);
});

test('una reserva cancelada no ofrece cómo llegar', () => {
  for (const estado of ['cancelada', 'rechazada', 'vencida']) assert.equal(estaCerrada({ estado }), true);
  for (const estado of ['confirmada', 'armando', 'procesando']) assert.equal(estaCerrada({ estado }), false);
  assert.equal(estaCerrada(null), false);
});

/* ── Quién cancela y qué ve cada uno (281) ──────────────────────── */

test('un admin del otro club ve «Cancelar» aunque no haya reservado', () => {
  const fila = { reserva_id: 'd', estado: 'confirmada', es_desafio_club: true, puede_cancelar: true, soy_organizador: false };
  const claves = (extra) => accionesDeReserva(comoReserva({ ...fila, ...extra })).map((a) => a.clave);
  assert.ok(claves({ puedo_cancelar: true }).includes('cancelar'));
  assert.ok(!claves({ puedo_cancelar: false }).includes('cancelar'));
  assert.ok(!claves({}).includes('cancelar'), 'sin la columna, sólo quien organiza');
  assert.ok(claves({ soy_organizador: true }).includes('cancelar'));
});

test('a quien no puede cancelar no se le dice que puede', () => {
  const t = textoDeCancelacion(desafio({ puedoCancelar: false }));
  assert.doesNotMatch(t, /^Puedes cancelar/);
  assert.match(t, /administradores de los clubes/);
});

test('el admin que no es capitán mira la cancha del desafío, sin parte ni grupo', () => {
  const d = desafio({
    estado: 'armando', miEstado: null, puedoCancelar: true, cupos: 2, listos: 1, cuota: 9000, totalJugador: 18000,
    inicio: '2026-09-20T18:00:00Z',
  });
  assert.equal(soloMiraElDesafio(d), true);
  assert.doesNotMatch(textoDeCancelacion(d, AHORA), /pagues|no pagas/);
  assert.deepEqual(accionesDeReserva(d).map((a) => a.clave), ['cancelar']);
  assert.deepEqual([lineaDePrecio(d).etiqueta, lineaDePrecio(d).monto], ['Cancha del desafío de tu club', 18000]);
  assert.deepEqual(pendientesDeArmar([d], AHORA), []);
  assert.equal(pendientesDeArmar([{ ...d, miEstado: 'pendiente' }], AHORA).length, 1);
});

test('una reserva que rechacé no cuenta como mía, salvo que me toque decidir', () => {
  const base = { inicio: '2026-09-20T18:00:00Z', soyOrganizador: false, miEstado: 'rechazado' };
  const total = (x) => { const s = separaReservas([r({ ...base, ...x })], AHORA); return s.proximas.length + s.historial.length; };
  assert.equal(total({}), 0);
  assert.equal(total({ puedoResponderCancelacion: true }), 1);
  assert.equal(total({ miEstado: 'aceptado' }), 1);
});

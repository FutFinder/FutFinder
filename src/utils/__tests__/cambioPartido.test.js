/**
 * Pruebas de la lógica pura de los cambios negociados del partido de clubes
 * (migración 46): qué se puede pedir, hasta cuándo, y cómo se lee en el chat.
 *
 * Estas reglas son un ESPEJO del servidor, no la autoridad. La autoridad son
 * `proponer_cambio_partido` y `responder_cambio_partido`, que las vuelven a
 * comprobar con el reloj de PostgreSQL. Acá viven para no ofrecer un botón que
 * el servidor va a rechazar, y para que el texto del hilo se arme sin meter
 * lógica dentro de un componente.
 *
 * Las fechas se construyen con hora LOCAL (`new Date(a, m, d, h, min)`) a
 * propósito: así las aserciones sobre «17:00» no dependen de la zona horaria
 * de la máquina que corre las pruebas.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  CAMPOS_NEGOCIABLES,
  MARGEN_CAMBIO_HORAS,
  puedePedirCambios,
  construirCampos,
  frasesDeCambios,
  textoCambioPropuesto,
  textoCambioRespondido,
  accionesDeCambio,
  filasDeComparacion,
  mensajeDeEspera,
  nombresDeLosClubes,
  partidoYaEmpezo,
} = require('../cambioPartido.js');

const AHORA = new Date(2026, 7, 15, 12, 0); // 15 de agosto de 2026, 12:00 local

/** Un partido de clubes vigente: sábado 15 a las 17:00, cancha en Providencia. */
function partidoBase() {
  return {
    hora: new Date(2026, 7, 15, 17, 0).toISOString(),
    precio_cuota: 5000,
    cancha: {
      cancha_nombre: 'Cancha Uno',
      direccion: 'Av. Providencia 100',
      comuna: 'Providencia',
      region: 'Región Metropolitana de Santiago',
      latitud: -33.42,
      longitud: -70.61,
    },
  };
}

function canchaNueva(extra = {}) {
  return {
    cancha_nombre: 'Cancha Dos',
    direccion: 'Av. Nueva 456',
    comuna: 'Ñuñoa',
    region: 'Región Metropolitana de Santiago',
    latitud: -33.4567,
    longitud: -70.6098,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// El plazo de 2 horas
// ---------------------------------------------------------------------------

test('los campos negociables son exactamente los tres que acepta el servidor', () => {
  assert.deepEqual(CAMPOS_NEGOCIABLES, ['hora', 'cancha', 'cuota']);
  assert.equal(MARGEN_CAMBIO_HORAS, 2);
});

test('se pueden pedir cambios con más de 2 horas de margen', () => {
  assert.equal(puedePedirCambios(new Date(2026, 7, 15, 17, 0).toISOString(), AHORA), true);
});

test('a exactamente 2 horas ya no se piden cambios: el borde queda cerrado', () => {
  assert.equal(puedePedirCambios(new Date(2026, 7, 15, 14, 0).toISOString(), AHORA), false);
});

test('a menos de 2 horas, y con el partido ya empezado, tampoco', () => {
  assert.equal(puedePedirCambios(new Date(2026, 7, 15, 13, 30).toISOString(), AHORA), false);
  assert.equal(puedePedirCambios(new Date(2026, 7, 15, 11, 0).toISOString(), AHORA), false);
});

test('sin hora o con una fecha ilegible se falla cerrado', () => {
  assert.equal(puedePedirCambios(null, AHORA), false);
  assert.equal(puedePedirCambios('mañana por la tarde', AHORA), false);
});

// ---------------------------------------------------------------------------
// construirCampos — sólo viaja lo que de verdad cambia
// ---------------------------------------------------------------------------

test('sólo viajan los campos que cambian, no el formulario entero', () => {
  const { campos, error } = construirCampos({
    partido: partidoBase(),
    hora: new Date(2026, 7, 15, 18, 0),
    cuota: 5000, // igual: no debe viajar
    ahora: AHORA,
  });

  assert.equal(error, null);
  assert.deepEqual(Object.keys(campos), ['hora']);
  assert.equal(campos.hora, new Date(2026, 7, 15, 18, 0).toISOString());
});

test('si no cambia nada, se explica en vez de mandar una solicitud vacía', () => {
  const { campos, error } = construirCampos({
    partido: partidoBase(),
    hora: new Date(2026, 7, 15, 17, 0),
    cuota: 5000,
    ahora: AHORA,
  });

  assert.equal(campos, null);
  assert.match(error, /al menos un dato/i);
});

test('una hora propuesta dentro de las 2 horas se rechaza antes de salir del teléfono', () => {
  const { campos, error } = construirCampos({
    partido: partidoBase(),
    hora: new Date(2026, 7, 15, 13, 0),
    ahora: AHORA,
  });

  assert.equal(campos, null);
  assert.match(error, /2 horas/);
});

test('la cuota tiene que ser un monto entero y no negativo', () => {
  for (const cuota of [-1, 1500.5, 'mil', NaN]) {
    const { campos, error } = construirCampos({ partido: partidoBase(), cuota, ahora: AHORA });
    assert.equal(campos, null, `la cuota ${cuota} no debería viajar`);
    assert.ok(error, `la cuota ${cuota} debería explicar el problema`);
  }
});

test('la cuota 0 es válida: un partido puede quedar sin cuota', () => {
  const { campos, error } = construirCampos({ partido: partidoBase(), cuota: 0, ahora: AHORA });
  assert.equal(error, null);
  assert.deepEqual(campos, { cuota: 0 });
});

test('una cancha sin punto en el mapa se rechaza, y un 0 no cuenta como coordenada', () => {
  // `Number(null)` es 0 en JavaScript: el guardia tiene que mirar la ausencia,
  // no sólo si el número es finito. Es el mismo agujero que la 43c cerró en el
  // servidor y que aquí publicaría el partido en medio del Atlántico.
  const sinPunto = construirCampos({
    partido: partidoBase(),
    cancha: canchaNueva({ latitud: null, longitud: null }),
    ahora: AHORA,
  });
  assert.equal(sinPunto.campos, null);
  assert.match(sinPunto.error, /mapa/i);

  const conCeros = construirCampos({
    partido: partidoBase(),
    cancha: canchaNueva({ latitud: 0, longitud: 0 }),
    ahora: AHORA,
  });
  assert.equal(conCeros.campos, null);
});

test('una cancha sin nombre, dirección, comuna o región se rechaza', () => {
  for (const clave of ['cancha_nombre', 'direccion', 'comuna', 'region']) {
    const { campos } = construirCampos({
      partido: partidoBase(),
      cancha: canchaNueva({ [clave]: '   ' }),
      ahora: AHORA,
    });
    assert.equal(campos, null, `una cancha sin ${clave} no debería viajar`);
  }
});

test('la cancha viaja completa, con los seis datos que el servidor exige', () => {
  const { campos, error } = construirCampos({
    partido: partidoBase(),
    cancha: canchaNueva(),
    ahora: AHORA,
  });

  assert.equal(error, null);
  assert.deepEqual(Object.keys(campos.cancha).sort(), [
    'cancha_nombre',
    'comuna',
    'direccion',
    'latitud',
    'longitud',
    'region',
  ]);
});

test('los tres campos pueden viajar juntos en una sola solicitud', () => {
  const { campos, error } = construirCampos({
    partido: partidoBase(),
    hora: new Date(2026, 7, 15, 18, 0),
    cancha: canchaNueva(),
    cuota: 8000,
    ahora: AHORA,
  });

  assert.equal(error, null);
  assert.deepEqual(Object.keys(campos).sort(), ['cancha', 'cuota', 'hora']);
});

// ---------------------------------------------------------------------------
// El texto del hilo — el enunciado del plan, palabra por palabra
// ---------------------------------------------------------------------------

const CAMBIO_HORA = {
  campo: 'hora',
  antes: new Date(2026, 7, 15, 17, 0).toISOString(),
  despues: new Date(2026, 7, 15, 18, 0).toISOString(),
};

test('«Club A propone cambiar la hora de 17:00 a 18:00»', () => {
  const texto = textoCambioPropuesto({
    club_proponente_nombre: 'Club A',
    cambios: [CAMBIO_HORA],
  });
  assert.equal(texto, 'Club A propone cambiar la hora de 17:00 a 18:00.');
});

test('si el cambio mueve el día, el texto deja de hablar de «la hora»', () => {
  const texto = textoCambioPropuesto({
    club_proponente_nombre: 'Club A',
    cambios: [
      {
        campo: 'hora',
        antes: new Date(2026, 7, 15, 17, 0).toISOString(),
        despues: new Date(2026, 7, 16, 18, 0).toISOString(),
      },
    ],
  });
  assert.match(texto, /la fecha de/);
  assert.match(texto, /17:00/);
  assert.match(texto, /18:00/);
});

test('la cuota se lee en pesos chilenos, y el 0 se dice «gratis»', () => {
  const conMonto = frasesDeCambios([{ campo: 'cuota', antes: 5000, despues: 8000 }]);
  assert.deepEqual(conMonto, ['la cuota por equipo de $5.000 a $8.000']);

  const gratis = frasesDeCambios([{ campo: 'cuota', antes: 0, despues: 12000 }]);
  assert.deepEqual(gratis, ['la cuota por equipo de gratis a $12.000']);
});

test('el cambio de cancha nombra la comuna sólo cuando también cambia', () => {
  const mismaComuna = frasesDeCambios([
    { campo: 'cancha', antes: 'Cancha Uno', despues: 'Cancha Dos',
      antes_comuna: 'Providencia', despues_comuna: 'Providencia' },
  ]);
  assert.deepEqual(mismaComuna, ['la cancha de Cancha Uno a Cancha Dos']);

  const otraComuna = frasesDeCambios([
    { campo: 'cancha', antes: 'Cancha Uno', despues: 'Cancha Dos',
      antes_comuna: 'Providencia', despues_comuna: 'Ñuñoa' },
  ]);
  assert.deepEqual(otraComuna, ['la cancha de Cancha Uno (Providencia) a Cancha Dos (Ñuñoa)']);
});

test('varios cambios se enumeran con comas y una «y» final', () => {
  const texto = textoCambioPropuesto({
    club_proponente_nombre: 'Club A',
    cambios: [
      CAMBIO_HORA,
      { campo: 'cancha', antes: 'Cancha Uno', despues: 'Cancha Dos' },
      { campo: 'cuota', antes: 5000, despues: 8000 },
    ],
  });
  assert.equal(
    texto,
    'Club A propone cambiar la hora de 17:00 a 18:00, la cancha de Cancha Uno a Cancha Dos y la cuota por equipo de $5.000 a $8.000.'
  );
});

test('la respuesta dice quién respondió y qué pasó con el partido', () => {
  const aceptado = textoCambioRespondido({
    club_responde_nombre: 'Club B',
    aceptado: true,
    cambios: [CAMBIO_HORA],
  });
  assert.equal(aceptado, 'Club B aceptó el cambio: la hora de 17:00 a 18:00.');

  const rechazado = textoCambioRespondido({
    club_responde_nombre: 'Club B',
    aceptado: false,
    cambios: [],
  });
  assert.equal(rechazado, 'Club B rechazó el cambio. El partido sigue igual.');
});

// ---------------------------------------------------------------------------
// Un payload que este cliente no entiende no puede romper el hilo
// ---------------------------------------------------------------------------

test('un campo que este cliente todavía no conoce no rompe la conversación', () => {
  const texto = textoCambioPropuesto({
    club_proponente_nombre: 'Club A',
    cambios: [{ campo: 'modalidad', antes: 'futbol7', despues: 'futbol11' }],
  });
  assert.ok(typeof texto === 'string' && texto.length > 0);
  assert.doesNotMatch(texto, /undefined|null|\[object/);
});

test('sin payload, sin club o sin cambios se devuelve una frase legible', () => {
  for (const payload of [null, undefined, {}, { cambios: [] }]) {
    const propuesto = textoCambioPropuesto(payload);
    const respondido = textoCambioRespondido(payload);
    assert.ok(propuesto.length > 0 && !/undefined|null/.test(propuesto));
    assert.ok(respondido.length > 0 && !/undefined|null/.test(respondido));
  }
});

// ---------------------------------------------------------------------------
// accionesDeCambio — quién ve qué botón
//
// Es el espejo de la autorización del servidor. Que la interfaz esconda un
// botón NO es la protección: `proponer_cambio_partido` y
// `responder_cambio_partido` comprueban las mismas condiciones con el reloj y
// las membresías de PostgreSQL. Esto existe para no ofrecer una acción que el
// servidor va a rechazar, que es la forma más rápida de que alguien crea que
// la app está rota.
// ---------------------------------------------------------------------------

const CLUB_A = 'club-a';
const CLUB_B = 'club-b';
const YO = 'user-yo';

function partidoDeClubes(extra = {}) {
  return {
    id: 'm1',
    challenge_proposal_id: 'prop-1',
    challenge_id: 'ch1',
    estado: 'abierto',
    hora: new Date(2026, 7, 15, 17, 0).toISOString(),
    club_local_id: CLUB_A,
    club_visitante_id: CLUB_B,
    ...extra,
  };
}

function solicitudPendiente(extra = {}) {
  return {
    id: 'cb1',
    match_id: 'm1',
    club_proponente_id: CLUB_A,
    propuesto_por: 'user-otro',
    estado: 'pendiente',
    campos: { hora: new Date(2026, 7, 15, 18, 0).toISOString() },
    valores_anteriores: { hora: new Date(2026, 7, 15, 17, 0).toISOString() },
    ...extra,
  };
}

test('un administrador de uno de los dos clubes puede pedir un cambio', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.esDeClubes, true);
  assert.equal(a.soyAdmin, true);
  assert.equal(a.miClubId, CLUB_A);
  assert.equal(a.puedePedir, true);
  assert.equal(a.bloqueoPedir, null);
});

test('un integrante sin rol no ve ninguna acción', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });

  assert.equal(a.soyAdmin, false);
  assert.equal(a.puedePedir, false);
  assert.equal(a.puedeResponder, false);
});

test('quien administra los DOS clubes no puede pedir ni responder', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A, CLUB_B],
    clubesTodos: [CLUB_A, CLUB_B],
    ahora: AHORA,
  });

  assert.equal(a.puedePedir, false);
  assert.match(a.bloqueoPedir, /los dos clubes/i);
});

test('fuera del plazo de 2 horas no se pide nada, y se dice por qué', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 13, 0).toISOString() }),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.puedePedir, false);
  assert.match(a.bloqueoPedir, /2 horas/);
});

test('con una solicitud pendiente no se abre otra', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.hayPendiente, true);
  assert.equal(a.puedePedir, false);
  assert.match(a.bloqueoPedir, /esperando respuesta/i);
});

test('el administrador del club contrario sí puede responder', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });

  assert.equal(a.puedeResponder, true);
  assert.equal(a.bloqueoResponder, null);
  assert.equal(a.esMiSolicitud, false);
});

test('quien pidió el cambio no puede responderlo', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_B, propuesto_por: YO }),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });

  assert.equal(a.esMiSolicitud, true);
  assert.equal(a.puedeResponder, false);
  assert.match(a.bloqueoResponder, /tu propia solicitud/i);
});

test('otro administrador del club que pidió el cambio tampoco responde', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(), // la pide el club A, otro usuario
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.puedeResponder, false);
  assert.match(a.bloqueoResponder, /club contrario/i);
});

test('pertenecer al club que pidió el cambio, aunque sea como jugador, bloquea la respuesta', () => {
  // La regla estricta de la 43d: administro el club B, pero también soy
  // integrante del A. Responder sería darme el visto bueno a mí mismo.
  const a = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B, CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.puedeResponder, false);
  assert.match(a.bloqueoResponder, /perteneces/i);
});

test('dentro de las 2 horas la solicitud pendiente ya no se puede aceptar', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 13, 0).toISOString() }),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });

  assert.equal(a.puedeResponder, false);
  assert.match(a.bloqueoResponder, /2 horas/);
});

test('un partido normal no ofrece ninguna de las dos acciones', () => {
  const a = accionesDeCambio({
    partido: partidoDeClubes({ challenge_proposal_id: null }),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(a.esDeClubes, false);
  assert.equal(a.puedePedir, false);
  assert.equal(a.puedeResponder, false);
});

test('un partido cancelado o ya jugado no admite cambios', () => {
  for (const estado of ['cancelado', 'finalizado', 'en_juego']) {
    const a = accionesDeCambio({
      partido: partidoDeClubes({ estado }),
      cambio: null,
      userId: YO,
      clubesAdmin: [CLUB_A],
      clubesTodos: [CLUB_A],
      ahora: AHORA,
    });
    assert.equal(a.puedePedir, false, `un partido «${estado}» no debería admitir cambios`);
  }
});

test('sin datos no revienta y no ofrece nada', () => {
  const a = accionesDeCambio({});
  assert.equal(a.puedePedir, false);
  assert.equal(a.puedeResponder, false);
  assert.equal(a.esDeClubes, false);
});

// ---------------------------------------------------------------------------
// filasDeComparacion — el «actual → propuesto» de la tarjeta
// ---------------------------------------------------------------------------

test('la tarjeta compara valor actual y propuesto, campo por campo', () => {
  const filas = filasDeComparacion({
    campos: {
      hora: new Date(2026, 7, 15, 18, 0).toISOString(),
      cuota: 8000,
    },
    valores_anteriores: {
      hora: new Date(2026, 7, 15, 17, 0).toISOString(),
      cuota: 5000,
    },
  });

  assert.equal(filas.length, 2);
  assert.deepEqual(filas[0], { campo: 'hora', etiqueta: 'Hora', antes: '17:00', despues: '18:00' });
  assert.deepEqual(filas[1], { campo: 'cuota', etiqueta: 'Cuota', antes: '$5.000', despues: '$8.000' });
});

test('la cancha se compara por nombre y comuna, nunca por la calle exacta', () => {
  const filas = filasDeComparacion({
    campos: {
      cancha: {
        cancha_nombre: 'Cancha Dos', comuna: 'Ñuñoa', direccion: 'Av. Nueva 456',
        region: 'RM', latitud: -33.45, longitud: -70.6,
      },
    },
    valores_anteriores: {
      cancha: {
        cancha_nombre: 'Cancha Uno', comuna: 'Providencia', direccion: 'Av. Providencia 100',
        region: 'RM', latitud: -33.42, longitud: -70.61,
      },
    },
  });

  assert.equal(filas.length, 1);
  assert.equal(filas[0].etiqueta, 'Cancha');
  assert.equal(filas[0].antes, 'Cancha Uno · Providencia');
  assert.equal(filas[0].despues, 'Cancha Dos · Ñuñoa');
  // La calle vive en `club_match_locations` y ya se muestra en el detalle del
  // partido a quien corresponde; repetirla acá sería una segunda puerta.
  assert.doesNotMatch(JSON.stringify(filas), /Av\. (Nueva|Providencia)/);
});

test('si el valor anterior no viajó, la fila lo dice en vez de mostrar «undefined»', () => {
  const filas = filasDeComparacion({ campos: { cuota: 8000 }, valores_anteriores: {} });
  assert.equal(filas.length, 1);
  assert.equal(filas[0].despues, '$8.000');
  assert.ok(filas[0].antes.length > 0);
  assert.doesNotMatch(filas[0].antes, /undefined|null/);
});

test('sin solicitud, la comparación es una lista vacía y no un error', () => {
  assert.deepEqual(filasDeComparacion(null), []);
  assert.deepEqual(filasDeComparacion({}), []);
});

// ---------------------------------------------------------------------------
// El actor y el motivo en el texto del hilo
// ---------------------------------------------------------------------------

test('el evento nombra al club y, si el servidor lo entregó, al administrador', () => {
  const texto = textoCambioPropuesto({
    club_proponente_nombre: 'Club A',
    actor_username: 'vicente',
    cambios: [CAMBIO_HORA],
  });
  assert.equal(texto, 'Club A (@vicente) propone cambiar la hora de 17:00 a 18:00.');
});

test('sin username el texto sigue nombrando al club: el club es lo que no puede faltar', () => {
  const texto = textoCambioPropuesto({ club_proponente_nombre: 'Club A', cambios: [CAMBIO_HORA] });
  assert.equal(texto, 'Club A propone cambiar la hora de 17:00 a 18:00.');
});

test('el rechazo con motivo lo muestra entre comillas, y sin motivo no inventa nada', () => {
  const conMotivo = textoCambioRespondido({
    club_responde_nombre: 'Club B',
    actor_username: 'juan',
    aceptado: false,
    motivo: 'ese día no tenemos arquero',
    cambios: [],
  });
  assert.equal(
    conMotivo,
    'Club B (@juan) rechazó el cambio: «ese día no tenemos arquero». El partido sigue igual.'
  );

  const sinMotivo = textoCambioRespondido({
    club_responde_nombre: 'Club B',
    aceptado: false,
    cambios: [],
  });
  assert.equal(sinMotivo, 'Club B rechazó el cambio. El partido sigue igual.');
});

test('un username vacío o en blanco no deja paréntesis huérfanos', () => {
  for (const actor_username of ['', '   ', null, undefined]) {
    const texto = textoCambioPropuesto({
      club_proponente_nombre: 'Club A',
      actor_username,
      cambios: [CAMBIO_HORA],
    });
    assert.doesNotMatch(texto, /\(\s*@?\s*\)/);
    assert.doesNotMatch(texto, /undefined|null/);
  }
});

// ---------------------------------------------------------------------------
// mensajeDeEspera — qué dice la tarjeta a quien no puede responder
//
// REGRESIÓN de la comprobación manual del 2026-08-13: al proponente la
// tarjeta le mostraba «No puedes responder tu propia solicitud», que es la
// razón interna por la que no se le dibujan botones, no lo que necesita
// leer. Quien acaba de pedir el cambio no está bloqueado: está esperando.
// ---------------------------------------------------------------------------

test('REGRESIÓN: a quien pidió el cambio se le dice que espera, no que no puede', () => {
  const acciones = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_A, propuesto_por: YO }),
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  const texto = mensajeDeEspera(acciones, 'chatgpt2');
  assert.equal(texto, 'Esperando la respuesta de chatgpt2.');
  assert.doesNotMatch(texto, /no puedes/i);
});

test('sin saber el nombre del club contrario, la espera sigue siendo legible', () => {
  const acciones = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_A, propuesto_por: YO }),
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  const texto = mensajeDeEspera(acciones, null);
  assert.match(texto, /Esperando la respuesta/);
  assert.doesNotMatch(texto, /undefined|null/);
});

test('a quien sí está bloqueado se le sigue explicando por qué', () => {
  const jugador = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });
  assert.match(mensajeDeEspera(jugador, 'chatgpt'), /administrador del club contrario/i);

  const fueraDePlazo = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 13, 0).toISOString() }),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });
  assert.match(mensajeDeEspera(fueraDePlazo, 'chatgpt'), /2 horas/);
});

test('quien sí puede responder no necesita ningún mensaje', () => {
  const acciones = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: AHORA,
  });
  assert.equal(mensajeDeEspera(acciones, 'chatgpt'), null);
});

test('sin solicitud pendiente no hay nada que esperar', () => {
  const acciones = accionesDeCambio({
    partido: partidoDeClubes(),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });
  assert.equal(mensajeDeEspera(acciones, 'chatgpt2'), null);
  assert.equal(mensajeDeEspera(null, 'chatgpt2'), null);
});

// ---------------------------------------------------------------------------
// nombresDeLosClubes — de dónde sale el nombre que se lee en la tarjeta
//
// REGRESIÓN del 2026-08-14: la sesión proponente mostraba «Esperando la
// respuesta de el club contrario». `mensajeDeEspera` estaba bien y su prueba
// pura pasaba; lo que llegaba vacío era el NOMBRE, porque se derivaba de
// `clubChallenge.club_retador?.nombre` y esa fila nunca trae los clubes
// embebidos: `getChallenge` hace `select('*')` y `refrescar_desafio` devuelve
// `public.club_challenges` a secas. Eran dos `useMemo` muertos desde el
// primer día, y por lo mismo el encabezado decía «El club rival pide un
// cambio» en vez del nombre.
//
// Por eso estas pruebas usan las formas REALES que devuelven los cargadores,
// y fijan además el contrato de esas dos fuentes: si mañana alguien vuelve a
// sacar el nombre del desafío, esto lo dice.
// ---------------------------------------------------------------------------

const fs = require('node:fs');
const path = require('node:path');

const RAIZ_APP = path.resolve(__dirname, '..', '..', '..');

/** Un partido tal como lo deja `withClubs()`: `club_local` y `club_visitante`. */
function partidoConClubes(extra = {}) {
  return {
    ...partidoDeClubes(extra),
    club_local: { id: CLUB_A, nombre: 'chatgpt', foto_url: null },
    club_visitante: { id: CLUB_B, nombre: 'chatgpt2', foto_url: null },
  };
}

test('el nombre sale del partido con clubes adjuntos, en los dos sentidos', () => {
  const pideLocal = nombresDeLosClubes({
    partido: partidoConClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_A }),
  });
  assert.deepEqual(pideLocal, { proponente: 'chatgpt', contrario: 'chatgpt2' });

  const pideVisitante = nombresDeLosClubes({
    partido: partidoConClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_B }),
  });
  assert.deepEqual(pideVisitante, { proponente: 'chatgpt2', contrario: 'chatgpt' });
});

test('REGRESIÓN: con el partido plano de `getMatchById` no se inventa un nombre', () => {
  // `getMatchById` devuelve la fila tal cual: sin pasar por `withClubs` no hay
  // nombres, y la tarjeta tiene que caer en su texto genérico en vez de
  // mostrar un id o un «undefined».
  const { proponente, contrario } = nombresDeLosClubes({
    partido: partidoDeClubes(),
    cambio: solicitudPendiente({ club_proponente_id: CLUB_A }),
  });
  assert.equal(proponente, null);
  assert.equal(contrario, null);
});

test('un club borrado no deja a medias al otro', () => {
  const { proponente, contrario } = nombresDeLosClubes({
    partido: { ...partidoConClubes(), club_visitante: null },
    cambio: solicitudPendiente({ club_proponente_id: CLUB_A }),
  });
  assert.equal(proponente, 'chatgpt');
  assert.equal(contrario, null);
});

test('sin solicitud o sin partido no hay nombres que dar', () => {
  assert.deepEqual(nombresDeLosClubes({ partido: partidoConClubes(), cambio: null }),
    { proponente: null, contrario: null });
  assert.deepEqual(nombresDeLosClubes({ partido: null, cambio: solicitudPendiente() }),
    { proponente: null, contrario: null });
  assert.deepEqual(nombresDeLosClubes({}), { proponente: null, contrario: null });
});

test('INTEGRACIÓN: con los datos reales el proponente lee el nombre del rival', () => {
  // El recorrido completo de la capa pura, con la forma que de verdad llega:
  // partido de `withClubs`, solicitud de `club_match_changes`.
  const partido = partidoConClubes();
  const cambio = solicitudPendiente({ club_proponente_id: CLUB_A, propuesto_por: YO });
  const { contrario } = nombresDeLosClubes({ partido, cambio });

  const acciones = accionesDeCambio({
    partido,
    cambio,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: AHORA,
  });

  assert.equal(mensajeDeEspera(acciones, contrario), 'Esperando la respuesta de chatgpt2.');
});

test('el nombre NO puede salir del desafío: esa fila no trae los clubes', () => {
  // Las dos fuentes de `clubChallenge` en el hilo, fijadas contra el código
  // real. Si alguna empezara a traer los clubes embebidos, esta prueba avisa
  // y se puede simplificar; mientras tanto, deriva del partido.
  const servicio = fs.readFileSync(
    path.join(RAIZ_APP, 'src', 'services', 'clubChallenges.js'), 'utf8'
  );
  const getChallenge = servicio.slice(servicio.indexOf('export async function getChallenge'));
  assert.match(
    getChallenge.slice(0, 400),
    /\.select\('\*'\)/,
    '`getChallenge` pide `select(*)`: la fila del desafío no trae `club_retador` ni `club_retado`'
  );

  const migracion = fs.readFileSync(
    path.join(RAIZ_APP, 'supabase', 'migrations', '43_desafios_plazos_y_propuesta.sql'), 'utf8'
  );
  assert.match(
    migracion,
    /create or replace function public\.refrescar_desafio\(p_challenge_id uuid\)\s*\nreturns public\.club_challenges/,
    '`refrescar_desafio` devuelve una fila pelada de `club_challenges`'
  );
});

/* ── «Faltan menos de 2 horas» no vale para un partido que ya pasó ─────── */

test('partidoYaEmpezo separa los dos motivos de estar fuera de plazo', () => {
  const ahora = new Date(2026, 7, 15, 17, 0);
  assert.equal(partidoYaEmpezo(new Date(2026, 7, 15, 18, 0).toISOString(), ahora), false);
  assert.equal(partidoYaEmpezo(new Date(2026, 7, 15, 16, 0).toISOString(), ahora), true);
  // Justo a la hora cuenta como empezado.
  assert.equal(partidoYaEmpezo(new Date(2026, 7, 15, 17, 0).toISOString(), ahora), true);
  // Falla cerrado, igual que `puedePedirCambios`.
  assert.equal(partidoYaEmpezo(null, ahora), true);
  assert.equal(partidoYaEmpezo('no es fecha', ahora), true);
});

test('el bloqueo dice «ya empezó» cuando el partido ya pasó', () => {
  // Regresión del 2026-10-21: en el hilo de un encuentro TERMINADO hacía
  // tres horas, la barra decía «Faltan menos de 2 horas para el partido».
  // `puedePedirCambios` devuelve false por los dos motivos y el texto sólo
  // contaba el primero.
  const terminado = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 14, 0).toISOString() }),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: new Date(2026, 7, 15, 17, 0),
  });
  assert.equal(terminado.puedePedir, false);
  assert.match(terminado.bloqueoPedir, /ya empezó/);
  assert.doesNotMatch(terminado.bloqueoPedir, /Faltan menos/);

  // Y al revés: faltando una hora sigue diciendo lo de siempre.
  const porEmpezar = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 18, 0).toISOString() }),
    cambio: null,
    userId: YO,
    clubesAdmin: [CLUB_A],
    clubesTodos: [CLUB_A],
    ahora: new Date(2026, 7, 15, 17, 0),
  });
  assert.equal(porEmpezar.puedePedir, false);
  assert.match(porEmpezar.bloqueoPedir, /Faltan menos de 2 horas/);
});

test('lo mismo para responder una solicitud pendiente', () => {
  const terminado = accionesDeCambio({
    partido: partidoDeClubes({ hora: new Date(2026, 7, 15, 14, 0).toISOString() }),
    cambio: solicitudPendiente(),
    userId: YO,
    clubesAdmin: [CLUB_B],
    clubesTodos: [CLUB_B],
    ahora: new Date(2026, 7, 15, 17, 0),
  });
  assert.equal(terminado.puedeResponder, false);
  assert.match(terminado.bloqueoResponder, /ya empezó/);
});

test('mover el partido avisa que la cancha reservada no se mueve sola', () => {
  const { avisoDeCanchaReservada } = require('../cambioPartido.js');
  const reserva = { estado: 'confirmada', fecha: '2026-09-20', hora: '19:00', complejo_nombre: 'Los Mojojo' };
  const t = avisoDeCanchaReservada({ hora: '2026-09-21T22:00:00Z' }, reserva);
  assert.match(t, /Los Mojojo, .*19:00.*no se mueve/);
  assert.ok(avisoDeCanchaReservada({ cancha: { cancha_nombre: 'Otra' } }, reserva));
  assert.equal(avisoDeCanchaReservada({ cuota: 5000 }, reserva), null);
  assert.equal(avisoDeCanchaReservada({ hora: 'x' }, { ...reserva, estado: 'cancelada' }), null);
  assert.equal(avisoDeCanchaReservada({ hora: 'x' }, null), null);
  assert.equal(avisoDeCanchaReservada(null, reserva), null);
});

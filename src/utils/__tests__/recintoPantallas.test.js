/**
 * Pruebas de la lógica de las pantallas del recinto.
 *
 * Cuatro cosas que se prueban acá porque se rompen en silencio:
 *
 *   · Las fechas se arman en hora LOCAL. Un `toISOString()` a las 21:30 en
 *     Chile devuelve el día siguiente, y el bug se ve como «la agenda muestra
 *     mañana» solo después de las 21:00.
 *   · La regla semiabierta al ocupar horas: es la misma del servidor y de las
 *     tarifas, y confunde a todo el mundo la primera vez.
 *   · Una reserva sin confirmar NO ocupa el horario, así que no cuenta como
 *     choque.
 *   · El teléfono se normaliza igual que en Postgres.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  fechaISO,
  desdeISO,
  hoyISO,
  sumarDias,
  semanaDe,
  diaCorto,
  numeroDeDia,
  fechaLarga,
  fechaRelativa,
  rotuloDeSemana,
  semanaCorta,
  enFrase,
  moverSemana,
  empezarDespuesDe,
  quedaTarifaGeneral,
  precioSospechoso,
  pluraliza,
  duracionEnMinutos,
  etiquetaDuracion,
  resumenDeAgenda,
  etiquetaDeReserva,
  haceCuanto,
  motivoDeCancelacionValido,
  horasElegibles,
  bloquesEnRango,
  reservasQueChocan,
  rangoSinChoque,
  etiquetaOcupar,
  DIAS_SEMANA,
  horasDelReloj,
  rangosSeCruzan,
  choqueDeHorario,
  horariosDelDia,
  rangoLegible,
  choqueDeTarifa,
  tarifaDeBloque,
  preciosDelDia,
  tramosDelDia,
  normalizaTelefonoCl,
  telefonoAceptable,
} = require('../recintoPantallas.js');

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

test('fechaISO usa la fecha LOCAL, no la UTC', () => {
  // 21:30 del 9 de septiembre en un huso negativo ya es el 10 en UTC. Si esto
  // usara toISOString(), la agenda de la noche mostraría el día siguiente.
  const nocheDelNueve = new Date(2026, 8, 9, 21, 30, 0);
  assert.equal(fechaISO(nocheDelNueve), '2026-09-09');
});

test('fechaISO rellena mes y día con cero', () => {
  assert.equal(fechaISO(new Date(2026, 0, 5)), '2026-01-05');
});

test('fechaISO no revienta con basura', () => {
  assert.equal(fechaISO(null), null);
  assert.equal(fechaISO(new Date('nada')), null);
});

test('desdeISO devuelve medianoche local, no medianoche UTC', () => {
  const d = desdeISO('2026-09-09');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 8);
  assert.equal(d.getDate(), 9);
  assert.equal(d.getHours(), 0);
});

test('fechaISO y desdeISO son inversas', () => {
  assert.equal(fechaISO(desdeISO('2026-02-28')), '2026-02-28');
});

test('sumarDias cruza el fin de mes', () => {
  assert.equal(sumarDias('2026-09-30', 1), '2026-10-01');
  assert.equal(sumarDias('2026-01-01', -1), '2025-12-31');
});

test('sumarDias cruza el cambio de hora de Chile sin correrse un día', () => {
  // El horario de verano chileno arranca en septiembre. Sumar un día sobre el
  // cambio tiene que dar el día siguiente, no el mismo con otra hora.
  assert.equal(sumarDias('2026-09-05', 1), '2026-09-06');
  assert.equal(sumarDias('2026-09-06', 1), '2026-09-07');
});

test('semanaDe empieza el lunes, no el domingo', () => {
  // 2026-09-09 es miércoles.
  const semana = semanaDe('2026-09-09');
  assert.equal(semana.length, 7);
  assert.equal(semana[0], '2026-09-07');
  assert.equal(semana[6], '2026-09-13');
});

test('semanaDe: un domingo pertenece a la semana que TERMINA, no a la que empieza', () => {
  // 2026-09-13 es domingo: su semana es la del 7 al 13.
  const semana = semanaDe('2026-09-13');
  assert.equal(semana[0], '2026-09-07');
  assert.equal(semana[6], '2026-09-13');
});

test('semanaDe con un lunes se queda donde está', () => {
  assert.equal(semanaDe('2026-09-07')[0], '2026-09-07');
});

test('diaCorto y numeroDeDia arman la tira', () => {
  assert.equal(diaCorto('2026-09-07'), 'lun');
  assert.equal(diaCorto('2026-09-13'), 'dom');
  assert.equal(numeroDeDia('2026-09-07'), 7);
});

test('fechaLarga va en español y sin año', () => {
  assert.equal(fechaLarga('2026-09-07'), 'Lunes 7 de septiembre');
  assert.equal(fechaLarga('2026-12-25'), 'Viernes 25 de diciembre');
});

test('fechaRelativa dice Hoy y Mañana, y después la fecha', () => {
  const ahora = new Date('2026-09-09T14:00:00Z');
  assert.equal(fechaRelativa('2026-09-09', ahora), 'Hoy');
  assert.equal(fechaRelativa('2026-09-10', ahora), 'Mañana');
  assert.equal(fechaRelativa('2026-09-11', ahora), 'Viernes 11 de septiembre');
});

test('fechaRelativa NO le pone rótulo a ayer', () => {
  // «Ayer» se confunde con «Hoy» de un vistazo; la fecha se lee mejor.
  const ahora = new Date('2026-09-09T14:00:00Z');
  assert.equal(fechaRelativa('2026-09-08', ahora), 'Martes 8 de septiembre');
});

test('rotuloDeSemana nombra los dos meses cuando la semana los cruza', () => {
  assert.equal(rotuloDeSemana('2026-09-09'), 'Semana del 7 al 13 de septiembre');
  // La semana del 28 de septiembre al 4 de octubre.
  assert.equal(
    rotuloDeSemana('2026-09-30'),
    'Semana del 28 de septiembre al 4 de octubre',
  );
});

test('pluraliza acierta el singular, que es el que se olvida', () => {
  // REGRESIÓN: el panel decía «1 horas ocupadas hoy». Un recinto que recién
  // parte tiene uno de casi todo, así que es el caso más visible.
  assert.equal(pluraliza(1, 'hora', 'horas'), '1 hora');
  assert.equal(pluraliza(2, 'hora', 'horas'), '2 horas');
  assert.equal(pluraliza(0, 'hora', 'horas'), '0 horas');
  assert.equal(pluraliza(null, 'día', 'días'), '0 días');
});

// ---------------------------------------------------------------------------
// Duraciones
// ---------------------------------------------------------------------------

test('duracionEnMinutos con un bloque normal', () => {
  assert.equal(duracionEnMinutos('18:00', '19:30'), 90);
});

test('duracionEnMinutos: un bloque que cruza la medianoche no dura -23 horas', () => {
  // Postgres devuelve el fin de un bloque 23:00–24:00 como '00:00'.
  assert.equal(duracionEnMinutos('23:00', '00:00'), 60);
});

test('etiquetaDuracion se lee en castellano', () => {
  assert.equal(etiquetaDuracion(60), '1 hora');
  assert.equal(etiquetaDuracion(120), '2 horas');
  assert.equal(etiquetaDuracion(90), '1 h 30 min');
  assert.equal(etiquetaDuracion(45), '45 min');
  assert.equal(etiquetaDuracion(0), null);
});

// ---------------------------------------------------------------------------
// Rótulos de la agenda
// ---------------------------------------------------------------------------

test('resumenDeAgenda separa las horas por fuera de las cerradas', () => {
  const agenda = {
    reservas: [{ estado: 'confirmada' }, { estado: 'armando' }, { estado: 'confirmada' }],
    bloqueos: [{ tipo: 'externo' }, { tipo: 'cerrado' }, { tipo: 'cerrado' }],
  };
  assert.equal(resumenDeAgenda(agenda), '2 reservas, 1 sin confirmar, 1 hora por fuera y 2 horas cerradas');
});

test('resumenDeAgenda no cuenta las canceladas', () => {
  const agenda = { reservas: [{ estado: 'confirmada' }, { estado: 'cancelada' }], bloqueos: [] };
  assert.equal(resumenDeAgenda(agenda), '1 reserva');
});

test('resumenDeAgenda con el día vacío dice algo, no queda en blanco', () => {
  assert.equal(resumenDeAgenda({ reservas: [], bloqueos: [] }), 'Sin reservas ni horas ocupadas');
  assert.equal(resumenDeAgenda(null), 'Sin reservas ni horas ocupadas');
});

test('etiquetaDeReserva: una sin confirmar NO se rotula como reservada', () => {
  // La regla central del vertical: mientras se arma, la hora sigue disponible.
  const { texto } = etiquetaDeReserva('en_curso');
  assert.equal(texto, 'Sin confirmar');
  assert.ok(!/reservad|tomad/i.test(texto));
});

test('etiquetaDeReserva cubre los cuatro estados operativos', () => {
  assert.equal(etiquetaDeReserva('confirmada').texto, 'Pagada');
  assert.equal(etiquetaDeReserva('jugada').texto, 'Jugada');
  assert.equal(etiquetaDeReserva('cancelada').texto, 'Cancelada');
  assert.equal(etiquetaDeReserva(undefined).texto, 'Sin confirmar');
});

test('haceCuanto se lee como lo diría una persona', () => {
  const ahora = new Date(2026, 8, 9, 20, 0, 0);
  assert.equal(haceCuanto(new Date(2026, 8, 9, 19, 40, 0), ahora), 'hace 20 min');
  assert.equal(haceCuanto(new Date(2026, 8, 9, 16, 0, 0), ahora), 'hace 4 h');
  assert.equal(haceCuanto(new Date(2026, 8, 8, 16, 0, 0), ahora), 'hace 1 día');
  assert.equal(haceCuanto(new Date(2026, 8, 7, 16, 0, 0), ahora), 'hace 2 días');
});

test('haceCuanto no revienta con una fecha ilegible', () => {
  assert.equal(haceCuanto(null), null);
  assert.equal(haceCuanto(new Date('nada')), null);
});

// ---------------------------------------------------------------------------
// Cancelar
// ---------------------------------------------------------------------------

test('motivoDeCancelacionValido exige lo mismo que el servidor: diez caracteres', () => {
  assert.equal(motivoDeCancelacionValido('lluvia'), false);
  assert.equal(motivoDeCancelacionValido('         '), false);
  assert.equal(motivoDeCancelacionValido('Se cortó la luz del sector'), true);
});

test('motivoDeCancelacionValido no cuenta los espacios del borde', () => {
  assert.equal(motivoDeCancelacionValido('   lluvia   '), false);
});

// ---------------------------------------------------------------------------
// Ocupar un horario
// ---------------------------------------------------------------------------

const SLOTS = [
  { hora_inicio: '11:00', hora_fin: '12:00', estado: 'libre', reserva: null },
  { hora_inicio: '12:00', hora_fin: '13:00', estado: 'libre', reserva: null },
  { hora_inicio: '13:00', hora_fin: '14:00', estado: 'reservada', reserva: { id: 'r1', organizador_username: 'matico7' } },
  { hora_inicio: '14:00', hora_fin: '15:00', estado: 'libre', reserva: null },
  { hora_inicio: '15:00', hora_fin: '16:00', estado: 'libre', grupos_en_curso: 2, reserva: null },
];

test('horasElegibles ofrece el cierre como término pero no como inicio', () => {
  const { inicios, terminos } = horasElegibles(SLOTS);
  assert.deepEqual(inicios, ['11:00', '12:00', '13:00', '14:00', '15:00']);
  assert.deepEqual(terminos, ['12:00', '13:00', '14:00', '15:00', '16:00']);
});

test('horasElegibles con la cancha cerrada ese día no ofrece nada', () => {
  const { inicios, terminos } = horasElegibles([]);
  assert.deepEqual(inicios, []);
  assert.deepEqual(terminos, []);
});

test('bloquesEnRango aplica la regla semiabierta: el de la hora de término queda afuera', () => {
  // 11:00 a 13:00 son DOS bloques, no tres. Es la misma regla de las tarifas.
  const dentro = bloquesEnRango(SLOTS, '11:00', '13:00');
  assert.deepEqual(dentro.map((s) => s.hora_inicio), ['11:00', '12:00']);
});

test('bloquesEnRango con un rango invertido o vacío devuelve nada', () => {
  assert.deepEqual(bloquesEnRango(SLOTS, '14:00', '12:00'), []);
  assert.deepEqual(bloquesEnRango(SLOTS, '12:00', '12:00'), []);
});

test('reservasQueChocan encuentra la reserva confirmada del rango', () => {
  const choques = reservasQueChocan(SLOTS, '12:00', '15:00');
  assert.equal(choques.length, 1);
  assert.equal(choques[0].hora_inicio, '13:00');
  assert.equal(choques[0].reserva.organizador_username, 'matico7');
});

test('un bloque con gente juntando la plata NO choca: la hora sigue libre', () => {
  // El bloque de las 15:00 tiene grupos_en_curso = 2 y estado 'libre'. Marcarlo
  // como choque sería tratar una reserva a medio armar como si ocupara la hora.
  assert.deepEqual(reservasQueChocan(SLOTS, '15:00', '16:00'), []);
});

test('reservasQueChocan no mira fuera del rango', () => {
  assert.deepEqual(reservasQueChocan(SLOTS, '11:00', '13:00'), []);
});

test('rangoSinChoque propone empezar después de la reserva', () => {
  // 13:00 a 16:00 choca con la de las 13:00; lo que queda limpio es 14:00–16:00.
  assert.deepEqual(rangoSinChoque(SLOTS, '13:00', '16:00'), { desde: '14:00', hasta: '16:00' });
});

test('rangoSinChoque no propone nada si el choque está en medio', () => {
  // Recortar por delante dejaría la reserva adentro igual: proponer sería adivinar.
  assert.equal(rangoSinChoque(SLOTS, '12:00', '16:00'), null);
});

test('rangoSinChoque no propone nada si no queda ningún bloque', () => {
  assert.equal(rangoSinChoque(SLOTS, '13:00', '14:00'), null);
});

test('etiquetaOcupar dice cuánto se está marcando', () => {
  assert.equal(etiquetaOcupar('11:00', '13:00'), 'Ocupar 2 horas');
  assert.equal(etiquetaOcupar('11:00', '12:00'), 'Ocupar 1 hora');
  assert.equal(etiquetaOcupar('11:00', '12:30'), 'Ocupar 1 h 30 min');
});

// ---------------------------------------------------------------------------
// Horarios de atención
// ---------------------------------------------------------------------------

test('DIAS_SEMANA va de lunes a domingo pero conserva la numeración de Postgres', () => {
  // El orden es para mostrar; el número es el de extract(dow), 0 = domingo.
  // Renumerar rompería las reglas ya cargadas.
  assert.deepEqual(DIAS_SEMANA.map((d) => d.dia), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(DIAS_SEMANA[0].corto, 'Lun');
  assert.equal(DIAS_SEMANA[6].corto, 'Dom');
});

test('horasDelReloj ofrece medias horas y puede incluir la medianoche', () => {
  const sinMedianoche = horasDelReloj();
  assert.equal(sinMedianoche[0], '00:00');
  assert.equal(sinMedianoche[1], '00:30');
  assert.equal(sinMedianoche[sinMedianoche.length - 1], '23:30');
  assert.equal(sinMedianoche.length, 48);

  // '24:00' solo para el cierre: Postgres lo acepta y es la única forma de
  // cargar una cancha abierta hasta la medianoche sin perder la última hora.
  const conMedianoche = horasDelReloj({ incluirMedianoche: true });
  assert.equal(conMedianoche[conMedianoche.length - 1], '24:00');
});

test('rangosSeCruzan: pegados NO se cruzan', () => {
  // 14:00-16:00 justo después de 10:00-14:00 es válido, y el servidor también
  // lo acepta. Si esto diera true, la pantalla bloquearía horarios legítimos.
  assert.equal(rangosSeCruzan('14:00', '16:00', '10:00', '14:00'), false);
  assert.equal(rangosSeCruzan('10:00', '14:00', '14:00', '16:00'), false);
});

test('rangosSeCruzan: solapados sí', () => {
  assert.equal(rangosSeCruzan('12:00', '16:00', '10:00', '14:00'), true);
  assert.equal(rangosSeCruzan('11:00', '12:00', '10:00', '14:00'), true); // contenido
  assert.equal(rangosSeCruzan('09:00', '23:00', '10:00', '14:00'), true); // contiene
});

const REGLAS = [
  { id: 'r1', dia_semana: 1, hora_apertura: '10:00', hora_cierre: '14:00' },
  { id: 'r2', dia_semana: 1, hora_apertura: '16:00', hora_cierre: '23:00' },
  { id: 'r3', dia_semana: 2, hora_apertura: '09:00', hora_cierre: '23:00' },
];

test('choqueDeHorario encuentra la regla que se cruza, en su propio día', () => {
  const choque = choqueDeHorario(REGLAS, 1, '12:00', '17:00');
  assert.equal(choque.id, 'r1');
});

test('choqueDeHorario no mira los otros días', () => {
  // El mismo rango que choca el lunes está libre el jueves.
  assert.equal(choqueDeHorario(REGLAS, 4, '12:00', '17:00'), null);
});

test('choqueDeHorario: una regla no choca consigo misma al editarla', () => {
  assert.equal(choqueDeHorario(REGLAS, 1, '10:00', '15:00', 'r1'), null);
});

test('choqueDeHorario: un hueco entre dos reglas no choca', () => {
  assert.equal(choqueDeHorario(REGLAS, 1, '14:00', '16:00'), null);
});

test('horariosDelDia ordena por hora de apertura', () => {
  const desordenadas = [REGLAS[1], REGLAS[0]];
  assert.deepEqual(horariosDelDia(desordenadas, 1).map((r) => r.id), ['r1', 'r2']);
  assert.deepEqual(horariosDelDia(REGLAS, 4), []);
});

test('rangoLegible recorta los segundos que devuelve Postgres', () => {
  assert.equal(rangoLegible('09:00:00', '14:00:00'), '09:00\u201314:00');
  assert.equal(rangoLegible(null, '14:00'), null);
});

// ---------------------------------------------------------------------------
// Tarifas por franja
// ---------------------------------------------------------------------------

const TARIFAS = [
  { id: 't1', dia_semana: null, hora_desde: '11:00', hora_hasta: '16:00', precio: 14000 },
  { id: 't2', dia_semana: null, hora_desde: '16:00', hora_hasta: '22:00', precio: 28000 },
  { id: 't3', dia_semana: 6, hora_desde: '11:00', hora_hasta: '22:00', precio: 28000 }, // sábado
];

test('choqueDeTarifa: dos tarifas de todos los días que se pisan sí chocan', () => {
  const choque = choqueDeTarifa(TARIFAS, null, '14:00', '18:00');
  assert.equal(choque.id, 't1');
});

test('choqueDeTarifa: una tarifa de UN DÍA no choca con la de todos los días', () => {
  // Es la regla que más confunde: la del viernes no choca con la general que
  // cubre esas horas, la PISA. El servidor compara con
  // `dia_semana is not distinct from`, o sea solo dentro del mismo alcance.
  // Viernes = 5, que no tiene ninguna tarifa propia todavía.
  assert.equal(choqueDeTarifa(TARIFAS, 5, '14:00', '18:00'), null);
});

test('choqueDeTarifa: dos tarifas del mismo día sí chocan entre ellas', () => {
  assert.equal(choqueDeTarifa(TARIFAS, 6, '12:00', '13:00').id, 't3');
});

test('choqueDeTarifa: pegadas no chocan', () => {
  assert.equal(choqueDeTarifa(TARIFAS, null, '22:00', '23:00'), null);
});

test('choqueDeTarifa: una tarifa no choca consigo misma al editarla', () => {
  assert.equal(choqueDeTarifa(TARIFAS, null, '11:00', '15:00', 't1'), null);
});

test('tarifaDeBloque: el rango es semiabierto — las 16:00 caen en la tarifa siguiente', () => {
  // El borde que confunde a todo el mundo la primera vez.
  assert.equal(tarifaDeBloque(TARIFAS, 1, '15:00').id, 't1');
  assert.equal(tarifaDeBloque(TARIFAS, 1, '16:00').id, 't2');
});

test('tarifaDeBloque: la del día específico le gana a la de todos los días', () => {
  // Mismo bloque, distinto día: el lunes paga $14.000 y el sábado $28.000.
  assert.equal(tarifaDeBloque(TARIFAS, 1, '12:00').precio, 14000);
  assert.equal(tarifaDeBloque(TARIFAS, 6, '12:00').precio, 28000);
});

test('tarifaDeBloque: una hora que ninguna cubre no tiene tarifa', () => {
  assert.equal(tarifaDeBloque(TARIFAS, 1, '23:00'), null);
});

test('preciosDelDia: los bloques sin tarifa caen en el precio base', () => {
  const bloques = preciosDelDia({
    tarifas: TARIFAS, diaSemana: 1,
    horaApertura: '11:00', horaCierre: '23:00',
    duracionSlotMin: 60, precioBase: 30000,
  });
  assert.equal(bloques.length, 12);
  assert.equal(bloques[0].precio, 14000);   // 11:00
  assert.equal(bloques[5].precio, 28000);   // 16:00
  assert.equal(bloques[11].precio, 30000);  // 22:00, ninguna tarifa: precio base
});

test('preciosDelDia: una cancha sin ninguna tarifa cobra su precio base todo el día', () => {
  const bloques = preciosDelDia({
    tarifas: [], horaApertura: '11:00', horaCierre: '22:00',
    duracionSlotMin: 60, precioBase: 28000,
  });
  assert.equal(bloques.length, 11);
  assert.ok(bloques.every((b) => b.precio === 28000));
});

test('preciosDelDia: el último bloque tiene que TERMINAR antes del cierre', () => {
  // Una cancha que cierra a las 22:00 con bloques de una hora tiene su último
  // bloque a las 21:00, no a las 22:00.
  const bloques = preciosDelDia({
    tarifas: [], horaApertura: '11:00', horaCierre: '22:00',
    duracionSlotMin: 60, precioBase: 28000,
  });
  assert.equal(bloques[bloques.length - 1].hora, '21:00');
});

test('tramosDelDia cuenta los bloques de cada precio, del más barato al más caro', () => {
  const bloques = preciosDelDia({
    tarifas: TARIFAS, diaSemana: 1,
    horaApertura: '11:00', horaCierre: '22:00',
    duracionSlotMin: 60, precioBase: 28000,
  });
  // MaiClub: cinco bloques a $14.000 (11 a 15) y seis a $28.000 (16 a 21).
  assert.deepEqual(tramosDelDia(bloques), [
    { precio: 14000, bloques: 5 },
    { precio: 28000, bloques: 6 },
  ]);
});

// ---------------------------------------------------------------------------
// Teléfono
// ---------------------------------------------------------------------------

test('normalizaTelefonoCl acepta las formas en que se escribe un móvil en Chile', () => {
  assert.equal(normalizaTelefonoCl('9 8765 4321'), '+56987654321');
  assert.equal(normalizaTelefonoCl('+56 9 8765 4321'), '+56987654321');
  assert.equal(normalizaTelefonoCl('56987654321'), '+56987654321');
  assert.equal(normalizaTelefonoCl('056987654321'), '+56987654321');
});

test('normalizaTelefonoCl rechaza lo que no es un móvil', () => {
  assert.equal(normalizaTelefonoCl('223456789'), null); // fijo de Santiago
  assert.equal(normalizaTelefonoCl('98765432'), null);  // le falta un dígito
  assert.equal(normalizaTelefonoCl(''), null);
  assert.equal(normalizaTelefonoCl(null), null);
});

test('telefonoAceptable deja pasar el vacío: el contacto del bloqueo es opcional', () => {
  assert.equal(telefonoAceptable(''), true);
  assert.equal(telefonoAceptable('   '), true);
  assert.equal(telefonoAceptable('9 8765 4321'), true);
  assert.equal(telefonoAceptable('123'), false);
});

test('hoyISO es la fecha de Chile, sea cual sea el huso del equipo', () => {
  assert.equal(hoyISO(new Date('2026-12-08T01:00:00Z')), '2026-12-07');
});

const { resumenDeHorario, resumenDePrecio } = require('../recintoPantallas.js');

test('el resumen de horario no inventa horas que la lista no tiene', () => {
  // `admin_canchas_complejo` trae la CANTIDAD de días con regla, no las horas.
  // Decir «abre 09:00–23:00» obligaría a pedir los horarios de cada cancha
  // para pintar una lista, y sería falso apenas un día tenga otro horario.
  assert.strictEqual(resumenDeHorario({ tiene_horario: true, dias_con_horario: 7 }), 'Abre todos los días');
  assert.strictEqual(resumenDeHorario({ tiene_horario: true, dias_con_horario: 3 }), '3 días con horario');
  assert.strictEqual(resumenDeHorario({ tiene_horario: true, dias_con_horario: 1 }), '1 día con horario');
  assert.strictEqual(resumenDeHorario({ tiene_horario: false, dias_con_horario: 0 }), 'Sin horario');
  // Incoherencia del servidor: dice que tiene horario y cuenta cero días.
  assert.strictEqual(resumenDeHorario({ tiene_horario: true, dias_con_horario: 0 }), 'Sin horario');
  assert.strictEqual(resumenDeHorario(null), 'Sin horario');
});

test('el precio base se muestra aunque haya tarifas, porque se sigue cobrando', () => {
  const plata = (n) => `$${n}`;
  assert.strictEqual(
    resumenDePrecio({ precio_hora: 20000, tiene_tarifas: false }, plata),
    '$20000 base · precio único',
  );
  assert.strictEqual(
    resumenDePrecio({ precio_hora: 20000, tiene_tarifas: true }, plata),
    '$20000 base · con tarifas por franja',
  );
  // Sin precio no se muestra «$0», que se leería como gratis.
  assert.strictEqual(resumenDePrecio({ precio_hora: 0 }, plata), 'Sin precio · precio único');
  assert.strictEqual(resumenDePrecio(null, plata), 'Sin precio · precio único');
});

// ---------------------------------------------------------------------------
// Texto del dinero del día (panel del recinto)
// ---------------------------------------------------------------------------

const { textoDineroDelDia } = require('../recintoPantallas.js');

test('textoDineroDelDia: sin comisión no menciona la comisión', () => {
  const t = textoDineroDelDia({ bruto: 30000, comision: 0, neto: 30000 });
  assert.ok(!/comisi/i.test(t));
  assert.ok(t.includes('en reservas confirmadas'));
  assert.ok(t.includes('1 a 2 días hábiles'));
});

test('textoDineroDelDia: con comisión (reservas antiguas) la sigue descontando', () => {
  const t = textoDineroDelDia({ bruto: 30000, comision: 1500, neto: 28500 });
  assert.ok(t.includes('menos'));
  assert.ok(t.includes('de comisión FutFinder'));
});

const { diaDeLaSemana } = require('../recintoPantallas.js');

test('diaDeLaSemana: el día de la fecha elegida, para «cerrar todos los …»', () => {
  // Antes el aviso decía siempre «todos los martes», también al ocupar un lunes.
  assert.equal(diaDeLaSemana('2026-12-07'), 'lunes');
  assert.equal(diaDeLaSemana('2026-12-08'), 'martes');
  assert.equal(diaDeLaSemana('2026-12-12'), 'sábados');
  assert.equal(diaDeLaSemana('2026-12-13'), 'domingos');
  assert.equal(diaDeLaSemana(null), 'días');
});

const { bloqueYaPaso } = require('../recintoPantallas.js');

test('bloqueYaPaso: hoy, sólo lo que ya terminó; ayer todo; mañana nada', () => {
  const ahora = new Date('2026-12-08T00:15:00Z'); // lunes 7, 21:15 en Chile
  assert.equal(bloqueYaPaso('2026-12-07', '10:00', ahora), true);
  assert.equal(bloqueYaPaso('2026-12-07', '21:00', ahora), true);
  // El bloque 21:00–22:00 está en curso: todavía se puede ocupar.
  assert.equal(bloqueYaPaso('2026-12-07', '22:00', ahora), false);
  assert.equal(bloqueYaPaso('2026-12-07', '00:00', ahora), false);
  assert.equal(bloqueYaPaso('2026-12-06', '23:00', ahora), true);
  assert.equal(bloqueYaPaso('2026-12-08', '10:00', ahora), false);
  assert.equal(bloqueYaPaso('2026-12-07', null, ahora), false);
});

/* ── #125: 00:00 como término es la medianoche ──────────────────── */

const NOCHE = [
  { hora_inicio: '22:00', hora_fin: '23:00', estado: 'libre', reserva: null },
  // La cancha cierra a las 24:00 y el calendario devuelve el fin como '00:00'.
  { hora_inicio: '23:00', hora_fin: '00:00', estado: 'libre', reserva: null },
];

test('el cierre a medianoche se ofrece como 24:00, que el servidor acepta', () => {
  assert.deepEqual(horasElegibles(NOCHE).terminos, ['23:00', '24:00']);
});

test('un rango que termina a medianoche tiene bloques', () => {
  for (const fin of ['24:00', '00:00']) {
    assert.deepEqual(bloquesEnRango(NOCHE, '23:00', fin).map((s) => s.hora_inicio), ['23:00'], fin);
    assert.deepEqual(bloquesEnRango(NOCHE, '22:00', fin).map((s) => s.hora_inicio), ['22:00', '23:00'], fin);
  }
});

test('el dueño puede pasar de semana, hasta donde se puede reservar', () => {
  const domingo = '2027-01-03';
  assert.equal(moverSemana(domingo, 1, domingo), '2027-01-04', 'un domingo se llega al lunes');
  assert.equal(moverSemana('2027-01-04', -1, domingo), domingo, 'volver a la semana en curso cae en hoy');
  assert.equal(moverSemana(domingo, -1, domingo), '2026-12-21');
  assert.equal(moverSemana('2027-06-30', 1, domingo), null, 'más allá de 180 días la flecha se apaga');
  assert.equal(semanaCorta('2026-12-29'), '28 dic \u2013 3 ene');
  assert.equal(semanaCorta('2027-01-06'), '4 \u2013 10 ene');
});

test('«Empezar a las…» nunca deja un horario que termina donde empieza', () => {
  assert.deepEqual(empezarDespuesDe('23:00:00', '23:00'), { desde: '23:00', hasta: '24:00' });
  assert.deepEqual(empezarDespuesDe('16:00:00', '20:00'), { desde: '16:00', hasta: '20:00' });
  assert.equal(empezarDespuesDe('24:00:00', '23:00'), null);
});

test('quitar la tarifa de un día no promete el precio base si hay una general', () => {
  const general = { id: 'g', dia_semana: null, hora_desde: '09:00', hora_hasta: '16:00' };
  const sabado = { id: 's', dia_semana: 6, hora_desde: '09:00', hora_hasta: '16:00' };
  assert.equal(quedaTarifaGeneral([general, sabado], sabado), true);
  assert.equal(quedaTarifaGeneral([general, sabado], general), false);
  assert.equal(quedaTarifaGeneral([sabado], sabado), false);
});

test('un precio escrito en miles se advierte', () => {
  assert.equal(precioSospechoso(14), true);
  assert.equal(precioSospechoso(14000), false);
  assert.equal(precioSospechoso(0), false);
});

test('una fecha dentro de una frase lleva artículo, hoy y mañana no', () => {
  const ahora = new Date('2026-12-29T15:00:00Z');
  assert.equal(enFrase('2027-01-04', ahora), 'el lunes 4 de enero');
  assert.equal(enFrase('2026-12-29', ahora), 'hoy');
  assert.equal(enFrase('2026-12-30', ahora), 'mañana');
});

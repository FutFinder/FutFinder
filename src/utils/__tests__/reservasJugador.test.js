/**
 * Pruebas de la traducción del lado del jugador.
 *
 * Lo que se prueba acá es sobre todo lo que NO debe pasar: que el precio de
 * una reserva no salga del precio base de la cancha cuando hay tarifas, y que
 * al jugador no se le sume ningún cargo de servicio.
 *
 * Se ejecutan con: npm test
 */

const { repartoDeCuotas } = require('../pagoDividido.js');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  nombreDeTipo,
  jugadoresDeTipo,
  notaDeCancha,
  comoComplejoDeLista,
  comoCancha,
  totalDeReserva,
  reservaLista,
  horasLibresDeHoy,
  baseDeCargoValida,
  referenciaDeCancha,
} = require('../reservasJugador.js');

test('nombreDeTipo traduce los tres tipos y no revienta con uno nuevo', () => {
  assert.equal(nombreDeTipo('futbol_5'), 'Fútbol 5');
  assert.equal(nombreDeTipo('futbol_7'), 'Fútbol 7');
  assert.equal(nombreDeTipo('futbol_11'), 'Fútbol 11');
  assert.equal(nombreDeTipo('futbol_9'), 'futbol 9');
  assert.equal(nombreDeTipo(null), '');
});

test('jugadoresDeTipo es una sugerencia, no un límite', () => {
  assert.equal(jugadoresDeTipo('futbol_5'), 10);
  assert.equal(jugadoresDeTipo('futbol_7'), 14);
  assert.equal(jugadoresDeTipo('futbol_11'), 22);
  // Un tipo desconocido cae en el más común en vez de quedar sin valor.
  assert.equal(jugadoresDeTipo('lo_que_sea'), 14);
});

test('notaDeCancha usa la duración real del bloque', () => {
  // Espacios duros en «de 90 min»: si la línea se parte, que no deje el
  // número en una línea y «min» en la otra.
  assert.equal(notaDeCancha({ tipo: 'futbol_7', duracion_slot_min: 90 }), 'bloques de\u00A090\u00A0min');
  // Sin duración legible, al menos el tipo.
  assert.equal(notaDeCancha({ tipo: 'futbol_7' }), 'Fútbol 7');
  assert.equal(notaDeCancha(null), null);
});

test('comoComplejoDeLista traduce los tipos y conserva la próxima hora libre', () => {
  const fila = {
    id: 'c1', nombre: 'MaiClub', comuna: 'Maipú', region: 'Metropolitana',
    tipos: ['futbol_7'], canchas_activas: 6, desde: 14000,
    proxima_hora_libre: '20:00', distancia_km: 2, rating_avg: null, rating_count: 0,
    verificado_futfinder: false,
  };
  const c = comoComplejoDeLista(fila);
  assert.deepEqual(c.tipos, ['Fútbol 7']);
  assert.equal(c.sector, 'Maipú');
  assert.equal(c.desde, 14000);
  assert.equal(c.proximaHoraLibre, '20:00');
  assert.equal(c.distanciaKm, 2);
  assert.equal(c.reseñas, 0);
});

test('comoComplejoDeLista: sin precio deja null, no cero', () => {
  // Un recinto publicado sin canchas activas: el servidor lo permite. Mostrar
  // «$0» sería peor que no mostrar precio.
  const c = comoComplejoDeLista({ id: 'c1', nombre: 'X', desde: null, tipos: [] });
  assert.equal(c.desde, null);
  assert.deepEqual(c.tipos, []);
});

test('comoComplejoDeLista sin distancia no inventa una', () => {
  const c = comoComplejoDeLista({ id: 'c1', nombre: 'X', distancia_km: null });
  assert.equal(c.distanciaKm, null);
});

test('comoCancha: base y total son el precio BASE, no el de un bloque', () => {
  const k = comoCancha({ id: 'k1', nombre: 'Cancha 1', tipo: 'futbol_7', precio_hora: 28000, duracion_slot_min: 60 });
  assert.equal(k.base, 28000);
  assert.equal(k.total, 28000);
  assert.equal(k.tipo, 'Fútbol 7');
  assert.equal(k.tipoCrudo, 'futbol_7');
  assert.equal(k.jugadoresHabitual, 14);
});

test('totalDeReserva usa el precio del BLOQUE, no el de la cancha', () => {
  // MaiClub: la cancha base son $28.000, pero el bloque de las 13:00 tiene
  // una tarifa de $14.000. Cobrar el base sería cobrar el doble.
  const { cancha, extras, total } = totalDeReserva({ precioBloque: 14000 });
  assert.equal(cancha, 14000);
  assert.equal(extras, 0);
  assert.equal(total, 14000);
});

test('totalDeReserva suma los adicionales elegidos', () => {
  const { extras, total } = totalDeReserva({
    precioBloque: 28000,
    cobros: [{ nombre: 'Balón', precio: 3000 }, { nombre: 'Árbitro', precio: 12000 }],
  });
  assert.equal(extras, 15000);
  assert.equal(total, 43000);
});

test('totalDeReserva suma el cargo por servicio que le pasa el servidor', () => {
  assert.deepEqual(
    totalDeReserva({ precioBloque: 20000, cobros: [{ precio: 3000 }], cargo: 1000 }),
    { cancha: 20000, extras: 3000, cargo: 1000, total: 24000 },
  );
});

test('sin cargo (todavía no llega) el total no lo inventa', () => {
  const t = totalDeReserva({ precioBloque: 20000, cobros: [{ precio: 3000 }] });
  assert.equal(t.cargo, 0);
  assert.equal(t.total, 23000);
});

test('el cliente NO tiene las constantes del cargo: las pone el servidor', () => {
  // REGRESIÓN de diseño: la tasa y el piso/techo viven en la base
  // (`calcular_cargo_servicio`). Si aparecen acá, un día dirán cosas distintas.
  const fs = require('node:fs');
  const path = require('node:path');
  for (const archivo of ['utils/reservasJugador.js', 'screens/ResumenReservaScreen.js']) {
    const texto = fs.readFileSync(path.join(__dirname, '..', '..', archivo), 'utf8');
    assert.doesNotMatch(texto, /0\.05|3000/, `${archivo} no debe tener constantes del cargo`);
  }
});

test('el reparto entre 3 incluye el cargo: 21.000 son 7.000 cada uno', () => {
  const { total } = totalDeReserva({ precioBloque: 20000, cargo: 1000 });
  assert.equal(repartoDeCuotas(total, 3).cuota, 7000);
});

test('la base del cargo: sin número no hay cargo, y 0 o negativo vale 0 como en el servidor', () => {
  assert.equal(baseDeCargoValida(undefined), null);
  assert.equal(baseDeCargoValida(null), null);
  assert.equal(baseDeCargoValida(''), null);
  assert.equal(baseDeCargoValida('abc'), null);
  assert.equal(baseDeCargoValida(NaN), null);
  assert.equal(baseDeCargoValida(0), 0);
  assert.equal(baseDeCargoValida(-5), 0);
  assert.equal(baseDeCargoValida('20000'), 20000);
  assert.equal(baseDeCargoValida(20000.4), 20000);
});

test('cargoServicioDe rechaza una base ausente en vez de devolver 0', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'reservas.js'), 'utf8');
  assert.match(src, /baseDeCargoValida\(base\)/);
  assert.match(src, /monto === null\) return \{ data: null, error:/);
});

test('la referencia del desafío usa el total con cargo, el mismo que muestra el Resumen', () => {
  const f = (n) => `$${n}`;
  assert.equal(
    referenciaDeCancha({ precio: 20000, totalJugador: 21001 }, f),
    'Valor de la cancha: $20000 (referencia, $10501 por club, con cargo por servicio). Tú decides la cuota.',
  );
  // Sin el total con cargo no se inventa un «por club».
  assert.equal(referenciaDeCancha({ precio: 20000 }, f), 'Valor de la cancha: $20000. Tú decides la cuota.');
  assert.equal(referenciaDeCancha({}, f), null);
});

test('totalDeReserva no revienta con entradas ausentes', () => {
  assert.deepEqual(totalDeReserva(), { cancha: 0, extras: 0, cargo: 0, total: 0 });
  assert.deepEqual(totalDeReserva({ precioBloque: null, cobros: null }), { cancha: 0, extras: 0, cargo: 0, total: 0 });
});

test('reservaLista exige lo mismo que el servidor: bloque, nombre y teléfono', () => {
  const base = { canchaId: 'k1', fecha: '2026-09-12', hora: '20:00', contactoNombre: 'Vicente', contactoTelefono: '987654321' };
  assert.equal(reservaLista(base), true);
  assert.equal(reservaLista({ ...base, hora: null }), false);
  assert.equal(reservaLista({ ...base, contactoNombre: 'V' }), false);
  assert.equal(reservaLista({ ...base, contactoTelefono: '  ' }), false);
  assert.equal(reservaLista({}), false);
});

test('horasLibresDeHoy sale de la lista que ya se pidió, sin consultar de nuevo', () => {
  const complejos = [
    { id: 'a', nombre: 'Uno', proximaHoraLibre: '14:00', tipos: ['Fútbol 7'], desde: 28000 },
    { id: 'b', nombre: 'Dos', proximaHoraLibre: null, tipos: ['Fútbol 5'], desde: 20000 },
    { id: 'c', nombre: 'Tres', proximaHoraLibre: '21:00', tipos: ['Fútbol 5', 'Fútbol 7'], desde: null },
  ];
  const hoy = horasLibresDeHoy(complejos);
  // El que no tiene hora libre no aparece: el bloque se llama «juega hoy».
  assert.deepEqual(hoy.map((h) => h.complejoId), ['a', 'c']);
  assert.deepEqual(hoy[0], {
    id: 'hoy-a', hora: '14:00', complejoId: 'a', nombre: 'Uno',
    meta: 'Fútbol 7', precio: 28000,
  });
  // Sin precio se pasa null en vez de inventar un cero.
  assert.equal(hoy[1].precio, null);
  assert.equal(hoy[1].meta, 'Fútbol 5 · Fútbol 7');
  // El límite recorta, y nada de esto revienta sin lista.
  assert.equal(horasLibresDeHoy(complejos, 1).length, 1);
  assert.deepEqual(horasLibresDeHoy(null), []);
  assert.deepEqual(horasLibresDeHoy([null, undefined]), []);
});

test('el buscador de reservas se recarga al volver a la pestaña', () => {
  // Regresión del 2026-10-19: la pantalla quedaba montada toda la sesión y
  // la lista se pedía una sola vez, así que «juega hoy» seguía ofreciendo
  // una hora ya pasada o ya reservada, y un recinto recién publicado no
  // aparecía nunca. Lo que se clava es que la carga cuelga del foco.
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'screens', 'ReservasScreen.js'), 'utf8',
  );
  assert.ok(
    !/useEffect\(/.test(src),
    'ReservasScreen no debe cargar el buscador en un useEffect de montaje',
  );
  assert.ok(
    /useFocusEffect\([\s\S]*listComplejosCerca\(/.test(src),
    'listComplejosCerca debe pedirse dentro de un useFocusEffect',
  );
});

test('desdeDeCanchas cuenta la franja más barata, igual que el listado', () => {
  const { desdeDeCanchas } = require('../reservasJugador.js');
  // Regresión 2026-12-07: la ficha decía «desde $25.000» (precio base) y el
  // listado «$20.000» (la tarifa de la mañana) para el mismo recinto.
  assert.equal(desdeDeCanchas([
    { precio_hora: 25000, cancha_tarifas: [{ precio: 20000 }, { precio: 30000 }] },
    { precio_hora: 35000, cancha_tarifas: [] },
  ]), 20000);
  // Una tarifa más cara que la base no sube el «desde».
  assert.equal(desdeDeCanchas([{ precio_hora: 25000, cancha_tarifas: [{ precio: 30000 }] }]), 25000);
  assert.equal(desdeDeCanchas([{ precio_hora: 25000 }]), 25000);
  assert.equal(desdeDeCanchas([]), null);
  assert.equal(desdeDeCanchas(null), null);
});

test('unidadDePrecio: el precio es por bloque, también cuando dura 60 minutos', () => {
  const { unidadDePrecio, precioPorBloque } = require('../reservasJugador.js');
  assert.equal(unidadDePrecio(60), 'bloque de 60 min');
  assert.equal(unidadDePrecio(90), 'bloque de 90 min');
  assert.equal(unidadDePrecio(undefined), 'bloque');
  assert.equal(precioPorBloque(90), 'por bloque de 90 minutos');
  assert.equal(precioPorBloque(undefined), 'por bloque');
});

test('ninguna pantalla rotula el precio de una cancha «por hora»', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const archivo of [
    'screens/CanchaScreen.js', 'screens/TarifasScreen.js', 'screens/CanchasScreen.js',
    'components/reservas/FiltrosSheet.js', 'utils/filtrosReservas.js',
  ]) {
    const codigo = fs.readFileSync(path.join(__dirname, '..', '..', archivo), 'utf8')
      .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(codigo, /(precio[^'"`<>\n]{0,20}por hora|\} por hora|por la hora|la hora`|arriendas por hora)/i, archivo);
  }
});

test('el botón de pagar apagado dice qué dato de contacto falta', () => {
  const { contactoQueFalta } = require('../reservasJugador.js');
  assert.match(contactoQueFalta({}), /nombre y un teléfono/);
  assert.equal(contactoQueFalta({ telefono: '912345678' }), 'Falta tu nombre.');
  assert.match(contactoQueFalta({ nombre: 'Alguien' }), /Falta un teléfono/);
  assert.match(contactoQueFalta({ nombre: 'Alguien', telefono: '123', telefonoOk: false }), /9 dígitos/);
  assert.equal(contactoQueFalta({ nombre: 'Alguien', telefono: '912345678' }), null);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../screens/ResumenReservaScreen.js'), 'utf8');
  assert.match(src, /<StickyFooter>\s*\{faltaContacto/);
});

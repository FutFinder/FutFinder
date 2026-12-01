/**
 * Detalles del Inicio y la cabecera (pendiente de la revisión como jugador,
 * 2026-12-01).
 *
 * 1. Bajo el saludo decía «Sin partidos cerca» y, más abajo, la sección
 *    «Partidos cerca de ti» decía lo mismo. La cuenta de partidos queda sólo
 *    en su sección; bajo el saludo va la comuna, si la hay.
 * 2. El botón del club activo era un círculo con el logo del club, igual a
 *    una foto de perfil. Ahora dice «Club» al lado del logo (sin flecha: con
 *    ella la cabecera no cabe en un teléfono de 375 px).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('bajo el saludo ya no se repite la cuenta de partidos', () => {
  const inicio = leer('screens/HomeScreen.js');
  const cabecera = leer('components/home/TacticalHeader.js');
  assert.doesNotMatch(inicio, /'Sin partidos cerca'/);
  assert.doesNotMatch(inicio, /summary=\{/);
  assert.doesNotMatch(cabecera, /summary/);
});

test('bajo el saludo va la comuna, y sin comuna no se dibuja la línea', () => {
  const cabecera = leer('components/home/TacticalHeader.js');
  assert.match(cabecera, /\{comuna \? \(/);
});

test('el botón del club activo dice «Club» y no parece una foto de perfil', () => {
  const boton = leer('components/club/ClubHeaderButton.js');
  assert.match(boton, />Club</);
});

test('en Partidos la cabecera cabe: el filtro vive sólo en «Más filtros»', () => {
  // Con «Club» escrito, la cabecera de Partidos (marca, club, saldo, campana
  // y un quinto botón de filtros) se salía de una pantalla de 375 px. Ese
  // botón abría la misma hoja que el chip «Más filtros», que queda.
  const partidos = leer('screens/PartidosScreen.js');
  assert.doesNotMatch(partidos, /accessibilityLabel="Abrir filtros"/);
  assert.match(partidos, /label="Más filtros"/);
});

/**
 * Pruebas de buildRivalClubsQuery(): que los clubes propios del usuario y
 * el club que reta queden fuera DE LA CONSULTA, no de un filtro posterior.
 *
 * El cliente falso imita el query builder encadenable de supabase-js y
 * aplica cada filtro sobre un arreglo en memoria, así que se comprueba el
 * resultado real (qué filas quedan) y además qué filtros se enviaron.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildRivalClubsQuery, RIVAL_CLUB_COLUMNS, estadoDelExplorador,
} = require('../rivalClubsQuery.js');

function createFakeQuery(rows) {
  let result = rows;
  const calls = [];
  const q = {
    calls,
    select(cols) {
      calls.push(['select', cols]);
      return q;
    },
    not(col, op, val) {
      calls.push(['not', col, op, val]);
      if (op === 'in') {
        const ids = val.replace(/^\(|\)$/g, '').split(',').filter(Boolean);
        result = result.filter((r) => !ids.includes(r[col]));
      }
      return q;
    },
    // `nombre.ilike."%x%",slug.ilike."%y%"`, como lo lee PostgREST.
    or(filtro) {
      calls.push(['or', filtro]);
      const partes = [...filtro.matchAll(/(\w+)\.ilike\."%(.*?)%"(?=,|$)/g)].map((m) => [
        m[1], m[2].replace(/\\(.)/g, '$1').replace(/\\(.)/g, '$1').toLowerCase(),
      ]);
      result = result.filter((r) => partes.some(([col, t]) => String(r[col] || '').toLowerCase().includes(t)));
      return q;
    },
    in(col, vals) {
      calls.push(['in', col, vals]);
      result = result.filter((r) => vals.includes(r[col]));
      return q;
    },
    eq(col, val) {
      calls.push(['eq', col, val]);
      result = result.filter((r) => r[col] === val);
      return q;
    },
    order(col, { ascending } = {}) {
      calls.push(['order', col, ascending]);
      return q;
    },
    limit(n) {
      calls.push(['limit', n]);
      result = result.slice(0, n);
      return q;
    },
    then(resolve) {
      resolve({ data: result, error: null });
    },
  };
  return q;
}

function createFakeClient(rows) {
  return { from: () => createFakeQuery(rows) };
}

const CLUBES = [
  { id: 'mio-1', nombre: 'Club Propio Uno', verificado: false },
  { id: 'mio-2', nombre: 'Club Propio Dos', verificado: false },
  { id: 'rival-1', nombre: 'Deportivo Ñuñoa', verificado: true, region: 'Metropolitana de Santiago', comuna: 'Ñuñoa' },
  { id: 'rival-2', nombre: 'Atlético Maipú', verificado: false, region: 'Metropolitana de Santiago', comuna: 'Maipú' },
  { id: 'rival-3', nombre: 'Los Cóndores', verificado: false, region: 'Valparaíso', comuna: 'Viña del Mar' },
];

test('los clubes propios y el retador no aparecen entre los candidatos', async () => {
  const client = createFakeClient(CLUBES);
  const { data } = await buildRivalClubsQuery(client, {
    excludeIds: ['mio-1', 'mio-2'],
  });

  const ids = data.map((c) => c.id);
  assert.ok(!ids.includes('mio-1'), 'un club propio no puede ofrecerse como rival');
  assert.ok(!ids.includes('mio-2'), 'un club propio no puede ofrecerse como rival');
  assert.deepEqual(ids, ['rival-1', 'rival-2', 'rival-3']);
});

test('la exclusión viaja en la consulta (.not), no en un filtro posterior', async () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, { excludeIds: ['mio-1'] });

  const enviado = q.calls.find(([metodo, col, op]) => metodo === 'not' && col === 'id' && op === 'in');
  assert.ok(enviado, 'la exclusión debe enviarse como filtro .not(id, in, ...)');
  assert.equal(enviado[3], '(mio-1)');
});

test('sin ids que excluir no se manda un filtro vacío, que sería sintaxis inválida', async () => {
  for (const vacio of [[], null, undefined, [null, undefined, '']]) {
    const client = { from: () => createFakeQuery(CLUBES) };
    const q = buildRivalClubsQuery(client, { excludeIds: vacio });
    const enviado = q.calls.find(([metodo]) => metodo === 'not');
    assert.equal(enviado, undefined, `con ${JSON.stringify(vacio)} no debe agregarse un .not vacío`);
    const { data } = await q;
    assert.equal(data.length, CLUBES.length);
  }
});

test('los ids repetidos se mandan una sola vez', () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, { excludeIds: ['mio-1', 'mio-1', 'mio-2'] });
  const enviado = q.calls.find(([metodo]) => metodo === 'not');
  assert.equal(enviado[3], '(mio-1,mio-2)');
});

test('la exclusión se mantiene aunque haya término de búsqueda', async () => {
  const client = createFakeClient([
    ...CLUBES,
    { id: 'mio-3', nombre: 'Deportivo Propio', verificado: false },
  ]);
  const { data } = await buildRivalClubsQuery(client, {
    excludeIds: ['mio-3'],
    query: 'Deportivo',
  });

  const ids = data.map((c) => c.id);
  assert.ok(!ids.includes('mio-3'), 'buscar por nombre no puede recuperar un club propio');
  assert.deepEqual(ids, ['rival-1']);
});

test('un término con espacios se recorta antes de buscar', () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, { query: '   Ñuñoa   ' });
  const enviado = q.calls.find(([metodo]) => metodo === 'or');
  assert.equal(enviado[1], 'nombre.ilike."%Ñuñoa%",slug.ilike."%nunoa%"');
});

test('un término vacío no agrega un ilike que no filtra nada', () => {
  for (const vacio of ['', '   ', null, undefined]) {
    const client = { from: () => createFakeQuery(CLUBES) };
    const q = buildRivalClubsQuery(client, { query: vacio });
    assert.equal(q.calls.find(([metodo]) => metodo === 'or'), undefined);
  }
});

test('región y comuna viajan en la consulta (.eq), no en un filtro posterior', async () => {
  const client = createFakeClient(CLUBES);
  const { data } = await buildRivalClubsQuery(client, { region: 'Metropolitana de Santiago' });
  assert.deepEqual(data.map((c) => c.id).sort(), ['rival-1', 'rival-2']);

  const client2 = createFakeClient(CLUBES);
  const { data: data2 } = await buildRivalClubsQuery(client2, { comuna: 'Ñuñoa' });
  assert.deepEqual(data2.map((c) => c.id), ['rival-1']);
});

test('sin región ni comuna no se agrega ningún .eq', () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, {});
  assert.equal(q.calls.find(([metodo]) => metodo === 'eq'), undefined);
});

test('el límite viaja a la consulta y los verificados van primero', () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, { limit: 5 });

  assert.ok(q.calls.some(([m, n]) => m === 'limit' && n === 5));
  const orden = q.calls.filter(([m]) => m === 'order');
  assert.deepEqual(orden[0], ['order', 'verificado', false]);
});

test('pide las columnas mínimas para pintar una tarjeta de rival', () => {
  const client = { from: () => createFakeQuery(CLUBES) };
  const q = buildRivalClubsQuery(client, {});
  const seleccion = q.calls.find(([m]) => m === 'select');
  assert.equal(seleccion[1], RIVAL_CLUB_COLUMNS);
  for (const col of ['id', 'nombre', 'foto_url', 'comuna']) {
    assert.ok(RIVAL_CLUB_COLUMNS.includes(col), `falta la columna ${col}`);
  }
});

test('la tarjeta de un rival trae SU tema, para no pintarla con el color del club propio', () => {
  // Dos clubes con temas distintos conviven en la misma pantalla: el carrusel
  // «Buscar rivales» vive dentro de «Mi club». Si el tema del rival no viaja
  // en la consulta, su tarjeta se pinta con el color de quien la mira.
  assert.ok(
    RIVAL_CLUB_COLUMNS.split(',')
      .map((c) => c.trim())
      .includes('tema'),
    `falta la columna tema en «${RIVAL_CLUB_COLUMNS}»`
  );
});

/* ── Qué estado vacío le toca al explorador ─────────────────────────────── */

test('en modo rival, «no vino ninguno» NUNCA es «no tienes clubes»', () => {
  // Regresión del 2026-10-21, encontrada usando la app: un integrante de
  // Atlético Ñuñoa entró a «Buscar rivales» y la pantalla le dijo «Todavía
  // no tienes clubes — crea tu club», dos toques después de ver su club en
  // la portada. La causa: `catalogoConClubes` se llamaba `hasAnyClub` y
  // significa «la consulta sin filtros trajo algo»; en modo rival esa
  // consulta excluye los clubes propios A PROPÓSITO.
  assert.equal(
    estadoDelExplorador({ cantidad: 0, modoRival: true, catalogoConClubes: false }),
    'sin-rivales',
  );
  // Y da igual lo que diga esa bandera: en modo rival no significa nada.
  assert.equal(
    estadoDelExplorador({ cantidad: 0, modoRival: true, catalogoConClubes: true }),
    'sin-rivales',
  );
});

test('fuera del modo rival el catálogo vacío sí invita a crear un club', () => {
  assert.equal(
    estadoDelExplorador({ cantidad: 0, catalogoConClubes: false }),
    'sin-clubes',
  );
  // Catálogo con clubes y cero resultados sin filtros no debería pasar
  // —es la misma consulta— pero si pasa, «no calza» miente menos que
  // «no existe».
  assert.equal(
    estadoDelExplorador({ cantidad: 0, catalogoConClubes: true }),
    'sin-resultados',
  );
});

test('con texto o filtros puestos, «no hay» es siempre «no calza»', () => {
  for (const modoRival of [false, true]) {
    assert.equal(
      estadoDelExplorador({ cantidad: 0, hayTexto: true, modoRival, catalogoConClubes: false }),
      'sin-resultados',
      'con búsqueda escrita el botón que corresponde es limpiar, no crear',
    );
    assert.equal(
      estadoDelExplorador({ cantidad: 0, hayFiltros: true, modoRival, catalogoConClubes: false }),
      'sin-resultados',
    );
  }
});

test('cargando y no-se-pudo-leer mandan sobre cualquier vacío', () => {
  assert.equal(estadoDelExplorador({ cargando: true, cantidad: 0 }), 'cargando');
  assert.equal(estadoDelExplorador({ error: true, cantidad: 0 }), 'error');
  // Un corte de red con la lista ya pintada tampoco puede leerse como vacío.
  assert.equal(estadoDelExplorador({ error: true, cantidad: 5 }), 'error');
  assert.equal(estadoDelExplorador({ cantidad: 5 }), 'con-filas');
  assert.equal(estadoDelExplorador(), 'sin-resultados');
});

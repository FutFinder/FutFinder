#!/usr/bin/env node
/**
 * Devolver a la tarjeta, de punta a punta, contra la base LOCAL y con un Flow
 * simulado (migración 221, Edge Function `devolver-pagos`).
 *
 * Levanta la función de verdad con Deno; sólo la API de Flow es de mentira
 * (`flow-simulado.ts`). Siembra pagos en `reversar` y comprueba, por la
 * puerta de afuera, que la función sólo pide lo que debe, no pide dos veces,
 * no reembolsa un pago que Flow no da por pagado por el mismo monto, y sólo
 * da algo por devuelto cuando Flow dice que se aceptó. Al final borra todo
 * lo que creó, también si algo falla, y deja la bandera como estaba.
 *
 * Sólo contra `supabase_db_futfinder-local`.
 * Uso: node scripts/devolver-pagos-local/probar.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CT = 'supabase_db_futfinder-local';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const URL_L = 'http://127.0.0.1:54321';
const MARCA = `devpagos${Date.now()}`;
const ESTADO = path.join(os.tmpdir(), `flow-devolver-${MARCA}.json`);
const PUERTO = 8821;
const SECRETO = randomBytes(24).toString('hex');

const sql = (t) => execFileSync('docker',
  ['exec', '-i', CT, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'],
  { input: t, encoding: 'utf8' }).trim();

if (execFileSync('docker', ['ps', '--filter', `name=^${CT}$`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim() !== CT) {
  console.error(`No está el contenedor ${CT}: esto sólo corre contra la base local.`);
  process.exit(1);
}
const SERVICE = execFileSync('docker', ['exec', 'supabase_storage_futfinder-local', 'printenv', 'SERVICE_KEY'], { encoding: 'utf8' }).trim();

let funcion = null;
let userId = null;
let banderaAntes = 'f';
const fallos = [];
const check = (nombre, ok, detalle = '') => {
  console.log(`${ok ? '✔' : '✖'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!ok) fallos.push(nombre);
};

function limpiar() {
  if (funcion) funcion.kill();
  try { fs.rmSync(ESTADO, { force: true }); } catch { /* da lo mismo */ }
  try {
    sql(`update public.feature_flags set activo = ${banderaAntes === 't' ? 'true' : 'false'} where nombre = 'devoluciones_automaticas';`);
    if (userId) {
      sql(`
        delete from public.notifications where user_id = '${userId}';
        delete from public.reembolsos where pago_id in (select id from public.pagos where user_id = '${userId}');
        delete from public.pagos where user_id = '${userId}';
        delete from auth.users where id = '${userId}';
      `);
    }
  } catch (e) { console.error('limpieza:', e.message); }
}

const estadoFlow = () => JSON.parse(fs.readFileSync(ESTADO, 'utf8'));
const cambiarFlow = (f) => { const e = estadoFlow(); f(e); fs.writeFileSync(ESTADO, JSON.stringify(e)); };
const pagoEstado = (orden) => sql(`select estado from public.pagos where orden_comercio = '${orden}';`);
const reembolsos = (orden) => sql(`select string_agg(r.estado, ',' order by r.created_at) from public.reembolsos r join public.pagos p on p.id = r.pago_id where p.orden_comercio = '${orden}';`);

try {
  const email = `${MARCA}@gmail.com`;
  const hs = { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
  const r = await fetch(`${URL_L}/auth/v1/admin/users`, { method: 'POST', headers: hs, body: JSON.stringify({ email, password: `Pr-${randomBytes(6).toString('hex')}Aa1!`, email_confirm: true }) });
  userId = (await r.json()).id;
  if (!userId) throw new Error('no se pudo crear el usuario de prueba');

  banderaAntes = sql(`select case when activo then 't' else 'f' end from public.feature_flags where nombre = 'devoluciones_automaticas';`);
  sql(`update public.feature_flags set activo = false where nombre = 'devoluciones_automaticas';`);

  // Pagos sembrados: todos `reversar`, cobrados hace 30 minutos.
  const pago = (orden, token, monto, payer = 'ana@correo.cl') => sql(`
    insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
    values ('${userId}', ${monto}, 'flow', '${orden}', 'reversar', '${token}', now() - interval '30 minutes',
            jsonb_build_object('payer', ${payer ? `'${payer}'` : 'null'}, 'amount', ${monto}));`);
  const P = {
    ok: ['DEV-OK', 'TOKENDEVOK0000000000', 31500],
    monto: ['DEV-MONTO', 'TOKENDEVMONTO00000000', 20000],
    nocobrado: ['DEV-NOCOBRADO', 'TOKENDEVNOCOBRADO0000', 10000],
    sincorreo: ['DEV-SINCORREO', 'TOKENDEVSINCORREO0000', 5000],
    rechazo: ['DEV-RECHAZO', 'TOKENDEVRECHAZO000000', 7000],
  };
  for (const [k, [o, t, m]] of Object.entries(P)) pago(o, t, m, k === 'sincorreo' ? null : 'ana@correo.cl');
  fs.writeFileSync(ESTADO, JSON.stringify({
    pagos: {
      [P.ok[1]]: { commerceOrder: P.ok[0], amount: P.ok[2], status: 2, payer: 'ana@correo.cl' },
      [P.monto[1]]: { commerceOrder: P.monto[0], amount: 15000, status: 2, payer: 'ana@correo.cl' }, // Flow cobró OTRO monto
      [P.nocobrado[1]]: { commerceOrder: P.nocobrado[0], amount: P.nocobrado[2], status: 4, payer: 'ana@correo.cl' }, // anulado
      [P.sincorreo[1]]: { commerceOrder: P.sincorreo[0], amount: P.sincorreo[2], status: 2, payer: 'ana@correo.cl' },
      [P.rechazo[1]]: { commerceOrder: P.rechazo[0], amount: P.rechazo[2], status: 2, payer: 'ana@correo.cl' },
    },
    reembolsos: {}, creados: [], falla: null,
  }));

  const env = {
    ...process.env,
    SUPABASE_URL: URL_L, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    FLOW_API_KEY: 'clave-de-prueba', FLOW_SECRET_KEY: 'secreto-de-prueba', FLOW_AMBIENTE: 'sandbox',
    FUNCTIONS_BASE_URL: 'https://ejemplo.futfinder.cl/functions/v1',
    DEVOLVER_PAGOS_SECRETO: SECRETO, ESTADO_FLOW: ESTADO,
  };
  funcion = spawn('deno', ['run', '--allow-all', path.join(AQUI, 'flow-simulado.ts'),
    path.join(RAIZ, 'supabase/functions/devolver-pagos/index.ts'), String(PUERTO)],
  { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  funcion.stderr.on('data', (d) => { logs += d; });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`la función no arrancó:\n${logs}`)), 30000);
    funcion.stdout.on('data', (d) => { if (String(d).includes('LISTO')) { clearTimeout(t); res(); } });
  });

  const pasada = (secreto = SECRETO) => fetch(`http://127.0.0.1:${PUERTO}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(secreto ? { 'x-devolver-secreto': secreto } : {}) }, body: '{}',
  });
  const aviso = (token) => fetch(`http://127.0.0.1:${PUERTO}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
  });

  // ── Las puertas ───────────────────────────────────────────────
  check('una pasada con un secreto equivocado contesta 401', (await pasada('x'.repeat(48))).status === 401);
  check('un secreto corto tampoco entra', (await pasada('corto')).status === 401);
  check('un aviso con basura contesta 400 y no molesta a Flow', (await aviso('no-es-un-token')).status === 400);
  check('un aviso de un token que no es nuestro contesta 400', (await aviso('TOKENQUENOEXISTE12345678')).status === 400);
  check('no se pidió nada a Flow por todo eso', estadoFlow().creados.length === 0);

  // ── Con la bandera apagada ────────────────────────────────────
  let res = await (await pasada()).json();
  check('con la bandera apagada la pasada no pide nada', res.pedidos?.revisados === 0 && estadoFlow().creados.length === 0, JSON.stringify(res.pedidos));

  // ── Con la bandera encendida ──────────────────────────────────
  sql(`update public.feature_flags set activo = true where nombre = 'devoluciones_automaticas';`);
  res = await (await pasada()).json();
  check('la pasada revisa los 5 pagos', res.pedidos?.revisados === 5, JSON.stringify(res.pedidos));
  check('pide los DOS que Flow da por pagados por el monto anotado (y a mano los otros 3)', res.pedidos?.pedidos === 2 && res.pedidos?.a_mano === 3 && estadoFlow().creados.length === 2, JSON.stringify(res.pedidos));
  const pedido = estadoFlow().creados.find((c) => c.commerceTrxId === P.ok[0]);
  check('y lo pide por el monto del pago y a quien pagó', Number(pedido.amount) === 31500 && pedido.receiverEmail === 'ana@correo.cl', `${pedido.amount} ${pedido.receiverEmail}`);
  check('con la transacción original y la URL de aviso', pedido.commerceTrxId === P.ok[0] && /\/devolver-pagos$/.test(pedido.urlCallBack), `${pedido.commerceTrxId} ${pedido.urlCallBack}`);
  check('el reembolso quedó «solicitado» y el pago sigue por devolver', reembolsos(P.ok[0]) === 'solicitado' && pagoEstado(P.ok[0]) === 'reversar');
  check('NO se reembolsó el que Flow cobró por otro monto', !reembolsos(P.monto[0]) && pagoEstado(P.monto[0]) === 'reversar');
  check('NI el que Flow no da por pagado', !reembolsos(P.nocobrado[0]));
  check('NI el que no tiene el correo de quien pagó', !reembolsos(P.sincorreo[0]));
  check('la persona recibió un aviso para aceptar por cada reembolso pedido', Number(sql(`select count(*) from public.notifications where user_id = '${userId}' and title = 'Acepta tu devolución';`)) === 2);

  // ── No se pide dos veces ──────────────────────────────────────
  const antes = estadoFlow().creados.length;
  await pasada(); await pasada();
  check('dos pasadas más no vuelven a pedir lo ya pedido', estadoFlow().creados.length === antes, `pedidos=${estadoFlow().creados.length}`);

  // ── Flow avisa ────────────────────────────────────────────────
  const tokenOk = Object.keys(estadoFlow().reembolsos).find((t) => estadoFlow().reembolsos[t].pedido.commerceTrxId === P.ok[0]);
  check('un aviso mientras Flow dice «created» no cambia nada', (await aviso(tokenOk)).status === 200 && pagoEstado(P.ok[0]) === 'reversar');
  cambiarFlow((e) => { e.reembolsos[tokenOk].status = 'accepted'; });
  check('Flow dice aceptado: el aviso deja el pago reversado', (await aviso(tokenOk)).status === 200 && pagoEstado(P.ok[0]) === 'reversado' && reembolsos(P.ok[0]) === 'aceptado', `${pagoEstado(P.ok[0])} ${reembolsos(P.ok[0])}`);
  check('y avisa a la persona', Number(sql(`select count(*) from public.notifications where user_id = '${userId}' and title = 'Devolución aceptada';`)) === 1);
  check('el aviso repetido no duplica nada', (await aviso(tokenOk)).status === 200 && Number(sql(`select count(*) from public.notifications where user_id = '${userId}' and title = 'Devolución aceptada';`)) === 1);

  // ── Rechazado ─────────────────────────────────────────────────
  const tokenRechazo = Object.keys(estadoFlow().reembolsos).find((t) => estadoFlow().reembolsos[t].pedido.commerceTrxId === P.rechazo[0]);
  cambiarFlow((e) => { e.reembolsos[tokenRechazo].status = 'rejected'; });
  check('Flow dice rechazado: queda para hacerlo a mano', (await aviso(tokenRechazo)).status === 200 && pagoEstado(P.rechazo[0]) === 'reversar' && reembolsos(P.rechazo[0]) === 'rechazado', reembolsos(P.rechazo[0]));
  const antesReintento = estadoFlow().creados.length;
  await pasada();
  check('el rechazado se vuelve a pedir (intento 2 de 3)', estadoFlow().creados.length === antesReintento + 1 && reembolsos(P.rechazo[0]) === 'rechazado,solicitado', reembolsos(P.rechazo[0]));

  // ── La red falla: no se reintenta a ciegas ────────────────────
  sql(`insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
       values ('${userId}', 4000, 'flow', 'DEV-RED', 'reversar', 'TOKENDEVRED0000000000', now() - interval '30 minutes', '{"payer":"ana@correo.cl"}');`);
  cambiarFlow((e) => { e.pagos.TOKENDEVRED0000000000 = { commerceOrder: 'DEV-RED', amount: 4000, status: 2, payer: 'ana@correo.cl' }; e.falla = 'red'; });
  res = await (await pasada()).json();
  check('si la red se corta al pedir, queda «dudoso» y NO se marca fallido', res.pedidos?.dudosos === 1 && reembolsos('DEV-RED') === 'creado', `${JSON.stringify(res.pedidos)} ${reembolsos('DEV-RED')}`);
  cambiarFlow((e) => { e.falla = null; });
  const antesRed = estadoFlow().creados.length;
  await pasada();
  check('y en la pasada siguiente NO se pide otra vez (podría devolver dos veces)', estadoFlow().creados.length === antesRed && reembolsos('DEV-RED') === 'creado');

  // ── Un «no» claro de Flow ─────────────────────────────────────
  sql(`insert into public.pagos (user_id, monto, proveedor, orden_comercio, estado, referencia_externa, pagado_at, datos)
       values ('${userId}', 3000, 'flow', 'DEV-NO', 'reversar', 'TOKENDEVNO000000000000', now() - interval '30 minutes', '{"payer":"ana@correo.cl"}');`);
  cambiarFlow((e) => { e.pagos.TOKENDEVNO000000000000 = { commerceOrder: 'DEV-NO', amount: 3000, status: 2, payer: 'ana@correo.cl' }; e.falla = 'rechaza'; });
  res = await (await pasada()).json();
  check('un «no» claro de Flow lo deja fallido', res.pedidos?.fallos === 1 && reembolsos('DEV-NO') === 'fallido', `${JSON.stringify(res.pedidos)} ${reembolsos('DEV-NO')}`);
  cambiarFlow((e) => { e.falla = null; });

  // ── Apagar la bandera detiene lo nuevo ────────────────────────
  sql(`update public.feature_flags set activo = false where nombre = 'devoluciones_automaticas';`);
  const antesApagar = estadoFlow().creados.length;
  res = await (await pasada()).json();
  check('con la bandera apagada otra vez no se pide nada nuevo', estadoFlow().creados.length === antesApagar && res.pedidos?.revisados === 0);

  check('ningún log trae un correo ni la clave secreta', !/@/.test(logs) && !/secreto-de-prueba/.test(logs), logs.trim().split('\n').slice(-2).join(' | '));
} catch (e) {
  fallos.push(e.message);
  console.error(e);
} finally {
  limpiar();
}

if (fallos.length) {
  console.error(`\n✖ ${fallos.length} fallo(s).`);
  process.exit(1);
}
console.log('\n✔ Las devoluciones sólo piden lo que corresponde, una vez, y sólo dan por devuelto lo que Flow dice aceptado.');
process.exit(0);

#!/usr/bin/env node
/**
 * Cargar saldo, de punta a punta, contra la base LOCAL y con un Flow
 * simulado (migración 219, Edge Functions `cargar-saldo` y
 * `flow-confirmacion`).
 *
 * Levanta las dos funciones de verdad con Deno; sólo la API de Flow es de
 * mentira (`flow-simulado.ts`). Crea un usuario de prueba, intenta cargar
 * saldo y ataca el flujo: montos malos, sin sesión, doble toque, cambio de
 * monto, un aviso falso, un cobro por otro monto y el aviso repetido. Al
 * final, borra todo lo que creó, también si algo falla.
 *
 * Sólo contra `supabase_db_futfinder-local`.
 * Uso: node scripts/cargar-saldo-local/probar.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CT = 'supabase_db_futfinder-local';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const URL_L = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9' +
  '.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9' +
  '.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const MARCA = `cargasaldo${Date.now()}`;
const ESTADO = path.join(os.tmpdir(), `flow-simulado-${MARCA}.json`);
const P_CARGA = 8811;
const P_AVISO = 8812;

const sql = (t) => execFileSync('docker',
  ['exec', '-i', CT, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'],
  { input: t, encoding: 'utf8' }).trim();

if (execFileSync('docker', ['ps', '--filter', `name=^${CT}$`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim() !== CT) {
  console.error(`No está el contenedor ${CT}: esto sólo corre contra la base local.`);
  process.exit(1);
}
const SERVICE = execFileSync('docker', ['exec', 'supabase_storage_futfinder-local', 'printenv', 'SERVICE_KEY'], { encoding: 'utf8' }).trim();

const hijos = [];
let userId = null;
const fallos = [];
const check = (nombre, ok, detalle = '') => {
  console.log(`${ok ? '✔' : '✖'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!ok) fallos.push(nombre);
};

function limpiar() {
  for (const h of hijos) h.kill();
  try { fs.rmSync(ESTADO, { force: true }); } catch { /* da lo mismo */ }
  if (!userId) return;
  try {
    sql(`
      delete from public.notifications where user_id = '${userId}';
      delete from public.balance_movimientos where user_id = '${userId}';
      delete from public.pagos where user_id = '${userId}';
      delete from public.autorizaciones_cobro where user_id = '${userId}';
      delete from public.reservas where organizador_id = '${userId}';
      delete from auth.users where id = '${userId}';
    `);
  } catch (e) { console.error('limpieza:', e.message); }
}

const saldo = () => Number(sql(`select coalesce(sum(monto), 0) from public.balance_movimientos where user_id = '${userId}';`));
const pagoDe = (orden) => sql(`select estado || '|' || monto from public.pagos where orden_comercio = '${orden}';`);
const estadoFlow = () => JSON.parse(fs.readFileSync(ESTADO, 'utf8'));
const marcarPagado = (token, status = 2, monto = null) => {
  const e = estadoFlow();
  e[token].status = status;
  if (monto !== null) e[token].amount = monto;
  fs.writeFileSync(ESTADO, JSON.stringify(e));
};

try {
  const email = `${MARCA}@gmail.com`;
  const pass = `Pr-${Math.random().toString(36).slice(2)}Aa1!`;
  const hs = { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
  let r = await fetch(`${URL_L}/auth/v1/admin/users`, { method: 'POST', headers: hs, body: JSON.stringify({ email, password: pass, email_confirm: true }) });
  userId = (await r.json()).id;
  r = await fetch(`${URL_L}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON }, body: JSON.stringify({ email, password: pass }) });
  const jwt = (await r.json()).access_token;
  if (!userId || !jwt) throw new Error('no se pudo crear el usuario de prueba');
  const hu = { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${jwt}` };
  // Una cuenta con más de 3 días, para probar los topes normales.
  sql(`update auth.users set created_at = now() - interval '30 days' where id = '${userId}';`);

  const base = {
    SUPABASE_URL: URL_L, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    FLOW_API_KEY: 'clave-de-prueba', FLOW_SECRET_KEY: 'secreto-de-prueba', FLOW_AMBIENTE: 'sandbox',
    FUNCTIONS_BASE_URL: 'https://ejemplo.futfinder.cl/functions/v1', ESTADO_FLOW: ESTADO,
  };
  fs.writeFileSync(ESTADO, '{}');
  const lanzar = (f, p) => {
    const h = spawn('deno', ['run', '--allow-all', path.join(AQUI, 'flow-simulado.ts'), path.join(RAIZ, 'supabase/functions', f, 'index.ts'), String(p)],
      { env: { ...process.env, ...base }, stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = '';
    h.stderr.on('data', (d) => { logs += d; });
    h.logs = () => logs;
    hijos.push(h);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`${f} no arrancó:\n${logs}`)), 30000);
      h.stdout.on('data', (d) => { if (String(d).includes('LISTO')) { clearTimeout(t); res(h); } });
    });
  };
  const hCarga = await lanzar('cargar-saldo', P_CARGA);
  const hAviso = await lanzar('flow-confirmacion', P_AVISO);

  const cargar = (cuerpo, headers = hu) => fetch(`http://127.0.0.1:${P_CARGA}/`, { method: 'POST', headers, body: JSON.stringify(cuerpo) });
  const avisar = (token) => fetch(`http://127.0.0.1:${P_AVISO}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });

  // ── Lo que no es un monto, o no cabe ──────────────────────────
  check('sin sesión contesta 401', (await cargar({ monto: 5000 }, { 'Content-Type': 'application/json' })).status === 401);
  for (const [monto, esperado] of [['5000', 400], [5000.5, 400], [-5000, 400], [0, 400], [null, 400]]) {
    check(`monto ${JSON.stringify(monto)} contesta ${esperado}`, (await cargar({ monto })).status === esperado);
  }
  let j = await (await cargar({ monto: 999 })).json();
  check('bajo el mínimo: lo rechaza la base y lo dice', j.ok === false && /mínima es \$1\.000/.test(j.reason), j.reason);
  j = await (await cargar({ monto: 160000 })).json();
  check('sobre el máximo: lo rechaza la base y lo dice', j.ok === false && /máxima es \$150\.000/.test(j.reason), j.reason);
  check('ningún rechazo dejó un pago', Number(sql(`select count(*) from public.pagos where user_id = '${userId}';`)) === 0);
  check('ni mandó nada a Flow', Object.keys(estadoFlow()).length === 0);

  // ── Una carga válida ──────────────────────────────────────────
  j = await (await cargar({ monto: 5000 })).json();
  check('una carga de $5.000 devuelve el enlace de Flow', j.ok === true && !!j.url && j.monto === 5000, JSON.stringify(j).slice(0, 120));
  const orden1 = j.ordenComercio;
  const token1 = new URL(j.url).searchParams.get('token');
  check('queda pendiente con el token anotado', pagoDe(orden1) === 'pendiente|5000'
    && sql(`select referencia_externa from public.pagos where orden_comercio = '${orden1}';`) === token1);
  check('Flow recibió el monto de la base y la orden', estadoFlow()[token1]?.amount === 5000 && estadoFlow()[token1]?.commerceOrder === orden1);

  // Doble toque: el mismo enlace, un solo cobro.
  j = await (await cargar({ monto: 5000 })).json();
  check('tocar dos veces devuelve el MISMO enlace', j.ok === true && new URL(j.url).searchParams.get('token') === token1, '');
  check('y no abre otro cobro en Flow', Object.keys(estadoFlow()).length === 1);

  // Cambiar el monto: se cierra el viejo y se arma uno nuevo.
  j = await (await cargar({ monto: 8000 })).json();
  const orden2 = j.ordenComercio;
  const token2 = j.url ? new URL(j.url).searchParams.get('token') : null;
  check('cambiar el monto arma un cobro nuevo por $8.000', j.ok === true && j.monto === 8000 && token2 && token2 !== token1, JSON.stringify(j).slice(0, 100));
  check('el cobro viejo quedó cerrado', /^(expirado|fallido)\|/.test(pagoDe(orden1)), pagoDe(orden1));
  check('hay un solo pendiente', Number(sql(`select count(*) from public.pagos where user_id = '${userId}' and estado = 'pendiente';`)) === 1);

  // ── El aviso ──────────────────────────────────────────────────
  check('un aviso falso (token que Flow no conoce) se rechaza', (await avisar('TOKENFALSOQUENOEXISTE1234567890')).status === 400);
  check('un aviso con basura se rechaza antes de preguntarle a Flow', (await avisar('no-es-un-token')).status === 400);
  check('un aviso mientras Flow dice «pendiente» no acredita nada', (await avisar(token2)).status === 200 && saldo() === 0);

  marcarPagado(token2, 2);
  check('Flow dice pagado: el aviso acredita', (await avisar(token2)).status === 200 && saldo() === 8000, `saldo=${saldo()}`);
  check('el pago quedó pagado', pagoDe(orden2) === 'pagado|8000');
  check('el movimiento quedó atado al pago', Number(sql(`select count(*) from public.balance_movimientos m join public.pagos p on p.id = m.pago_id where p.orden_comercio = '${orden2}' and m.tipo = 'carga' and m.metodo_carga = 'tarjeta';`)) === 1);
  check('avisó a la persona', Number(sql(`select count(*) from public.notifications where user_id = '${userId}' and type = 'balance_cargado';`)) === 1);
  check('el aviso repetido NO acredita otra vez', (await avisar(token2)).status === 200 && saldo() === 8000, `saldo=${saldo()}`);
  check('ni 5 avisos seguidos', (await Promise.all([1, 2, 3, 4, 5].map(() => avisar(token2)))).every((x) => x.status === 200) && saldo() === 8000, `saldo=${saldo()}`);

  // ── Un cobro por otro monto: no suma, queda por devolver ──────
  j = await (await cargar({ monto: 5000 })).json();
  const orden3 = j.ordenComercio;
  const token3 = new URL(j.url).searchParams.get('token');
  marcarPagado(token3, 2, 4000);
  check('Flow cobró $4.000 por una carga de $5.000: se acepta el aviso', (await avisar(token3)).status === 200);
  check('pero NO suma saldo', saldo() === 8000, `saldo=${saldo()}`);
  check('y queda por devolver', pagoDe(orden3) === 'reversar|5000', pagoDe(orden3));

  // ── Rechazado por el banco ────────────────────────────────────
  j = await (await cargar({ monto: 3000 })).json();
  const orden4 = j.ordenComercio;
  const token4 = new URL(j.url).searchParams.get('token');
  marcarPagado(token4, 3);
  check('el banco rechaza: el pago queda fallido y sin saldo', (await avisar(token4)).status === 200 && pagoDe(orden4).startsWith('fallido|') && saldo() === 8000);

  // ── Cargar PARA PAGAR UNA RESERVA (migración 222) ─────────────
  // El saldo es $8.000. La reserva cuesta $31.500: la base dice que faltan $23.500.
  const cancha = sql(`select ca.id from canchas_reservables ca join complejos c on c.id = ca.complejo_id where c.nombre = 'Complejo Deportivo Alameda' order by ca.nombre limit 1;`);
  const fecha = new Date(Date.now() + 25 * 864e5).toISOString().slice(0, 10);
  r = await fetch(`${URL_L}/rest/v1/rpc/crear_reserva`, { method: 'POST', headers: hu, body: JSON.stringify({ p_cancha_id: cancha, p_fecha: fecha, p_hora_inicio: '20:00', p_modalidad: 'completa', p_medio_pago: 'balance', p_n_jugadores: null, p_contacto_nombre: 'Prueba', p_contacto_telefono: '+56911112222', p_cobros: null }) });
  const reserva = await r.json();
  check('se crea una reserva completa por saldo', reserva.ok === true && reserva.total_jugador === 31500, JSON.stringify(reserva).slice(0, 100));
  j = await (await cargar({ reservaId: 'no-es-un-uuid' })).json();
  check('una reserva que no es un uuid se rechaza', j.ok === false);
  j = await (await cargar({ reservaId: reserva.reserva_id, monto: 99999 })).json();
  check('con reserva el monto lo pone la base (lo que falta), no el que manda el cliente', j.ok === true && j.monto === 23500, JSON.stringify(j).slice(0, 110));
  const ordenR = j.ordenComercio;
  const tokenR = new URL(j.url).searchParams.get('token');
  check('Flow recibió $23.500 con el asunto de pago de reserva', estadoFlow()[tokenR]?.amount === 23500);
  check('mientras no se paga, la reserva NO está confirmada', sql(`select estado from public.reservas where id = '${reserva.reserva_id}';`) !== 'confirmada');
  marcarPagado(tokenR, 2);
  check('Flow dice pagado: el aviso acredita Y paga la reserva', (await avisar(tokenR)).status === 200 && sql(`select estado from public.reservas where id = '${reserva.reserva_id}';`) === 'confirmada' && saldo() === 0, `saldo=${saldo()}`);
  check('el libro tiene la carga y el cobro de la reserva', Number(sql(`select count(*) from public.balance_movimientos where user_id = '${userId}' and ((tipo = 'carga' and monto = 23500) or (tipo = 'cobro_reserva' and monto = -31500));`)) === 2);
  check('el aviso repetido no cobra la reserva otra vez', (await avisar(tokenR)).status === 200 && saldo() === 0 && Number(sql(`select count(*) from public.balance_movimientos where user_id = '${userId}' and tipo = 'cobro_reserva';`)) === 1);
  j = await (await cargar({ reservaId: reserva.reserva_id })).json();
  check('una reserva ya pagada no se vuelve a cobrar', j.ok === false && /ya está pagada/.test(j.reason), j.reason);
  void ordenR;

  // ── Los límites, por la API ───────────────────────────────────
  sql(`insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values ('${userId}', 'carga', 198000, 'transferencia');`);
  j = await (await cargar({ monto: 10000 })).json();
  check('con saldo $198.000 no deja cargar $10.000 (tope $200.000)', j.ok === false && /no puede pasar de \$200\.000/.test(j.reason), j.reason);
  check('y dice cuánto sí', j.puedeCargarHasta === 2000, String(j.puedeCargarHasta));

  // Sin ningún dato de las claves en los logs.
  const logs = hCarga.logs() + hAviso.logs();
  check('ningún log trae el correo ni la clave secreta', !/@gmail\.com/.test(logs) && !/secreto-de-prueba/.test(logs), logs.trim().split('\n').slice(-2).join(' | '));

  const auditoria = JSON.parse(sql(`select public.auditar_saldos()::text;`));
  const alarmas = Object.keys(auditoria.hallazgos).filter((k) => k !== 'cargas_manuales_recientes');
  check('al final la auditoría de saldos no encuentra diferencias del usuario de prueba',
    !alarmas.some((k) => JSON.stringify(auditoria.hallazgos[k]).includes(userId)) || alarmas.every((k) => k === 'saldos_sobre_el_tope'),
    JSON.stringify(alarmas));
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
console.log('\n✔ Cargar saldo se defiende de cada intento y sólo acredita lo que Flow confirmó.');
process.exit(0);

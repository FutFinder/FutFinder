#!/usr/bin/env node
/**
 * Un pago REAL contra el sandbox de Flow, de punta a punta, con la base LOCAL.
 *
 * DESDE LA 222 TODO PAGO PASA POR EL SALDO: pagar una reserva con tarjeta es
 * cargar lo que falta al saldo (`cargar-saldo` con `reservaId`) y el servidor
 * la paga al acreditar. `pagar-reserva` ya no cobra. Este script prueba ESE
 * camino (antes llamaba a `pagar-reserva` y, con la 222, ya no habría dado
 * enlace).
 *
 * Qué hace: crea un usuario y una reserva completa «por saldo» (sin saldo, así
 * que queda esperando el pago) en la primera cancha del recinto de muestra,
 * levanta `cargar-saldo` y `flow-confirmacion` con Deno, pide el enlace a Flow
 * sandbox y te lo imprime. Pagas con la tarjeta de prueba de Flow. Tu Mac no
 * recibe el aviso de Flow, así que el script llama a `flow-confirmacion` cada
 * pocos segundos con el token; esa función le pregunta a Flow si quedó pagado,
 * igual que en producción. Al final comprueba: pago `pagado`, reserva
 * `confirmada`, y el saldo de vuelta en cero (lo cargado se usó en la cancha).
 * Con `--carga` prueba en cambio una carga simple de $1.000 (saldo = 1.000).
 * Borra todo lo que creó, también si algo falla.
 *
 * Requisitos: la base local arriba (Docker/Colima), Deno, y
 * `supabase/functions/.env` con FLOW_API_KEY, FLOW_SECRET_KEY y
 * FLOW_AMBIENTE=sandbox (llaves de SANDBOX; ese archivo no se sube a git).
 *
 * El enlace dura 15 minutos: abre el navegador antes de correrlo.
 * Uso: node scripts/pago-flow-local/probar.mjs [--carga | --cambio]
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const CT = 'supabase_db_futfinder-local';
const URL_L = 'http://127.0.0.1:54321';
// La clave anónima del stack local es siempre la misma y pública (ver scripts/web-local.mjs).
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9' +
  '.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9' +
  '.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const MARCA = `flowe2e${Date.now()}`;
// `--cambio`: pedir $1.000, volver sin pagar y pedir $2.000 (migración 227).
// Tiene que salir un enlace NUEVO por $2.000. No hay que pagar nada.
const CAMBIO = process.argv.includes('--cambio');
const SOLO_CARGA = CAMBIO || process.argv.includes('--carga');
const MONTO_CARGA = 1000;
// Flow rechaza dominios como .test y, desde el 2026-12-28, también casillas
// inventadas de gmail («1620 userEmail is not valid»): va el correo de contacto
// público de FutFinder con un sufijo por corrida. Se cambia con FLOW_PRUEBA_EMAIL.
const EMAIL = process.env.FLOW_PRUEBA_EMAIL || `futfindercl+${MARCA}@gmail.com`;

const sql = (t) => execFileSync('docker',
  ['exec', '-i', CT, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'],
  { input: t, encoding: 'utf8' }).trim();
const hijos = [];
let userId = null;

function limpiar() {
  for (const h of hijos) h.kill();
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
const salir = (codigo) => { limpiar(); process.exit(codigo); };
process.on('SIGINT', () => salir(130));

try {
  if (execFileSync('docker', ['ps', '--filter', `name=^${CT}$`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim() !== CT) {
    console.error(`No está el contenedor ${CT}: esto sólo corre contra la base local.`);
    process.exit(1);
  }
  const SERVICE = execFileSync('docker', ['exec', 'supabase_storage_futfinder-local', 'printenv', 'SERVICE_KEY'], { encoding: 'utf8' }).trim();
  const envFlow = {};
  for (const l of fs.readFileSync(path.join(RAIZ, 'supabase/functions/.env'), 'utf8').split('\n')) {
    const i = l.indexOf('=');
    if (i > 0) envFlow[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  if (envFlow.FLOW_AMBIENTE !== 'sandbox') {
    console.error('FLOW_AMBIENTE tiene que ser sandbox en supabase/functions/.env');
    process.exit(1);
  }

  const pass = `Pr-${Math.random().toString(36).slice(2)}Aa1!`;
  const hs = { 'Content-Type': 'application/json', apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
  let r = await fetch(`${URL_L}/auth/v1/admin/users`, { method: 'POST', headers: hs, body: JSON.stringify({ email: EMAIL, password: pass, email_confirm: true }) });
  const user = await r.json();
  userId = user.id;
  if (!userId) throw new Error('no se creó el usuario: ' + JSON.stringify(user));
  r = await fetch(`${URL_L}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON }, body: JSON.stringify({ email: EMAIL, password: pass }) });
  const jwt = (await r.json()).access_token;
  if (!jwt) throw new Error('sin sesión');
  const hu = { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${jwt}` };

  let reserva = null;
  if (!SOLO_CARGA) {
    const cancha = sql(`select ca.id from canchas_reservables ca join complejos c on c.id = ca.complejo_id where c.nombre = 'Complejo Deportivo Alameda' order by ca.nombre limit 1;`);
    if (!cancha) throw new Error('falta el recinto de muestra en la base local');
    const fecha = new Date(Date.now() + 25 * 864e5).toISOString().slice(0, 10);
    r = await fetch(`${URL_L}/rest/v1/rpc/crear_reserva`, {
      method: 'POST', headers: hu,
      // Igual que la app desde la 222: siempre `balance`; sin saldo queda esperando el pago.
      body: JSON.stringify({ p_cancha_id: cancha, p_fecha: fecha, p_hora_inicio: '20:00', p_modalidad: 'completa', p_medio_pago: 'balance', p_n_jugadores: null, p_contacto_nombre: 'Prueba Flow', p_contacto_telefono: '+56911112222', p_cobros: null }),
    });
    reserva = await r.json();
    if (!reserva.reserva_id) throw new Error('crear_reserva: ' + JSON.stringify(reserva));
    console.log(`Reserva creada: total ${reserva.total_jugador} (cancha más cargo por servicio de ${reserva.cargo_servicio}).`);
  }

  const base = {
    SUPABASE_URL: URL_L, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    FLOW_API_KEY: envFlow.FLOW_API_KEY, FLOW_SECRET_KEY: envFlow.FLOW_SECRET_KEY,
    FLOW_AMBIENTE: 'sandbox', FUNCTIONS_BASE_URL: 'https://ejemplo.futfinder.cl/functions/v1',
    APP_RETORNO_URL: 'https://www.futfinder.cl',
  };
  const lanzar = (f, p) => {
    const h = spawn('deno', ['run', '--allow-all', path.join(AQUI, 'servir.ts'), path.join(RAIZ, 'supabase/functions', f, 'index.ts'), String(p)],
      { env: { ...process.env, ...base }, stdio: ['ignore', 'pipe', 'inherit'] });
    hijos.push(h);
    return h;
  };
  lanzar('cargar-saldo', 8801);
  lanzar('flow-confirmacion', 8802);
  await new Promise((res) => setTimeout(res, 6000));

  r = await fetch('http://127.0.0.1:8801/', { method: 'POST', headers: hu, body: JSON.stringify(SOLO_CARGA ? { monto: MONTO_CARGA } : { reservaId: reserva.reserva_id }) });
  const pago = await r.json();
  if (!pago.url) throw new Error('cargar-saldo no dio enlace: ' + JSON.stringify(pago));
  if (CAMBIO) {
    const pedir = async (monto) => (await fetch('http://127.0.0.1:8801/', { method: 'POST', headers: hu, body: JSON.stringify({ monto }) })).json();
    const otro = await pedir(2000);
    const mismo = await pedir(2000);
    console.log(`$1.000 → ${pago.monto} · $2.000 → ${otro.monto} · repetir $2.000 → ${mismo.monto}`);
    const bienCambio = Number(pago.monto) === 1000 && Number(otro.monto) === 2000
      && !!otro.url && otro.url !== pago.url && mismo.url === otro.url;
    console.log(bienCambio
      ? '✔ Otro monto da un enlace nuevo, y repetir el mismo reutiliza el enlace.'
      : '✖ No quedó como debía: ' + JSON.stringify({ otro, mismo }));
    salir(bienCambio ? 0 : 1);
  }
  const token = new URL(pago.url).searchParams.get('token');
  console.log(`\nPaga aquí (tienes 15 minutos):\n${pago.url}\nOrden ${pago.ordenComercio} · $${pago.monto} · ${pago.ambiente}\nEsperando el pago...`);

  const limite = Date.now() + 14 * 60 * 1000;
  let estado = '';
  while (Date.now() < limite) {
    await new Promise((res) => setTimeout(res, 5000));
    await fetch('http://127.0.0.1:8802/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {});
    estado = sql(`select estado from public.pagos where id = '${pago.pagoId}';`);
    if (estado !== 'pendiente') break;
  }
  const saldo = Number(sql(`select coalesce(sum(monto), 0) from public.balance_movimientos where user_id = '${userId}';`) || 0);
  let bien;
  if (SOLO_CARGA) {
    console.log(`\nPago: ${estado} · Saldo: ${saldo}`);
    bien = estado === 'pagado' && saldo === MONTO_CARGA;
    console.log(bien ? '✔ La carga se acreditó en el saldo.' : '✖ La carga no quedó acreditada (¿no se pagó a tiempo?).');
  } else {
    const estadoReserva = sql(`select estado from public.reservas where id = '${reserva.reserva_id}';`);
    console.log(`\nPago: ${estado} · Reserva: ${estadoReserva} · Saldo después: ${saldo}`);
    bien = estado === 'pagado' && estadoReserva === 'confirmada' && saldo === 0;
    console.log(bien
      ? '✔ La carga se acreditó, pagó la reserva y la reserva quedó confirmada.'
      : '✖ No quedó como debía (¿no se pagó a tiempo? Si el pago está pagado y la reserva no, mira la 222).');
  }
  salir(bien ? 0 : 1);
} catch (e) {
  console.error(e.message || e);
  salir(1);
}

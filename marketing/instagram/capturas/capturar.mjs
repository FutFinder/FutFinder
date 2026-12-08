#!/usr/bin/env node
/*
 * Saca capturas REALES de la app para las piezas de Instagram: la app web
 * corriendo contra la base local, con una cuenta demo, a tamaño de teléfono
 * (390×844) y a 3× de resolución (1170×2532, como un iPhone).
 *
 * Antes:
 *   1. El stack local de Supabase levantado y los datos demo cargados:
 *      node marketing/instagram/capturas/cargar-demo.mjs
 *   2. La app web contra la base local en APP_URL (por omisión
 *      http://localhost:8090). Ver capturas/README.md: se levanta desde una
 *      copia del repo para no apartar el .env de la carpeta de trabajo.
 *
 *   node marketing/instagram/capturas/capturar.mjs            # todas las tomas
 *   node marketing/instagram/capturas/capturar.mjs inicio      # solo esas
 *
 * Las tomas están en tomas.mjs. La salida va a
 * marketing/instagram/salida/capturas/<toma>.png (no se versiona) y las
 * piezas la usan desde ahí.
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TOMAS } from './tomas.mjs';
import { CLAVE_DEMO } from './clave-demo.mjs';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = process.env.APP_URL || 'http://localhost:8090';
const SUPA = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const ANCHO = 390, ALTO = 844, ESCALA = 3;

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(APP)) {
  console.error(`capturar.mjs es solo para la app local, y ${APP} no lo es.`);
  process.exit(1);
}

const pedidas = process.argv.slice(2);
const tomas = pedidas.length ? TOMAS.filter((t) => pedidas.includes(t.nombre)) : TOMAS;
if (!tomas.length) { console.error('No hay tomas con esos nombres. Mira tomas.mjs.'); process.exit(1); }

const salida = resolve('marketing/instagram/salida/capturas');
mkdirSync(salida, { recursive: true });

async function sesion(cuenta) {
  const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${cuenta}@demo.futfinder.test`, password: CLAVE_DEMO }),
  });
  if (!r.ok) throw new Error(`No pude entrar como ${cuenta}: ${r.status} ${await r.text()}`);
  return r.json();
}

// ---------- Chrome por DevTools ----------
const perfil = mkdtempSync(join(tmpdir(), 'futfinder-capturas-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`,
  '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((ok, mal) => {
  let buf = '';
  const t = setTimeout(() => mal(new Error('Chrome no abrió DevTools')), 20000);
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(t); ok(m[1]); }
  });
});
const ws = new WebSocket(wsUrl);
await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
let sig = 1;
const pend = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) {
    const { ok, mal } = pend.get(m.id);
    pend.delete(m.id);
    m.error ? mal(new Error(m.error.message)) : ok(m.result);
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((ok, mal) => {
  const id = sig++;
  pend.set(id, { ok, mal });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
const pag = (m, p) => cdp(m, p, sessionId);
const js = async (expression) => (await pag('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

await pag('Page.enable');
await pag('Emulation.setDeviceMetricsOverride', { width: ANCHO, height: ALTO, deviceScaleFactor: ESCALA, mobile: true });
await pag('Emulation.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
await pag('Emulation.setTimezoneOverride', { timezoneId: 'America/Santiago' });
// El teléfono «está» en Ñuñoa, para que la app calcule distancias y no pida
// activar la ubicación.
await cdp('Browser.grantPermissions', { origin: APP, permissions: ['geolocation'] });
await pag('Emulation.setGeolocationOverride', { latitude: -33.4569, longitude: -70.5977, accuracy: 30 });

// {partido:Título} y {club:slug} se cambian por su id en la base local.
const DB = process.env.DB_CONTENEDOR || 'supabase_db_futfinder-local';
function resolverRuta(ruta) {
  return ruta.replace(/\{(partido|club):([^}]+)\}/g, (_, tipo, valor) => {
    const sql = tipo === 'partido'
      ? `select id from public.matches where titulo = '${valor.replace(/'/g, "''")}' and descripcion like '%[demo]%' limit 1`
      : `select id from public.clubs where slug = '${valor.replace(/'/g, "''")}' limit 1`;
    const id = execFileSync('docker', ['exec', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atc', sql]).toString().trim();
    if (!id) throw new Error(`No encontré ${tipo} «${valor}» en la base local. ¿Cargaste los datos demo?`);
    return id;
  });
}

let cuentaActual = null;
async function entrarComo(cuenta) {
  if (cuentaActual === cuenta) return;
  const s = await sesion(cuenta);
  await pag('Page.navigate', { url: `${APP}/Splash` });
  await espera(1500);
  await js(`localStorage.clear();
    localStorage.setItem('futfinder.avisoCookies', '2026-11-19');
    localStorage.setItem('sb-127-auth-token', ${JSON.stringify(JSON.stringify(s))});
    true`);
  cuentaActual = cuenta;
}

// Hace clic en el elemento visible más pequeño que contiene el texto.
const clicTexto = (texto) => js(`(() => {
  const t = ${JSON.stringify(texto)};
  const els = [...document.querySelectorAll('body *')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && r.height && (e.innerText || '').trim().includes(t);
  });
  const el = els.sort((a, b) => a.innerText.length - b.innerText.length)[0];
  if (!el) return false;
  el.click();
  return true;
})()`);

try {
  for (const toma of tomas) {
    if (toma.sinSesion) {
      await pag('Page.navigate', { url: `${APP}/Splash` });
      await espera(1500);
      await js(`localStorage.clear(); localStorage.setItem('futfinder.avisoCookies', '2026-11-19'); true`);
      cuentaActual = null;
    } else {
      await entrarComo(toma.cuenta || 'matias');
    }
    await pag('Page.navigate', { url: `${APP}${resolverRuta(toma.ruta)}` });
    await espera(toma.espera ?? 6000);
    for (const paso of toma.pasos || []) {
      if (paso.clic && !(await clicTexto(paso.clic))) throw new Error(`${toma.nombre}: no encontré «${paso.clic}»`);
      if (paso.scroll) await js(`(() => { const s = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== 'visible'); (s.at(-1) || document.scrollingElement).scrollBy(0, ${paso.scroll}); return true; })()`);
      await espera(paso.espera ?? 1500);
    }
    // Sin distinguir mayúsculas: la app pone varios títulos en versalitas por CSS.
    if (toma.debeDecir && !(await js(`document.body.innerText.toLowerCase().includes(${JSON.stringify(toma.debeDecir.toLowerCase())})`))) {
      const { data } = await pag('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(salida, `${toma.nombre}-FALLO.png`), Buffer.from(data, 'base64'));
      throw new Error(`${toma.nombre}: la pantalla no dice «${toma.debeDecir}». ¿Cambió la app o faltan datos demo?`);
    }
    const { data } = await pag('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(salida, `${toma.nombre}.png`), Buffer.from(data, 'base64'));
    console.log(`✓ ${toma.nombre}`);
  }
} finally {
  ws.close();
  chrome.kill();
}
console.log(`\nListo en ${salida}`);

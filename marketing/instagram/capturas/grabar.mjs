#!/usr/bin/env node
/*
 * Graba la app REAL mientras se usa sola: abre la app web local con una
 * cuenta demo, ejecuta un guion (tocar, escribir, desplazarse) a ritmo de
 * persona y guarda el video de la pantalla tal cual, sin dibujar nada.
 *
 *   node marketing/instagram/capturas/grabar.mjs publicar
 *
 * Los guiones están en guiones.mjs. Sale:
 *   marketing/instagram/salida/grabaciones/<guion>.mp4   (1170×2532, 30 fps)
 *   marketing/instagram/salida/grabaciones/<guion>.json  (segundo en que empieza cada marca)
 *   marketing/instagram/salida/grabaciones/<guion>-<marca>.png (captura en cada marca, para revisar)
 *
 * Mismas condiciones que capturar.mjs: stack local, datos demo y la app web
 * contra la base local en APP_URL (ver capturas/README.md). Ojo: el guion
 * «publicar» PUBLICA un partido en la base LOCAL; cargar-demo.mjs lo borra
 * la próxima vez (lleva [demo] en la descripción).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GUIONES } from './guiones.mjs';
import { CLAVE_DEMO } from './clave-demo.mjs';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = process.env.APP_URL || 'http://localhost:8090';
const SUPA = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(APP)) { console.error('Solo la app local.'); process.exit(1); }

const nombre = process.argv[2];
const guion = GUIONES[nombre];
if (!guion) { console.error(`Guiones: ${Object.keys(GUIONES).join(', ')}`); process.exit(1); }

const salida = resolve('marketing/instagram/salida/grabaciones');
mkdirSync(salida, { recursive: true });
const cuadrosDir = mkdtempSync(join(tmpdir(), 'futfinder-grabacion-'));

// ---------- Chrome ----------
const perfil = mkdtempSync(join(tmpdir(), 'futfinder-grab-perfil-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--hide-scrollbars', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((ok, mal) => {
  let buf = '';
  const t = setTimeout(() => mal(new Error('Chrome no abrió DevTools')), 20000);
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
});
const ws = new WebSocket(wsUrl);
await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
let sig = 1;
const pend = new Map();
const oyentes = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { const { ok, mal } = pend.get(m.id); pend.delete(m.id); m.error ? mal(new Error(m.error.message)) : ok(m.result); }
  else if (m.method) oyentes.forEach((f) => f(m));
});
const cdp = (method, params = {}, sessionId) => new Promise((ok, mal) => {
  const id = sig++; pend.set(id, { ok, mal }); ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
const pag = (m, p) => cdp(m, p, sessionId);
const js = async (expression) => {
  const r = await pag('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'error en la página');
  return r.result?.value;
};
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

await pag('Page.enable');
await pag('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await pag('Emulation.setTimezoneOverride', { timezoneId: 'America/Santiago' });
await cdp('Browser.grantPermissions', { origin: APP, permissions: ['geolocation'] });
// Por omisión el teléfono «está» en el Estadio Nacional (Ñuñoa): un lugar
// público, para que «Usar mi ubicación» no muestre la dirección de una casa.
const [lat, lng] = guion.ubicacion || [-33.4646, -70.6107];
await pag('Emulation.setGeolocationOverride', { latitude: lat, longitude: lng, accuracy: 30 });

// Sesión de la cuenta demo.
const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
  method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `${guion.cuenta || 'matias'}@demo.futfinder.test`, password: CLAVE_DEMO }),
});
if (!r.ok) throw new Error(`No pude entrar: ${r.status}`);
const sesion = await r.json();
await pag('Page.navigate', { url: `${APP}/Splash` });
await espera(1500);
await js(`localStorage.clear(); localStorage.setItem('futfinder.avisoCookies','2026-11-19');
  localStorage.setItem('sb-127-auth-token', ${JSON.stringify(JSON.stringify(sesion))}); true`);
await pag('Page.navigate', { url: `${APP}${guion.ruta}` });
await espera(guion.espera ?? 7000);

// ---------- Acciones ----------
// Busca el elemento visible más chico que contenga el texto (n = cuál, si hay varios).
const buscar = (texto, n = 0) => `(() => {
  const t = ${JSON.stringify(texto)};
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const todos = [...document.querySelectorAll('body *')].filter((e) => vis(e) && (e.innerText || '').trim().includes(t));
  const hojas = todos.filter((e) => !todos.some((o) => o !== e && e.contains(o)));
  return hojas[${n}] || null;
})()`;
// El elemento visible cuyo texto es exactamente ese (para botones que comparten palabras con un título).
const exacto = (texto) => `([...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && (e.innerText || '').trim() === ${JSON.stringify(texto)}; }).pop() || null)`;
const porEtiqueta = (etiqueta, n = 0) => `([...document.querySelectorAll('[aria-label]')].filter((e) => e.getAttribute('aria-label') === ${JSON.stringify(etiqueta)})[${n}] || null)`;
const porPlaceholder = (ph) => `(document.querySelector('[placeholder=${JSON.stringify(ph)}]'))`;

async function existe(expr) { return js(`!!${expr}`); }
async function centrar(expr) {
  await js(`(() => { const e = ${expr}; if (!e) return false; e.scrollIntoView({ block: 'center', behavior: 'smooth' }); return true; })()`);
  await espera(700);
}
async function tocar(expr, desc) {
  const p = await js(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!p) throw new Error(`No encontré ${desc}`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await pag('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }
}
async function escribir(expr, texto, { reemplazar = false } = {}) {
  await tocar(expr, 'el campo');
  await espera(250);
  if (reemplazar) await js(`(() => { const e = ${expr}; e.select && e.select(); return true; })()`);
  for (const ch of texto) {
    await pag('Input.insertText', { text: ch });
    await espera(55 + Math.random() * 45);
  }
}

// ---------- Grabación ----------
const cuadros = [];
let inicio = null;
oyentes.push(async (m) => {
  if (m.method !== 'Page.screencastFrame') return;
  const { data, metadata, sessionId: sid } = m.params;
  const t = metadata.timestamp;
  if (inicio === null) inicio = t;
  const archivo = join(cuadrosDir, `${String(cuadros.length).padStart(5, '0')}.jpg`);
  writeFileSync(archivo, Buffer.from(data, 'base64'));
  cuadros.push({ archivo, t: t - inicio });
  pag('Page.screencastFrameAck', { sessionId: sid }).catch(() => {});
});

const marcas = {};
const ahora = () => (inicio === null ? 0 : Date.now() / 1000 - inicioReloj);
let inicioReloj = 0;
await pag('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
inicioReloj = Date.now() / 1000;
await espera(800);

const ctx = { js, espera, existe, centrar, tocar, escribir, buscar, exacto, porEtiqueta, porPlaceholder,
  marca: async (m) => {
    marcas[m] = Number(ahora().toFixed(2));
    const { data } = await pag('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(salida, `${nombre}-${m}.png`), Buffer.from(data, 'base64'));
    console.log(`· ${m} @ ${marcas[m]} s`);
  } };
try {
  await guion.pasos(ctx);
  await espera(1200);
} finally {
  await pag('Page.stopScreencast').catch(() => {});
  ws.close();
  chrome.kill();
}

// ---------- Video ----------
// El screencast solo manda cuadros cuando la pantalla cambia: cada cuadro dura
// hasta que llega el siguiente.
const fin = ahora();
const lista = cuadros.map((c, i) => {
  const dur = (i + 1 < cuadros.length ? cuadros[i + 1].t : fin) - c.t;
  return `file '${c.archivo}'\nduration ${Math.max(dur, 0.001).toFixed(3)}`;
}).join('\n') + `\nfile '${cuadros.at(-1).archivo}'\n`;
writeFileSync(join(cuadrosDir, 'lista.txt'), lista);
const mp4 = join(salida, `${nombre}.mp4`);
const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(cuadrosDir, 'lista.txt'),
  '-vf', 'fps=30,scale=1170:2532:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '16', mp4], { stdio: 'inherit' });
if (f.status !== 0) process.exit(1);
writeFileSync(join(salida, `${nombre}.json`), JSON.stringify({ duracion: Number(fin.toFixed(2)), marcas }, null, 2));
rmSync(cuadrosDir, { recursive: true, force: true });
console.log(`✓ ${mp4} (${fin.toFixed(1)} s, ${cuadros.length} cuadros)`);

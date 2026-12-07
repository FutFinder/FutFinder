#!/usr/bin/env node
/**
 * Convierte las piezas HTML de una semana en archivos listos para Instagram.
 *
 *   node marketing/instagram/render.mjs marketing/instagram/semanas/2026-12-01
 *   node marketing/instagram/render.mjs <carpeta> <pieza.html>   (sólo una)
 *
 * Cada HTML declara qué es con <meta name="pieza">:
 *   - content="carrusel": cada <section class="slide"> sale como un PNG de 1080×1350.
 *   - content="panorama" y <meta name="posts" content="3">: un solo lienzo de
 *     3×1012 + 68 px de ancho que se parte en 3 PNG de 1080×1350; en la grilla
 *     del perfil (recorte 3:4) se ven como una sola imagen continua.
 *   - content="reel" y <meta name="duracion" content="12">: un MP4 de 1080×1920
 *     a 30 cuadros por segundo, sin audio (el audio se elige en Instagram).
 *
 * Usa el Google Chrome instalado (por el protocolo de DevTools) y ffmpeg.
 * La salida queda en marketing/instagram/salida/<semana>/, que no se versiona.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FPS = 30;

const [carpetaArg, soloArg] = process.argv.slice(2);
if (!carpetaArg) {
  console.error('Uso: node marketing/instagram/render.mjs <carpeta-de-la-semana> [pieza.html]');
  process.exit(1);
}
const carpeta = resolve(carpetaArg);
const salida = resolve('marketing/instagram/salida', basename(carpeta));
mkdirSync(salida, { recursive: true });

const piezas = readdirSync(carpeta)
  .filter((f) => f.endsWith('.html') && (!soloArg || f === soloArg))
  .sort();
if (!piezas.length) {
  console.error('No hay piezas .html en', carpeta);
  process.exit(1);
}
if (spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.error('Falta ffmpeg: brew install ffmpeg');
  process.exit(1);
}

// ---------- Chrome por DevTools ----------
const perfil = mkdtempSync(join(tmpdir(), 'futfinder-ig-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${perfil}`,
  '--allow-file-access-from-files',
  '--hide-scrollbars',
  '--force-device-scale-factor=1',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wsUrl = await new Promise((ok, mal) => {
  let buf = '';
  const t = setTimeout(() => mal(new Error('Chrome no abrió DevTools')), 20000);
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(t); ok(m[1]); }
  });
});

const browser = new WebSocket(wsUrl);
await new Promise((ok) => browser.addEventListener('open', ok, { once: true }));
let siguienteId = 1;
const pendientes = new Map();
const esperandoEvento = new Map();
browser.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pendientes.has(msg.id)) {
    const { ok, mal } = pendientes.get(msg.id);
    pendientes.delete(msg.id);
    msg.error ? mal(new Error(msg.error.message)) : ok(msg.result);
  } else if (msg.method && esperandoEvento.has(msg.method)) {
    esperandoEvento.get(msg.method)();
    esperandoEvento.delete(msg.method);
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((ok, mal) => {
    const id = siguienteId++;
    pendientes.set(id, { ok, mal });
    browser.send(JSON.stringify({ id, method, params, sessionId }));
  });
const evento = (method) => new Promise((ok) => esperandoEvento.set(method, ok));

const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
const pag = (m, p) => cdp(m, p, sessionId);
await pag('Page.enable');

async function abrir(archivo, ancho, alto) {
  await pag('Emulation.setDeviceMetricsOverride', { width: ancho, height: alto, deviceScaleFactor: 1, mobile: false });
  const cargado = evento('Page.loadEventFired');
  await pag('Page.navigate', { url: pathToFileURL(archivo).href });
  await cargado;
  await pag('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true });
}

async function captura(clip) {
  const { data } = await pag('Page.captureScreenshot', {
    format: 'png',
    clip: { ...clip, scale: 1 },
    captureBeyondViewport: true,
  });
  return Buffer.from(data, 'base64');
}

function meta(html, nombre) {
  const m = html.match(new RegExp(`<meta\\s+name="${nombre}"\\s+content="([^"]+)"`));
  return m ? m[1] : null;
}

// ---------- Piezas ----------
try {
  for (const pieza of piezas) {
    const archivo = join(carpeta, pieza);
    const html = readFileSync(archivo, 'utf8');
    const tipo = meta(html, 'pieza');
    const nombre = pieza.replace(/\.html$/, '');

    if (tipo === 'carrusel') {
      const slides = (html.match(/<section class="slide/g) || []).length;
      await abrir(archivo, 1080, 1350);
      for (let i = 0; i < slides; i++) {
        const png = await captura({ x: 0, y: i * 1350, width: 1080, height: 1350 });
        writeFileSync(join(salida, `${nombre}-${String(i + 1).padStart(2, '0')}.png`), png);
      }
      console.log(`✓ ${nombre}: ${slides} slides`);
    } else if (tipo === 'panorama') {
      // Una sola imagen que se parte en N posts para la grilla del perfil.
      // La grilla muestra cada post de 1080×1350 recortado a 3:4: sólo los
      // 1012 px del centro. El lienzo mide N×1012 + 68 de ancho (34 px de
      // sangrado por lado) y cada post toma 1080 px desde i×1012, así las
      // partes visibles en la grilla quedan pegadas una a la otra.
      const posts = Number(meta(html, 'posts') || 3);
      const VISIBLE = 1012;
      const SANGRADO = 34;
      await abrir(archivo, posts * VISIBLE + 2 * SANGRADO, 1350);
      for (let i = 0; i < posts; i++) {
        const png = await captura({ x: i * VISIBLE, y: 0, width: 1080, height: 1350 });
        writeFileSync(join(salida, `${nombre}-${String(i + 1).padStart(2, '0')}.png`), png);
      }
      console.log(`✓ ${nombre}: ${posts} posts que forman una sola imagen`);
    } else if (tipo === 'reel') {
      const duracion = Number(meta(html, 'duracion') || 10);
      const cuadros = Math.round(duracion * FPS);
      const tmp = mkdtempSync(join(tmpdir(), 'futfinder-reel-'));
      await abrir(archivo, 1080, 1920);
      for (let f = 0; f < cuadros; f++) {
        await pag('Runtime.evaluate', { expression: `window.__seek(${(f * 1000) / FPS})` });
        const png = await captura({ x: 0, y: 0, width: 1080, height: 1920 });
        writeFileSync(join(tmp, `${String(f).padStart(5, '0')}.png`), png);
      }
      // Portada (cuadro de la portada que declara la pieza, o el primero).
      const portadaMs = Number(meta(html, 'portada') || 0);
      await pag('Runtime.evaluate', { expression: `window.__seek(${portadaMs})` });
      writeFileSync(join(salida, `${nombre}-portada.png`), await captura({ x: 0, y: 0, width: 1080, height: 1920 }));

      const r = spawnSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-framerate', String(FPS), '-i', join(tmp, '%05d.png'),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        join(salida, `${nombre}.mp4`),
      ], { stdio: 'inherit' });
      rmSync(tmp, { recursive: true, force: true });
      if (r.status !== 0) throw new Error(`ffmpeg falló en ${nombre}`);
      console.log(`✓ ${nombre}: ${duracion} s, ${cuadros} cuadros`);
    } else {
      console.warn(`· ${pieza}: sin <meta name="pieza">, se salta`);
    }
  }
  console.log(`\nListo en ${salida}`);
} finally {
  browser.close();
  const cerrado = new Promise((ok) => chrome.once('exit', ok));
  chrome.kill();
  await cerrado;
  rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

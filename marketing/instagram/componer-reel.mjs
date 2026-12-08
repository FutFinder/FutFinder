#!/usr/bin/env node
/*
 * Arma un Reel con una GRABACIÓN REAL de la app (capturas/grabar.mjs) dentro
 * de las capas de marca: el título de cada tramo arriba y, en la «ventana»,
 * solo la franja del teléfono donde pasa la acción (sin barra de arriba ni
 * menú de abajo).
 *
 *   node marketing/instagram/componer-reel.mjs marketing/instagram/prelanzamiento/16-reel-publicar.mjs
 *
 * La pieza (.mjs) dice qué grabación usar, el HTML de capas (una
 * <section class="capa"> de 1080×1920 por capa, fondo transparente) y los
 * tramos. Sale un MP4 de 1080×1920 a 30 fps en salida/<carpeta>/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const piezaRuta = resolve(process.argv[2] || '');
const pieza = (await import(pathToFileURL(piezaRuta).href)).default;
const carpeta = dirname(piezaRuta);
const nombre = basename(piezaRuta).replace(/\.mjs$/, '');
const salida = resolve('marketing/instagram/salida', basename(carpeta));
mkdirSync(salida, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'futfinder-reel-'));

const grab = resolve('marketing/instagram/salida/grabaciones', `${pieza.grabacion}.mp4`);
const { marcas } = JSON.parse(readFileSync(grab.replace(/\.mp4$/, '.json'), 'utf8'));

// ---------- Capas: cada <section class="capa"> a PNG con transparencia ----------
const capasHtml = join(carpeta, pieza.capas);
const n = (readFileSync(capasHtml, 'utf8').match(/<section class="capa/g) || []).length;
const perfil = mkdtempSync(join(tmpdir(), 'futfinder-capas-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`,
  '--allow-file-access-from-files', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((ok) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]); });
});
const ws = new WebSocket(wsUrl);
await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
let sig = 1; const pend = new Map(); let alCargar = null;
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { const { ok, mal } = pend.get(m.id); pend.delete(m.id); m.error ? mal(new Error(m.error.message)) : ok(m.result); }
  else if (m.method === 'Page.loadEventFired' && alCargar) { alCargar(); alCargar = null; }
});
const cdp = (method, params = {}, sessionId) => new Promise((ok, mal) => { const id = sig++; pend.set(id, { ok, mal }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
const pag = (m, p) => cdp(m, p, sessionId);
await pag('Page.enable');
await pag('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920 * n, deviceScaleFactor: 1, mobile: false });
await pag('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
const cargado = new Promise((ok) => { alCargar = ok; });
await pag('Page.navigate', { url: pathToFileURL(capasHtml).href });
await cargado;
await pag('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true });
for (let i = 0; i < n; i++) {
  const { data } = await pag('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: i * 1920, width: 1080, height: 1920, scale: 1 }, captureBeyondViewport: true });
  writeFileSync(join(tmp, `capa-${i}.png`), Buffer.from(data, 'base64'));
  // Copia para revisar las capas sin armar el video.
  mkdirSync(join(salida, `${nombre}-capas`), { recursive: true });
  writeFileSync(join(salida, `${nombre}-capas`, `capa-${i}.png`), Buffer.from(data, 'base64'));
}
ws.close(); chrome.kill();

// ---------- Tramos ----------
const ff = (args) => { const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' }); if (r.status !== 0) process.exit(1); };
const FADE = 0.15;
const lista = [];
pieza.tramos.forEach((t, i) => {
  const capa = join(tmp, `capa-${t.capa}.png`);
  const seg = join(tmp, `seg-${String(i).padStart(2, '0')}.mp4`);
  if (t.marca === undefined) {
    const D = t.dur;
    ff(['-f', 'lavfi', '-i', `color=c=0x0A0C0A:s=1080x1920:r=30:d=${D}`, '-loop', '1', '-t', `${D}`, '-i', capa,
      '-filter_complex', `[0:v][1:v]overlay=0:0,fade=t=in:st=0:d=${FADE},fade=t=out:st=${(D - FADE).toFixed(3)}:d=${FADE},format=yuv420p`,
      '-t', `${D}`, '-r', '30', '-c:v', 'libx264', '-crf', '17', seg]);
  } else {
    const vel = t.vel || 1;
    const t0 = marcas[t.marca];
    const t1 = t.hasta ? marcas[t.hasta] - (t.cortar || 0) : t0 + t.dur * vel;
    const D = Number(((t1 - t0) / vel).toFixed(3));
    ff(['-ss', `${t0}`, '-t', `${(t1 - t0).toFixed(3)}`, '-i', grab, '-loop', '1', '-t', `${D}`, '-i', capa,
      '-f', 'lavfi', '-i', `color=c=0x0A0C0A:s=1080x1920:r=30:d=${D}`,
      '-filter_complex',
      `[0:v]setpts=(PTS-STARTPTS)/${vel},crop=1170:1326:0:${t.y},scale=900:1020:flags=lanczos,fps=30[v];` +
      `[2:v][v]overlay=90:690:eof_action=repeat[b];[b][1:v]overlay=0:0,` +
      `fade=t=in:st=0:d=${FADE},fade=t=out:st=${(D - FADE).toFixed(3)}:d=${FADE},format=yuv420p`,
      '-t', `${D}`, '-r', '30', '-c:v', 'libx264', '-crf', '17', seg]);
  }
  lista.push(`file '${seg}'`);
});
writeFileSync(join(tmp, 'lista.txt'), lista.join('\n') + '\n');
const mp4 = join(salida, `${nombre}.mp4`);
ff(['-f', 'concat', '-safe', '0', '-i', join(tmp, 'lista.txt'), '-c', 'copy', mp4]);
// Portada: el primer cuadro con todo visible.
ff(['-ss', '1.0', '-i', mp4, '-frames:v', '1', join(salida, `${nombre}-portada.png`)]);
rmSync(tmp, { recursive: true, force: true });
const dur = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).stdout.toString().trim();
console.log(`✓ ${nombre}: ${Number(dur).toFixed(1)} s → ${mp4}`);

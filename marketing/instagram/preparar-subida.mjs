#!/usr/bin/env node
/*
 * Deja una pieza lista para publicar por Composio: convierte sus PNG a JPEG
 * (la API de Instagram solo acepta JPEG) y los sube a Litterbox, un
 * alojamiento público y temporal, porque Instagram necesita una URL directa
 * para ir a buscar cada imagen. Los MP4 se suben tal cual.
 *
 *   node marketing/instagram/preparar-subida.mjs <carpeta de salida> <pieza>
 *   node marketing/instagram/preparar-subida.mjs marketing/instagram/salida/2026-12-08 1-carrusel-clubes
 *
 * Imprime un JSON con las URL en orden de lámina. Duran 24 h: se publica el
 * mismo día. Uguu (el que usaba @explicautos) no resolvía desde esta Mac el
 * 2026-12-07; Litterbox sí.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const [carpetaArg, pieza] = process.argv.slice(2);
if (!carpetaArg || !pieza) {
  console.error('Uso: node marketing/instagram/preparar-subida.mjs <carpeta de salida> <pieza>');
  process.exit(1);
}
const carpeta = resolve(carpetaArg);
const archivos = readdirSync(carpeta)
  .filter((f) => f.startsWith(pieza) && /(-\d{2}\.png|\.mp4)$/.test(f))
  .sort();
if (archivos.length === 0) {
  console.error(`No hay PNG ni MP4 de «${pieza}» en ${carpeta}. ¿Corriste render.mjs?`);
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), 'ig-'));
const subir = (ruta) => {
  const url = execFileSync('curl', [
    '-sS', '-m', '120',
    '-F', 'reqtype=fileupload', '-F', 'time=24h',
    '-F', `fileToUpload=@${ruta}`,
    'https://litterbox.catbox.moe/resources/internals/api.php',
  ]).toString().trim();
  if (!/^https:\/\//.test(url)) throw new Error(`Litterbox no devolvió una URL para ${ruta}: ${url}`);
  return url;
};

const urls = archivos.map((f) => {
  let ruta = join(carpeta, f);
  if (f.endsWith('.png')) {
    const jpg = join(tmp, f.replace(/\.png$/, '.jpg'));
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', ruta, '--out', jpg], { stdio: 'ignore' });
    ruta = jpg;
  }
  const url = subir(ruta);
  console.error(`✓ ${f} → ${url}`);
  return url;
});

console.log(JSON.stringify({ pieza, urls }, null, 2));

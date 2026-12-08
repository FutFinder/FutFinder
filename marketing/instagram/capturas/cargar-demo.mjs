#!/usr/bin/env node
/*
 * Carga el elenco de ejemplo para sacar capturas REALES de la app en la base
 * local (nunca en producción). Crea las cuentas por la API de administración
 * del stack local y después corre datos-demo.sql.
 *
 *   node marketing/instagram/capturas/cargar-demo.mjs
 *
 * La clave de servicio se firma acá con el secreto JWT del contenedor de auth
 * LOCAL (la de demostración clásica ya no sirve con el CLI nuevo): solo vale
 * contra 127.0.0.1. La contraseña de las cuentas demo es de prueba y solo
 * existe en esta base.
 * Se puede correr más de una vez: lo que ya existe se salta.
 */
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = 'http://127.0.0.1:54321'; // solo local: no lo cambies a producción
import { CLAVE_DEMO } from './clave-demo.mjs';
const DB = process.env.DB_CONTENEDOR || 'supabase_db_futfinder-local';
const AUTH = process.env.AUTH_CONTENEDOR || 'supabase_auth_futfinder-local';

const env = execFileSync('docker', ['inspect', AUTH, '--format', '{{range .Config.Env}}{{println .}}{{end}}']).toString();
const secreto = (env.match(/^GOTRUE_JWT_SECRET=(.*)$/m) || [])[1];
if (!secreto) { console.error(`No encontré GOTRUE_JWT_SECRET en ${AUTH}. ¿Está levantado el stack local?`); process.exit(1); }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const cabeza = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase-demo', role: 'service_role', exp: 1983812996 })}`;
const SERVICE = `${cabeza}.${createHmac('sha256', secreto).update(cabeza).digest('base64url')}`;

export const ELENCO = [
  'matias', 'camila', 'felipe', 'juanpablo', 'ignacia', 'diego', 'seba', 'nico',
  'mario', 'tomas', 'benja', 'vale', 'fran', 'cata', 'joaquin', 'martina',
  'vicente', 'josefa', 'agustin', 'florencia', 'lucas', 'antonia', 'cristobal', 'emilia',
];

for (const nombre of ELENCO) {
  const email = `${nombre}@demo.futfinder.test`;
  const r = await fetch(`${URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: CLAVE_DEMO, email_confirm: true }),
  });
  const cuerpo = await r.json().catch(() => ({}));
  if (r.ok) console.log(`✓ ${email}`);
  else if (/already|registered|exists/i.test(JSON.stringify(cuerpo))) console.log(`· ${email} ya existía`);
  else { console.error(`✗ ${email}`, r.status, cuerpo); process.exit(1); }
}

const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'datos-demo.sql'), 'utf8');
execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], {
  input: sql, stdio: ['pipe', 'inherit', 'inherit'],
});
console.log('Datos de ejemplo cargados.');

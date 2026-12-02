#!/usr/bin/env node
/**
 * Prueba de carga contra el stack LOCAL de Supabase: N usuarios a la vez
 * recorriendo la app como lo hace el cliente (Inicio, Clubes, Chat,
 * Partidos), con pausas de persona entre pantalla y pantalla.
 *
 * NUNCA CONTRA PRODUCCIÓN. Se niega a correr si la URL no es 127.0.0.1 o
 * localhost. Los tokens se firman con la clave de demostración del stack
 * local (pública, la misma de todos los `supabase start`), así que no pasan
 * por el límite de inicios de sesión de Auth (30 cada 5 minutos por IP).
 *
 * Uso:
 *   docker exec -i supabase_db_futfinder-local psql -U postgres -v ON_ERROR_STOP=1 < scripts/carga-local-semilla.sql
 *   node scripts/carga-local.mjs [usuarios=100] [segundos=90]
 *
 * Mide latencia por ruta (p50, p95, máx.), errores y peticiones por segundo.
 * Lo que NO mide: Realtime (WebSockets) ni Storage. Y la base local corre en
 * esta Mac, con más CPU que el cómputo Nano de producción: sirve para ver
 * qué consultas pesan y cuántas peticiones genera la app, no para calcular
 * el tiempo exacto que tendría producción.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const URL_BASE = process.env.SUPABASE_LOCAL_URL || 'http://127.0.0.1:54321';
const USUARIOS = Number(process.argv[2] || 100);
const SEGUNDOS = Number(process.argv[3] || 90);
const RAMPA_S = Number(process.env.RAMPA_S || 20);
const SECRETO_DEMO = 'super-secret-jwt-token-with-at-least-32-characters-long';
const CONTENEDOR_DB = process.env.CONTENEDOR_DB || 'supabase_db_futfinder-local';

const host = new URL(URL_BASE).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`Sólo contra el stack local. ${URL_BASE} no lo es.`);
  process.exit(1);
}

// La clave anon local vive en web-local.mjs, partida en tres pedazos.
function claveAnonLocal() {
  if (process.env.SUPABASE_LOCAL_ANON_KEY) return process.env.SUPABASE_LOCAL_ANON_KEY;
  const s = fs.readFileSync(path.join(RAIZ, 'scripts/web-local.mjs'), 'utf8');
  const i = s.indexOf('const ANON_LOCAL');
  return [...s.slice(i, s.indexOf(';', i)).matchAll(/'([^']+)'/g)].map((m) => m[1]).join('');
}
const ANON = claveAnonLocal();

function firmar(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: 'supabase-demo', sub, role: 'authenticated', aud: 'authenticated',
    aal: 'aal1', iat: ahora, exp: ahora + 3600,
  })}`;
  return `${cuerpo}.${crypto.createHmac('sha256', SECRETO_DEMO).update(cuerpo).digest('base64url')}`;
}

function sql(q) {
  return execFileSync('docker', ['exec', CONTENEDOR_DB, 'psql', '-U', 'postgres', '-tAc', q], { encoding: 'utf8' }).trim();
}

// ── Datos de la semilla ─────────────────────────────────────────
const filas = sql(`
  select u.id, cm.club_id, (select m.id from public.matches m where m.titulo like 'Carga local %'
           and exists (select 1 from public.attendees a where a.id_partido = m.id and a.id_jugador = u.id) limit 1)
    from auth.users u join public.club_members cm on cm.user_id = u.id
    join public.clubs c on c.id = cm.club_id and c.slug like 'carga-local-%'
   where u.email like 'vu-%@carga.test' order by u.email`).split('\n').filter(Boolean);
if (filas.length < USUARIOS) {
  console.error(`Hay ${filas.length} usuarios de carga y se pidieron ${USUARIOS}. Corre primero la semilla.`);
  process.exit(1);
}
const usuarios = filas.slice(0, USUARIOS).map((f) => {
  const [id, club, partido] = f.split('|');
  return { id, club, partido, token: firmar(id) };
});

// ── Medición ────────────────────────────────────────────────────
const medidas = new Map(); // ruta → { ms: [], errores: Map(código → n) }
let total = 0;
function anotar(ruta, ms, estado) {
  if (!medidas.has(ruta)) medidas.set(ruta, { ms: [], errores: new Map() });
  const m = medidas.get(ruta);
  m.ms.push(ms);
  total += 1;
  if (estado >= 400 || estado === 0) m.errores.set(estado, (m.errores.get(estado) || 0) + 1);
}

async function pedir(u, ruta, metodo, url, cuerpo) {
  const t0 = performance.now();
  let estado = 0;
  try {
    const r = await fetch(`${URL_BASE}${url}`, {
      method: metodo,
      headers: {
        apikey: ANON,
        Authorization: `Bearer ${u.token}`,
        'Content-Type': 'application/json',
        Prefer: metodo === 'POST' && !url.includes('/rpc/') ? 'return=minimal' : 'count=none',
      },
      body: cuerpo ? JSON.stringify(cuerpo) : metodo === 'POST' ? '{}' : undefined,
    });
    estado = r.status;
    await r.arrayBuffer();
  } catch {
    estado = 0;
  }
  anotar(ruta, performance.now() - t0, estado);
}

const ahoraIso = () => new Date().toISOString();
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const pensar = () => pausa(3000 + Math.random() * 5000); // 3 a 8 s entre pantallas

// Las peticiones de cada pantalla salen juntas, como los Promise.all de la app.
const PANTALLAS = {
  inicio: (u) => Promise.all([
    pedir(u, 'profiles (yo)', 'GET', `/rest/v1/profiles?select=id,username,foto_url,trust_score&id=eq.${u.id}`),
    pedir(u, 'rpc mis_ajustes', 'POST', '/rest/v1/rpc/mis_ajustes'),
    pedir(u, 'club_members (míos)', 'GET', `/rest/v1/club_members?select=club_id&user_id=eq.${u.id}`),
    pedir(u, 'matches abiertos', 'GET', `/rest/v1/matches?select=*&estado=in.(abierto)&hora=gt.${ahoraIso()}&order=hora.asc&limit=20`),
    pedir(u, 'attendees (míos)', 'GET', `/rest/v1/attendees?select=id_partido&id_jugador=eq.${u.id}&estado=in.(inscrito,confirmado_gps)`),
    pedir(u, 'rpc mis_reservas', 'POST', '/rest/v1/rpc/mis_reservas'),
    pedir(u, 'rpc get_mi_balance', 'POST', '/rest/v1/rpc/get_mi_balance'),
  ]),
  clubes: (u) => Promise.all([
    pedir(u, 'clubs (uno)', 'GET', `/rest/v1/clubs?select=*&id=eq.${u.club}`),
    pedir(u, 'club_members (club)', 'GET', `/rest/v1/club_members?select=id,user_id,rol,joined_at,congelado&club_id=eq.${u.club}&order=rol.asc,joined_at.asc`),
    pedir(u, 'rpc club_estadisticas', 'POST', '/rest/v1/rpc/club_estadisticas', { p_club_id: u.club }),
    pedir(u, 'rpc historial_club', 'POST', '/rest/v1/rpc/historial_club', { p_club_id: u.club }),
    pedir(u, 'club_challenges', 'GET', `/rest/v1/club_challenges?select=*&or=(club_retador_id.eq.${u.club},club_retado_id.eq.${u.club})&order=created_at.desc`),
  ]),
  chat: async (u) => {
    await Promise.all([
      pedir(u, 'rpc get_my_threads', 'POST', '/rest/v1/rpc/get_my_threads'),
      pedir(u, 'rpc get_chat_unread_total', 'POST', '/rest/v1/rpc/get_chat_unread_total'),
    ]);
    await pensar();
    await pedir(u, 'messages (hilo club)', 'GET', `/rest/v1/messages?select=id,created_at,sender_id,content,club_id&club_id=eq.${u.club}&order=created_at.desc,id.desc&limit=41`);
    await pedir(u, 'rpc mark_chat_read', 'POST', '/rest/v1/rpc/mark_chat_read', { p_thread_key: `club:${u.club}` });
    if (Math.random() < 0.3) {
      await pedir(u, 'messages (enviar)', 'POST', '/rest/v1/messages', { sender_id: u.id, club_id: u.club, content: `carga ${Date.now()}` });
    }
  },
  partidos: (u) => Promise.all([
    pedir(u, 'matches (buscar)', 'GET', `/rest/v1/matches?select=*&estado=in.(abierto,lleno)&hora=gt.${ahoraIso()}&cupos_disponibles=gt.0&order=hora.asc,id.asc&limit=51`),
    u.partido && pedir(u, 'matches (uno)', 'GET', `/rest/v1/matches?select=*&id=eq.${u.partido}`),
    u.partido && pedir(u, 'attendees (partido)', 'GET', `/rest/v1/attendees?select=id,id_jugador,estado&id_partido=eq.${u.partido}`),
  ]),
};
const RECORRIDO = ['inicio', 'clubes', 'chat', 'inicio', 'partidos', 'chat'];

let fin = 0;
async function usuarioVirtual(u, retrasoMs) {
  await pausa(retrasoMs);
  // Al abrir la app: Inicio y el badge del chat.
  await PANTALLAS.inicio(u);
  await pedir(u, 'rpc get_chat_unread_total', 'POST', '/rest/v1/rpc/get_chat_unread_total');
  for (let i = 0; Date.now() < fin; i = (i + 1) % RECORRIDO.length) {
    await pensar();
    if (Date.now() >= fin) break;
    await PANTALLAS[RECORRIDO[i]](u);
  }
}

function percentil(ordenados, p) {
  if (!ordenados.length) return 0;
  return ordenados[Math.min(ordenados.length - 1, Math.floor((p / 100) * ordenados.length))];
}

function cpuDb() {
  // Segundos de CPU acumulados por Postgres dentro del contenedor.
  try {
    const salida = execFileSync('docker', ['exec', CONTENEDOR_DB, 'sh', '-c', 'cat /sys/fs/cgroup/cpu.stat 2>/dev/null || cat /sys/fs/cgroup/cpuacct/cpuacct.usage'], { encoding: 'utf8' });
    const m = salida.match(/usage_usec\s+(\d+)/);
    if (m) return Number(m[1]) / 1e6;
    const n = Number(salida.trim());
    return Number.isFinite(n) ? n / 1e9 : null;
  } catch {
    return null;
  }
}

console.log(`Prueba de carga local: ${USUARIOS} usuarios, rampa de ${RAMPA_S} s y ${SEGUNDOS} s de carga, contra ${URL_BASE}`);
sql('select pg_stat_statements_reset()');
const cpu0 = cpuDb();
const t0 = Date.now();
fin = t0 + (RAMPA_S + SEGUNDOS) * 1000;
await Promise.all(usuarios.map((u, i) => usuarioVirtual(u, (i / USUARIOS) * RAMPA_S * 1000)));
const duracionS = (Date.now() - t0) / 1000;
const cpu1 = cpuDb();

const tabla = [...medidas.entries()]
  .map(([ruta, m]) => {
    const o = m.ms.slice().sort((a, b) => a - b);
    const errores = [...m.errores.entries()].map(([c, n]) => `${c}×${n}`).join(' ');
    return { ruta, n: o.length, p50: Math.round(percentil(o, 50)), p95: Math.round(percentil(o, 95)), max: Math.round(o[o.length - 1]), errores };
  })
  .sort((a, b) => b.p95 - a.p95);
console.log(`\n${total} peticiones en ${duracionS.toFixed(0)} s → ${(total / duracionS).toFixed(1)} por segundo de promedio`);
console.table(tabla);
if (cpu0 != null && cpu1 != null) {
  const usado = cpu1 - cpu0;
  console.log(`CPU del contenedor de la base: ${usado.toFixed(1)} s en ${duracionS.toFixed(0)} s → ${(usado / duracionS).toFixed(2)} núcleos de promedio; ${((usado / total) * 1000).toFixed(1)} ms de CPU por petición`);
}
console.log('\nConsultas que más tiempo de base usaron durante la prueba:');
console.log(sql(`select round(total_exec_time::numeric) || ' ms | ' || calls || ' llamadas | ' || round(mean_exec_time::numeric, 2) || ' ms prom | ' || left(regexp_replace(query, '\\s+', ' ', 'g'), 90)
                   from extensions.pg_stat_statements order by total_exec_time desc limit 10`));

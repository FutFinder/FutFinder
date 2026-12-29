import {
  ESPERA_CON_DESAFIO_MS, ESPERA_MS, OPCIONES_TURNSTILE, SCRIPT_TURNSTILE,
} from '../utils/captcha.js';
import { paleta as C, fuentes as F } from '../theme/colors';

let cargando = null;

/** Trae el script una sola vez, y sólo cuando alguien va a entrar. */
function cargarTurnstile() {
  if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
  if (!cargando) {
    cargando = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_TURNSTILE;
      s.async = true;
      s.onload = () => (globalThis.turnstile ? resolve(globalThis.turnstile) : reject(new Error('turnstile')));
      s.onerror = () => { s.remove(); reject(new Error('turnstile')); };
      document.head.appendChild(s);
    }).catch((e) => { cargando = null; throw e; });
  }
  return cargando;
}

function crearCapa(onCancelar) {
  const capa = document.createElement('div');
  // Por encima de las hojas de Ajustes, que en la web también van al final
  // del body. Sin desafío a la vista no se ve ni recibe toques.
  Object.assign(capa.style, {
    position: 'fixed', inset: '0', zIndex: '2147483000', display: 'flex',
    flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    gap: '16px', pointerEvents: 'none',
  });
  const titulo = document.createElement('div');
  titulo.textContent = 'Confirma que eres una persona';
  Object.assign(titulo.style, {
    display: 'none', color: C.textPrimary, fontFamily: F.bold, fontSize: '16px',
  });
  const caja = document.createElement('div');
  const cancelar = document.createElement('button');
  cancelar.type = 'button';
  cancelar.textContent = 'Cancelar';
  Object.assign(cancelar.style, {
    display: 'none', background: 'none', border: '0', padding: '12px 20px',
    color: C.textSoft, fontFamily: F.bold, fontSize: '14px', cursor: 'pointer',
  });
  cancelar.onclick = onCancelar;
  capa.append(titulo, caja, cancelar);
  document.body.appendChild(capa);
  return {
    caja,
    mostrar() {
      capa.style.pointerEvents = 'auto';
      capa.style.background = 'rgba(0,0,0,0.8)';
      capa.setAttribute('role', 'dialog');
      capa.setAttribute('aria-label', titulo.textContent);
      titulo.style.display = 'block';
      cancelar.style.display = 'block';
    },
    quitar: () => capa.remove(),
  };
}

/** Un comprobante nuevo, o null si no se pudo. Nunca lanza. */
export function pedirComprobante(clave) {
  return new Promise((resolve) => {
    let capa = null;
    let id = null;
    let reloj = null;
    let terminado = false;
    const terminar = (token) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(reloj);
      try {
        if (id != null) globalThis.turnstile?.remove(id);
      } catch {
        // El widget ya no estaba.
      }
      capa?.quitar();
      resolve(token || null);
    };
    reloj = setTimeout(terminar, ESPERA_MS, null);

    cargarTurnstile().then((turnstile) => {
      if (terminado) return;
      capa = crearCapa(() => terminar(null));
      id = turnstile.render(capa.caja, {
        ...OPCIONES_TURNSTILE,
        sitekey: clave,
        callback: terminar,
        'error-callback': () => { terminar(null); return true; },
        'timeout-callback': () => terminar(null),
        'unsupported-callback': () => terminar(null),
        'before-interactive-callback': () => {
          clearTimeout(reloj);
          reloj = setTimeout(terminar, ESPERA_CON_DESAFIO_MS, null);
          capa.mostrar();
        },
      });
      turnstile.execute(capa.caja);
    }).catch(() => terminar(null));
  });
}

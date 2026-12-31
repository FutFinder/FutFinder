import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import { isSessionUsable } from '../services/authPolicy';
import { nivelDesdeSesion, necesitaSegundoPaso } from '../services/mfaPolicy';
import { elegirDestinoPendiente } from '../utils/routing';
import {
  leerRespuestaDeSesion, olvidarFalloDeRenovacion, CADA_CUANTO_REINTENTA_MS,
} from '../utils/sesionAlEntrar.js';
import { esSalidaVoluntaria, olvidarSalidaVoluntaria } from '../utils/salidaVoluntaria.js';
import { guardarDestinoPendiente, leerDestinoPendiente, olvidarDestinoPendiente } from '../utils/destinoPendiente';

/**
 * Fuente única de verdad de la sesión, usada por el guard de navegación
 * (`withAuthGuard`) y por pantallas que necesitan saber si hay sesión sin
 * volver a golpear la red (`supabase.auth.getUser()` puede fallar por
 * conexión, y eso no es lo mismo que "no hay sesión").
 *
 * Sin Supabase configurado no hay sesión posible, así que tampoco hay acceso:
 * `isAuthenticated` queda en false y las rutas privadas mandan a Login. Antes
 * este caso se trataba como "autenticado" para que la interfaz renderizara
 * con datos de muestra, y eso abría la app entera en cualquier build al que
 * le faltaran las variables de entorno.
 *
 * "Autenticado" exige una sesión usable: token, usuario y correo verificado
 * (ver `isSessionUsable` en services/authPolicy.js).
 *
 * Y, si la persona activó la verificación en dos pasos, que la sesión ya haya
 * presentado el código (`aal2`). Una sesión que entró sólo con la contraseña
 * (`aal1`) de alguien con el código activado NO es acceso: las rutas privadas
 * la mandan a Login, que le pide los seis dígitos (`mfaPendiente`). Ver
 * `services/mfaPolicy.js`.
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [isReady, setIsReady] = useState(!isSupabaseConfigured);
  // Hay una sesión guardada que no se pudo renovar por falta de señal.
  const [sinConexion, setSinConexion] = useState(false);
  const montadoRef = useRef(true);
  // Arranca con lo que haya quedado de una recarga en medio del alta (web).
  const pendingRef = useRef(leerDestinoPendiente());
  // ¿Había alguien adentro? Lo lee el aviso de SIGNED_OUT, que vive en un
  // efecto de una sola vez.
  const autenticadoRef = useRef(false);

  const leerSesion = useCallback(async () => {
    try {
      const leida = leerRespuestaDeSesion(await supabase.auth.getSession());
      if (!montadoRef.current) return;
      setSinConexion(leida.sinConexion);
      setSession(leida.session);
    } catch (e) {
      // Si leer la sesión falla (el almacén seguro del teléfono no responde,
      // un dato corrupto), es «sin sesión» y a Login. Sin esto `isReady` no
      // llegaba nunca a true y la app se quedaba en blanco.
      console.warn('[FutFinder] getSession falló, se sigue sin sesión:', e?.message || e);
      if (!montadoRef.current) return;
      setSinConexion(false);
      setSession(null);
    }
    setIsReady(true);
  }, []);

  // supabase-js recuerda el último fallo 60 s y lo devuelve sin volver a
  // pedir nada: con eso «Reintentar» no hacía nada. Se olvida antes de leer.
  // Es un campo interno: si algún día cambia de nombre, queda el reintento de
  // abajo, que pasa solo esos 60 s.
  const reintentarSesion = useCallback(() => {
    olvidarFalloDeRenovacion(supabase.auth);
    return leerSesion();
  }, [leerSesion]);

  // Mientras no hay señal se vuelve a intentar solo, uno tras otro (nunca dos
  // a la vez), y en la web también apenas el navegador avisa que hay red.
  useEffect(() => {
    if (!sinConexion) return undefined;
    let t = null;
    let vivo = true;
    const otra = () => {
      t = setTimeout(async () => { await leerSesion(); if (vivo) otra(); }, CADA_CUANTO_REINTENTA_MS);
    };
    otra();
    const web = typeof window !== 'undefined' && window.addEventListener ? window : null;
    web?.addEventListener('online', reintentarSesion);
    return () => {
      vivo = false;
      clearTimeout(t);
      web?.removeEventListener('online', reintentarSesion);
    };
  }, [sinConexion, leerSesion, reintentarSesion]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    let mounted = true;

    montadoRef.current = true;
    leerSesion();

    const { data: sub } = supabase.auth.onAuthStateChange((evento, newSession) => {
      if (!mounted) return;
      // El primer aviso repite lo que ya resuelve `leerSesion`, pero sin decir
      // si faltó la red: vacío no aporta nada.
      if (evento === 'INITIAL_SESSION' && !newSession) return;
      setSinConexion(false);
      // Una sesión nueva termina cualquier salida voluntaria anterior.
      if (evento === 'SIGNED_IN') olvidarSalidaVoluntaria();
      // Cerrar la sesión de una cuenta que estaba adentro no deja destino para
      // quien entre después en este equipo. Soltar una sesión a medias (código
      // de dos pasos, recuperación) sí lo conserva.
      if (evento === 'SIGNED_OUT' && esSalidaVoluntaria() && autenticadoRef.current) {
        pendingRef.current = null;
        olvidarDestinoPendiente();
      }
      setSession(newSession ?? null);
      setIsReady(true);
    });

    return () => {
      mounted = false;
      montadoRef.current = false;
      sub?.subscription?.unsubscribe?.();
    };
  }, [leerSesion]);

  const setPendingDestination = (destination) => {
    // Nada de destino heredado tras un «Cerrar sesión».
    if (esSalidaVoluntaria()) return;
    pendingRef.current = elegirDestinoPendiente(pendingRef.current, destination);
    guardarDestinoPendiente(pendingRef.current);
  };

  const consumePendingDestination = () => {
    const destination = pendingRef.current;
    pendingRef.current = null;
    olvidarDestinoPendiente();
    return destination;
  };

  const mfaPendiente = necesitaSegundoPaso(nivelDesdeSesion(session));
  const isAuthenticated = isSessionUsable(session) && !mfaPendiente;
  autenticadoRef.current = isAuthenticated;

  // La marca de «cerré sesión yo» dura lo que tardan las guardas en verla: los
  // efectos de los hijos corren antes que éste, en el mismo render. Si quedara
  // puesta, un enlace abierto después perdería su destino.
  useEffect(() => {
    if (!session) olvidarSalidaVoluntaria();
  }, [session]);

  const value = {
    session,
    user: session?.user ?? null,
    isReady,
    sinConexion,
    reintentarSesion,
    isAuthenticated,
    mfaPendiente,
    setPendingDestination,
    consumePendingDestination,
    // Sin consumirlo: Login lo mira para saludar a quien llega por un enlace.
    // `Main` no cuenta: abrir /inicio sin sesión no es «te compartieron algo».
    hayDestinoPendiente: () => !!pendingRef.current && pendingRef.current.name !== 'Main',
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe usarse dentro de <AuthProvider>');
  }
  return ctx;
}

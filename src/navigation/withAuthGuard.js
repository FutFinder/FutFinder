import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { paleta as C } from '../theme/colors';
import { useAuth } from '../contexts/AuthContext';
import withErrorBoundary from './withErrorBoundary';
import { esSalidaVoluntaria } from '../utils/salidaVoluntaria.js';
import { hayVistaPublicaEncima } from './pantallasPublicas';
import { getOnboardingState } from '../services/profile';

/**
 * Envuelve una pantalla privada: si no hay sesión, nunca llega a montarse el
 * componente real (evita el parpadeo de una pantalla privada o un estado de
 * cuenta vacío) y en su lugar se manda a Login guardando el destino pedido
 * para retomarlo después de iniciar sesión.
 *
 * Se asume que el `AppNavigator` ya esperó a que `isReady` sea true antes de
 * montar el stack, así que acá casi siempre `isAuthenticated` ya es un valor
 * definitivo. La excepción es un cierre de sesión mientras se está parado en
 * una ruta privada: el contexto cambia, este componente se vuelve a
 * renderizar, deja de mostrar la pantalla y dispara la redirección.
 */
// Cuentas cuya alta ya se comprobó terminada en esta sesión de la página, y
// la pregunta en curso (varias pantallas guardadas montan a la vez: una sola
// consulta para todas).
const altaVerificada = new Set();
const altaEnCurso = new Map();
function altaTerminada(uid) {
  if (!altaEnCurso.has(uid)) {
    altaEnCurso.set(uid, getOnboardingState({ siFalla: null }).finally(() => altaEnCurso.delete(uid)));
  }
  return altaEnCurso.get(uid);
}

export default function withAuthGuard(ScreenComponent, routeName, { VistaSinSesion = null } = {}) {
  // Toda ruta privada lleva además su propio boundary: se envuelve acá una
  // sola vez en vez de repetirlo en las ~25 pantallas del stack. Va por
  // DENTRO del guard, así una pantalla que revienta no arrastra consigo la
  // redirección a Login ni el resto de la navegación.
  const PantallaProtegida = withErrorBoundary(ScreenComponent, routeName);

  function GuardedScreen(props) {
    const { isAuthenticated, setPendingDestination, user, mfaPendiente } = useAuth();
    const { navigation, route } = props;

    // CON SESIÓN PERO SIN EL ALTA TERMINADA («¿Dónde juegas?»): pasa con
    // Google, que no pide fecha de nacimiento ni términos al crear la cuenta.
    // Sólo Splash mandaba al alta, y un enlace directo (/p/…, /unirse/…) no
    // pasa por Splash: se entraba sin edad y sin aceptar los términos. Se
    // pregunta una vez por cuenta y sesión de la página.
    useEffect(() => {
      if (!isAuthenticated || !user?.id || altaVerificada.has(user.id)) return undefined;
      let vivo = true;
      altaTerminada(user.id).then((hecha) => {
        if (!vivo) return;
        if (hecha === false) {
          setPendingDestination({ name: routeName, params: route?.params });
          const rootNav = navigation.getParent?.() || navigation;
          rootNav.reset({ index: 0, routes: [{ name: 'LocationPermission' }] });
          return;
        }
        // `true`, o `null` (no se pudo saber): no se encierra a nadie por la red.
        if (hecha === true) altaVerificada.add(user.id);
      });
      return () => { vivo = false; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAuthenticated, user?.id]);

    useEffect(() => {
      if (isAuthenticated) return;
      const rootNav = navigation.getParent?.() || navigation;
      // Cerró sesión ella misma: sin destino pendiente y a la bienvenida, no
      // a Login (ver utils/salidaVoluntaria.js).
      if (esSalidaVoluntaria()) {
        rootNav.reset({ index: 0, routes: [{ name: 'Welcome' }] });
        return;
      }
      // `Main` debajo de un partido compartido: espera, la vista pública de
      // arriba es la que habla (ver pantallasPublicas.js). Si después se
      // vuelve a `Main` (atrás desde el partido), ahí sí se va a entrar: sin
      // esto quedaba una pantalla en blanco.
      if (routeName === 'Main' && hayVistaPublicaEncima(rootNav.getState?.())) {
        const quitar = navigation.addListener?.('focus', () => {
          quitar?.();
          rootNav.reset({ index: 0, routes: [{ name: 'Login' }] });
        });
        return quitar;
      }
      setPendingDestination({ name: routeName, params: route?.params });
      // Con vista sin sesión (el partido compartido) se queda acá: se muestra
      // lo público y desde ahí se crea la cuenta o se entra. Al terminar, el
      // destino pendiente devuelve a esta misma pantalla.
      // Salvo que ya haya puesto su contraseña y sólo falte el código de dos
      // pasos: ofrecerle «Crear cuenta» no tenía sentido. Login lo pide.
      if (VistaSinSesion && !mfaPendiente) return;
      rootNav.reset({ index: 0, routes: [{ name: 'Login' }] });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAuthenticated, mfaPendiente]);

    if (!isAuthenticated) {
      if (VistaSinSesion && !mfaPendiente && !esSalidaVoluntaria()) return <VistaSinSesion {...props} />;
      return <View style={styles.fallback} />;
    }

    return <PantallaProtegida {...props} />;
  }

  GuardedScreen.displayName = `withAuthGuard(${routeName})`;
  return GuardedScreen;
}

const styles = StyleSheet.create({
  fallback: { flex: 1, backgroundColor: C.bg },
});

import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { paleta as C } from '../theme/colors';
import { useAuth } from '../contexts/AuthContext';
import withErrorBoundary from './withErrorBoundary';
import { esSalidaVoluntaria } from '../utils/salidaVoluntaria.js';
import { hayVistaPublicaEncima } from './pantallasPublicas';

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
export default function withAuthGuard(ScreenComponent, routeName, { VistaSinSesion = null } = {}) {
  // Toda ruta privada lleva además su propio boundary: se envuelve acá una
  // sola vez en vez de repetirlo en las ~25 pantallas del stack. Va por
  // DENTRO del guard, así una pantalla que revienta no arrastra consigo la
  // redirección a Login ni el resto de la navegación.
  const PantallaProtegida = withErrorBoundary(ScreenComponent, routeName);

  function GuardedScreen(props) {
    const { isAuthenticated, setPendingDestination } = useAuth();
    const { navigation, route } = props;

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
      if (VistaSinSesion) return;
      rootNav.reset({ index: 0, routes: [{ name: 'Login' }] });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAuthenticated]);

    if (!isAuthenticated) {
      if (VistaSinSesion && !esSalidaVoluntaria()) return <VistaSinSesion {...props} />;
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

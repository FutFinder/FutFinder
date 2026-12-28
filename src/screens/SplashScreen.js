import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  AccessibilityInfo,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPin } from 'lucide-react-native';
import {
  paleta as C,
  fuentes as F,
} from '../theme/colors';
import { getOnboardingState } from '../services/profile';
import { getInitialRouteName, rutasTrasEntrar } from '../utils/routing';
import { useAuth } from '../contexts/AuthContext';
import { conTecho } from '../utils/conTecho';
import { hayVerificacionAMedias } from '../utils/datosParaVerificar';
import { consumirErrorDeOAuth } from '../utils/errorDeOAuth';
import { notify } from '../utils/notify';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// El ícono y el wordmark reproducen exactamente los valores de
// BrandMark.js (pin + "fut...finder"): mismo ícono, mismo tamaño 26, mismo
// color C.green, mismo estilo de texto. Se reconstruyen acá — en vez
// de renderizar <BrandMark /> — porque esta pantalla necesita animar el
// pin y el texto en momentos distintos (el pin se asienta, luego el texto
// se desliza a su derecha), algo que un <BrandMark /> fusionado no puede
// coreografiar. BrandMark.js no se modifica.
const ICON_SIZE = 26;

export default function SplashScreen({ navigation }) {
  const { width } = useWindowDimensions();
  const { consumePendingDestination } = useAuth();

  // Escala del conjunto hero: cabe con margen entre 320px (teléfono chico)
  // y pantallas anchas de tablet/web, sin desbordar ni verse minúsculo.
  const heroScale = clamp(width * 0.0058, 1.7, 2.4);

  const iconOpacity = useRef(new Animated.Value(0)).current;
  const iconScale = useRef(new Animated.Value(0.86)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;
  const textTranslateX = useRef(new Animated.Value(28)).current;
  const screenOpacity = useRef(new Animated.Value(1)).current;

  const destRef = useRef(null);

  useEffect(() => {
    let isMounted = true;

    // Chequeo de sesión en paralelo con la animación, igual que antes.
    const sessionPromise = (async () => {
      const state = await getOnboardingState();
      destRef.current = getInitialRouteName(state);
    })().catch(() => {});

    const runAnimation = async () => {
      const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled();
      if (!isMounted) return;

      if (reduceMotion) {
        // Alternativa reducida: pin y texto ya en su lugar final, solo un
        // fundido conjunto corto — sin desliz, sin secuencia pin→texto.
        iconScale.setValue(1);
        textTranslateX.setValue(0);
        await new Promise((resolve) => {
          Animated.parallel([
            Animated.timing(iconOpacity, {
              toValue: 1,
              duration: 250,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
            Animated.timing(textOpacity, {
              toValue: 1,
              duration: 250,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]).start(resolve);
        });
        return;
      }

      await new Promise((resolve) => {
        Animated.sequence([
          // 1. El pin se asienta primero.
          Animated.parallel([
            Animated.timing(iconOpacity, {
              toValue: 1,
              duration: 380,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(iconScale, {
              toValue: 1,
              duration: 380,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
          Animated.delay(120),
          // 2. El wordmark se desliza a su lugar (a la derecha del pin) y
          // se desvanece hacia dentro.
          Animated.parallel([
            Animated.timing(textOpacity, {
              toValue: 1,
              duration: 460,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(textTranslateX, {
              toValue: 0,
              duration: 460,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
          // 3. Hold breve con el logo completo, estático (nada se repite).
          Animated.delay(280),
        ]).start(resolve);
      });
    };

    const animationPromise = runAnimation().catch(() => {});

    // Espera tanto la animación como la sesión: si la sesión tarda más, el
    // logo queda quieto en su estado final (nada se repite) hasta que
    // resuelva — recién ahí se desvanece la pantalla y se navega.
    // El techo va SOLO en la animación. `requestAnimationFrame` se suspende
    // cuando la página no se dibuja (pestaña en segundo plano), y ahí la
    // secuencia no termina nunca: sin techo, una animación decorativa sería el
    // único motivo por el que alguien no puede entrar. La sesión se espera sin
    // techo a propósito — soltarla antes mandaría a la portada a alguien que
    // sí tiene cuenta.
    Promise.all([conTecho(animationPromise), sessionPromise]).then(() => {
      if (!isMounted) return;

      Animated.timing(screenOpacity, {
        toValue: 0,
        duration: 260,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        if (!isMounted) return;
        const dest = destRef.current || 'Welcome';
        if (dest === 'Main') {
          // Volviendo de Google (la página se recarga) con un enlace pendiente
          // guardado en la pestaña: se va al enlace, no al Inicio.
          navigation.reset(rutasTrasEntrar(consumePendingDestination()));
        } else if (dest === 'LocationPermission') {
          navigation.reset({ index: 0, routes: [{ name: 'LocationPermission' }] });
        } else if (hayVerificacionAMedias()) {
          // La página se recargó con el código pedido: se sigue ahí. Con la
          // portada debajo, «volver» abandona el alta como siempre.
          navigation.reset({ index: 1, routes: [{ name: 'Welcome' }, { name: 'Verification' }] });
        } else {
          navigation.replace('Welcome');
          // Volvió de Google sin sesión: se dice por qué.
          const errorGoogle = consumirErrorDeOAuth();
          if (errorGoogle) notify('No pudimos entrar con Google', errorGoogle, 'error');
        }
      });
    });

    return () => {
      isMounted = false;
    };
  }, []);

  return (
    <Animated.View style={[styles.root, { opacity: screenOpacity }]}>
      <SafeAreaView style={styles.safeArea}>
        <View style={[styles.row, { transform: [{ scale: heroScale }] }]}>
          <Animated.View
            style={{
              opacity: iconOpacity,
              transform: [{ scale: iconScale }],
            }}
          >
            <MapPin size={ICON_SIZE} color={C.green} strokeWidth={2.2} />
          </Animated.View>
          <Animated.View
            style={{
              opacity: textOpacity,
              transform: [{ translateX: textTranslateX }],
            }}
          >
            <Text style={styles.word}>
              Fut<Text style={styles.wordAccent}>Finder</Text>
            </Text>
          </Animated.View>
        </View>
      </SafeAreaView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  safeArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  word: {
    fontSize: 21,
    fontFamily: F.extraBold,
    letterSpacing: -0.4,
    color: C.textPrimary,
  },
  wordAccent: {
    color: C.green,
  },
});

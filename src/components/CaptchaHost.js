import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { registrarHost } from '../services/captchaDesafio';
import {
  ESPERA_CON_DESAFIO_MS, ESPERA_MS, direccionDelVisor, paginaDelCaptcha,
} from '../utils/captcha.js';
import { paleta as C, fuentes as F } from '../theme/colors';

// El dominio autorizado en el widget de Turnstile: la página del visor se
// presenta con él.
const BASE = 'https://www.futfinder.cl';

/** Dónde corre el captcha en el teléfono (ver services/captchaDesafio.js). */
export default function CaptchaHost() {
  const [pedido, setPedido] = useState(null);
  const [desafio, setDesafio] = useState(false);
  const actual = useRef(null);
  const reloj = useRef(null);

  const terminar = useCallback((token) => {
    clearTimeout(reloj.current);
    const { resolver } = actual.current || {};
    actual.current = null;
    setPedido(null);
    setDesafio(false);
    resolver?.(token || null);
  }, []);

  useEffect(() => {
    const soltar = registrarHost((clave) => new Promise((resolver) => {
      actual.current = { resolver };
      reloj.current = setTimeout(terminar, ESPERA_MS, null);
      setPedido({ html: paginaDelCaptcha(clave) });
    }));
    return () => {
      soltar();
      // Si la hoja se cierra a mitad, quien espera no puede quedar colgado.
      terminar(null);
    };
  }, [terminar]);

  if (!pedido) return null;

  const alMensaje = ({ nativeEvent }) => {
    let m = null;
    try {
      m = JSON.parse(nativeEvent.data);
    } catch {
      return;
    }
    if (m?.tipo === 'token') terminar(m.token);
    else if (m?.tipo === 'error') terminar(null);
    else if (m?.tipo === 'desafio') {
      clearTimeout(reloj.current);
      reloj.current = setTimeout(terminar, ESPERA_CON_DESAFIO_MS, null);
      setDesafio(true);
    }
  };

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.capa, desafio ? styles.visible : styles.oculta]}
      pointerEvents={desafio ? 'auto' : 'none'}
      accessibilityElementsHidden={!desafio}
      importantForAccessibility={desafio ? 'yes' : 'no-hide-descendants'}
    >
      <Text style={styles.titulo}>Confirma que eres una persona</Text>
      <WebView
        source={{ html: pedido.html, baseUrl: BASE }}
        originWhitelist={['https://*', 'about:*']}
        onMessage={alMensaje}
        onError={() => terminar(null)}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          if (isTopFrame === false || direccionDelVisor(url, BASE)) return true;
          // «Privacidad» y «Términos» de Cloudflare.
          if (/^https:/.test(url)) Linking.openURL(url).catch(() => {});
          return false;
        }}
        setSupportMultipleWindows={false}
        scrollEnabled={false}
        style={styles.visor}
        containerStyle={styles.marco}
      />
      <Pressable onPress={() => terminar(null)} accessibilityRole="button" style={styles.cancelar}>
        <Text style={styles.cancelarTexto}>Cancelar</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  capa: { zIndex: 1000, elevation: 1000, alignItems: 'center', justifyContent: 'center', gap: 16 },
  oculta: { opacity: 0 },
  visible: { backgroundColor: 'rgba(0,0,0,0.8)' },
  titulo: { color: C.textPrimary, fontFamily: F.bold, fontSize: 16 },
  marco: { flex: 0, width: 320, height: 80 },
  visor: { backgroundColor: 'transparent' },
  cancelar: { paddingVertical: 12, paddingHorizontal: 20 },
  cancelarTexto: { color: C.textSoft, fontFamily: F.bold, fontSize: 14 },
});

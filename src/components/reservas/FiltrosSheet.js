import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, Platform, useWindowDimensions } from 'react-native';
import { Check, ChevronDown, ChevronUp, LocateFixed, Map as MapIcon, Search } from 'lucide-react-native';

import { Sheet, Chip, Button } from './ui';
import SliderPasos from './SliderPasos';
import { paleta as C, fuentes as F, alfa } from '../../theme/colors';
import { REGIONES } from '../../data/regiones-chile.js';
import {
  PASOS_DISTANCIA_KM,
  PASOS_PRECIO,
  TIPOS_DE_CANCHA,
  alternarComuna,
  buscarComunas,
  nombreCortoRegion,
  regionesOrdenadas,
  etiquetaDistancia,
  etiquetaPrecio,
  resumenZona,
  textoResultados,
} from '../../utils/filtrosReservas.js';

/**
 * Hoja de filtros de «Reservas». Todo lo que muestra filtra de verdad
 * (`utils/filtrosReservas.js`); antes era un dibujo.
 *
 * UBICACIÓN, DOS MANERAS. «Cerca de mí» con una barra de distancia en km, o
 * «Elegir zona»: una región y, si se quiere, varias comunas. Las 16 regiones
 * y sus comunas van en listas que se despliegan, no como chips uno al lado
 * del otro: son demasiadas. Al lado de cada una va cuántos complejos tiene,
 * para que se vea dónde hay canchas antes de elegir.
 *
 * EL HORARIO SALIÓ DE ACÁ: lo resuelve el chip «¿Cuándo?» de la pantalla,
 * que pregunta al servidor qué recintos tienen esa hora libre. La lista no
 * trae los horarios, así que acá sólo podía adivinar.
 *
 * @param {object}   filtros         ver `FILTROS_INICIALES`.
 * @param {Function} onFiltros       recibe los filtros nuevos.
 * @param {string}   estadoUbicacion 'sin_pedir' | 'pidiendo' | 'ok' | 'denegada'
 * @param {Function} onPedirUbicacion
 * @param {object}   conteo          `conteoPorZona(complejos)`
 */
export default function FiltrosSheet({
  visible,
  onClose,
  filtros,
  onFiltros,
  estadoUbicacion,
  onPedirUbicacion,
  conteo,
  onLimpiar,
  resultCount,
}) {
  const { height } = useWindowDimensions();
  const [abierto, setAbierto] = useState(null); // 'region' | 'comunas' | null
  const [buscaComuna, setBuscaComuna] = useState('');
  const set = (cambios) => onFiltros({ ...filtros, ...cambios });
  const regionElegida = REGIONES.find((r) => r.nombre === filtros.region) || null;
  const nRegion = (nombre) => conteo?.regiones?.[nombre] || 0;
  const nComuna = (nombre) => conteo?.comunas?.[nombre] || 0;

  const sinUbicacion = filtros.modo === 'cerca' && filtros.radioKm != null && estadoUbicacion !== 'ok';

  return (
    <Sheet visible={visible} onClose={onClose} title="Filtros">
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={{ maxHeight: Math.min(560, height * 0.62) }}
        keyboardShouldPersistTaps="handled"
      >
        <Section label="Ubicación">
          <View style={styles.segmented}>
            <Segmento
              icon={LocateFixed}
              label="Cerca de mí"
              activo={filtros.modo === 'cerca'}
              onPress={() => set({ modo: 'cerca' })}
            />
            <Segmento
              icon={MapIcon}
              label="Elegir zona"
              activo={filtros.modo === 'zona'}
              onPress={() => set({ modo: 'zona' })}
            />
          </View>

          {filtros.modo === 'cerca' ? (
            <View style={{ marginTop: 14 }}>
              <Text style={styles.valor}>{etiquetaDistancia(filtros.radioKm)}</Text>
              <SliderPasos
                pasos={PASOS_DISTANCIA_KM}
                valor={filtros.radioKm}
                onChange={(radioKm) => {
                  set({ radioKm });
                  if (radioKm != null && estadoUbicacion === 'sin_pedir') onPedirUbicacion?.();
                }}
                etiqueta={etiquetaDistancia}
                puntas={['2 km', 'Sin límite']}
                accessibilityLabel="Distancia máxima"
              />
              {sinUbicacion ? (
                <View style={styles.aviso}>
                  <Text style={styles.avisoTexto}>
                    {estadoUbicacion === 'pidiendo'
                      ? 'Buscando dónde estás…'
                      : 'Sin tu ubicación no podemos medir la distancia: por ahora se muestran todos.'}
                  </Text>
                  {estadoUbicacion !== 'pidiendo' ? (
                    <Text onPress={onPedirUbicacion} style={styles.avisoAccion}>
                      Usar mi ubicación
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.zonaCaja}>
              <FilaDesplegable
                titulo="Región"
                valor={filtros.region ? nombreCortoRegion(filtros.region) : 'Todas las regiones'}
                abierto={abierto === 'region'}
                onPress={() => setAbierto(abierto === 'region' ? null : 'region')}
              />
              {abierto === 'region' ? (
                <View style={styles.lista}>
                  <Opcion
                    label="Todas las regiones"
                    activo={!filtros.region}
                    onPress={() => {
                      set({ region: null, comunas: [] });
                      setAbierto(null);
                    }}
                  />
                  {regionesOrdenadas(conteo).map((r) => (
                    <Opcion
                      key={r.nombre}
                      label={nombreCortoRegion(r.nombre)}
                      cuenta={nRegion(r.nombre)}
                      activo={filtros.region === r.nombre}
                      onPress={() => {
                        set({ region: r.nombre, comunas: [] });
                        setBuscaComuna('');
                        setAbierto(null);
                      }}
                    />
                  ))}
                </View>
              ) : null}

              {regionElegida ? (
                <>
                  <FilaDesplegable
                    titulo="Comunas"
                    valor={filtros.comunas.length ? resumenZona(filtros) : 'Todas las comunas'}
                    abierto={abierto === 'comunas'}
                    onPress={() => setAbierto(abierto === 'comunas' ? null : 'comunas')}
                    ultima
                  />
                  {abierto === 'comunas' ? (
                    <View style={styles.lista}>
                      {regionElegida.comunas.length > 10 ? (
                        <View style={styles.busca}>
                          <Search color={C.textMuted} size={15} strokeWidth={2.2} />
                          <TextInput
                            value={buscaComuna}
                            onChangeText={setBuscaComuna}
                            placeholder="Buscar comuna"
                            placeholderTextColor={C.textMuted}
                            style={styles.buscaInput}
                            autoCorrect={false}
                          />
                        </View>
                      ) : null}
                      <Opcion
                        label="Todas las comunas"
                        activo={filtros.comunas.length === 0}
                        onPress={() => set({ comunas: [] })}
                      />
                      {/* Las comunas con canchas van primero. */}
                      {buscarComunas([...regionElegida.comunas], buscaComuna)
                        .sort((a, b) => (nComuna(b) > 0) - (nComuna(a) > 0))
                        .map((c) => (
                          <Opcion
                            key={c}
                            label={c}
                            cuenta={nComuna(c)}
                            multiple
                            activo={filtros.comunas.includes(c)}
                            onPress={() =>
                              set({ comunas: alternarComuna(filtros.comunas, c, regionElegida.comunas.length) })
                            }
                          />
                        ))}
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>
          )}
        </Section>

        <Section label="Tipo de cancha">
          <View style={styles.chipRow}>
            {TIPOS_DE_CANCHA.map((t) => (
              <Chip key={t} label={t} active={filtros.tipo === t} onPress={() => set({ tipo: t })} />
            ))}
          </View>
        </Section>

        <Section label="Precio por bloque">
          <Text style={styles.valor}>{etiquetaPrecio(filtros.precioMax)}</Text>
          <SliderPasos
            pasos={PASOS_PRECIO}
            valor={filtros.precioMax}
            onChange={(precioMax) => set({ precioMax })}
            etiqueta={etiquetaPrecio}
            puntas={['$15.000', 'Sin límite']}
            accessibilityLabel="Precio máximo por bloque"
          />
        </Section>
      </ScrollView>

      <View style={styles.footer}>
        <Text onPress={onLimpiar} style={styles.limpiar} accessibilityRole="button">
          Limpiar
        </Text>
        <View style={{ flex: 1 }}>
          <Button label={textoResultados(resultCount)} onPress={onClose} />
        </View>
      </View>
    </Sheet>
  );
}

function Section({ label, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{label.toUpperCase()}</Text>
      {children}
    </View>
  );
}

function Segmento({ icon: Icon, label, activo, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: activo }}
      style={[styles.segmento, activo && styles.segmentoOn]}
    >
      <Icon color={activo ? C.textOnGreen : C.textSecondary} size={15} strokeWidth={2.2} />
      <Text style={[styles.segmentoTexto, activo && { color: C.textOnGreen }]}>{label}</Text>
    </Pressable>
  );
}

function FilaDesplegable({ titulo, valor, abierto, onPress, ultima }) {
  const Icon = abierto ? ChevronUp : ChevronDown;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: abierto }}
      accessibilityLabel={`${titulo}: ${valor}`}
      style={[styles.fila, !ultima && !abierto && styles.filaBorde]}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.filaTitulo}>{titulo}</Text>
        <Text style={styles.filaValor} numberOfLines={1}>{valor}</Text>
      </View>
      <Icon color={C.textSecondary} size={18} strokeWidth={2.2} />
    </Pressable>
  );
}

function Opcion({ label, cuenta, activo, multiple, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: activo }}
      style={({ pressed }) => [styles.opcion, pressed && { opacity: 0.75 }]}
    >
      <View style={[multiple ? styles.caja : styles.circulo, activo && styles.marcaOn]}>
        {activo ? <Check color={C.textOnGreen} size={12} strokeWidth={3} /> : null}
      </View>
      <Text style={[styles.opcionTexto, activo && { color: C.textPrimary }]} numberOfLines={1}>
        {label}
      </Text>
      {cuenta ? (
        <Text style={styles.cuenta}>{cuenta === 1 ? '1 complejo' : `${cuenta} complejos`}</Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 22 },
  sectionLabel: {
    fontFamily: F.bold,
    fontSize: 10.5,
    letterSpacing: 1.5,
    color: C.textSecondary,
    marginBottom: 10,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  valor: { fontFamily: F.extraBold, fontSize: 15, color: C.textPrimary, marginBottom: 6 },
  segmented: {
    flexDirection: 'row',
    gap: 6,
    padding: 4,
    borderRadius: 14,
    backgroundColor: C.surfaceAlt,
  },
  segmento: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: 10,
  },
  segmentoOn: { backgroundColor: C.green },
  segmentoTexto: { fontFamily: F.bold, fontSize: 13, color: C.textSecondary },
  aviso: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: alfa(C.green, 0.08),
    gap: 6,
  },
  avisoTexto: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18 },
  avisoAccion: { fontFamily: F.bold, fontSize: 13, color: C.green },
  zonaCaja: {
    marginTop: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  fila: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  filaBorde: { borderBottomWidth: 1, borderBottomColor: C.border },
  filaTitulo: { fontFamily: F.bold, fontSize: 11, color: C.textMuted, letterSpacing: 0.4 },
  filaValor: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary, marginTop: 2 },
  lista: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceAlt,
    paddingVertical: 4,
  },
  busca: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 10,
    marginVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
  },
  buscaInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    fontFamily: F.semiBold,
    fontSize: 13.5,
    color: C.textPrimary,
    // El contorno de foco del navegador desborda la hoja y la corre de lado.
    ...Platform.select({ web: { outlineStyle: 'none' }, default: {} }),
  },
  opcion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  circulo: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caja: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  marcaOn: { backgroundColor: C.green, borderColor: C.green },
  opcionTexto: { flex: 1, fontFamily: F.semiBold, fontSize: 13.5, color: C.textSecondary },
  cuenta: { fontFamily: F.bold, fontSize: 11.5, color: C.green },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 6,
  },
  limpiar: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textSecondary,
  },
});

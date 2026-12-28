import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  Platform,
} from 'react-native';
import { MapPin, Search as SearchIcon, Star } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { searchCanchas } from '../services/canchas';
import { sugerenciasSinRepetir } from '../utils/sugerenciasDeLugar';

/**
 * Buscador de lugares con autocompletado.
 *
 * Proveedor:
 *   - Si está definido EXPO_PUBLIC_MAPBOX_TOKEN → usa Mapbox Search Box API
 *     (la nueva, mucho mejor cobertura de POIs/negocios pequeños).
 *   - Si no, cae a Nominatim (OpenStreetMap) como respaldo gratuito.
 *
 * Search Box API:
 *   - "suggest" devuelve nombres sin coords (cuenta como búsquedas en sesión).
 *   - Al elegir, "retrieve" entrega coords + dirección.
 *   - El session_token agrupa todo en una sola sesión de facturación
 *     (50.000 sesiones/mes gratis).
 */

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
const USE_MAPBOX = Boolean(MAPBOX_TOKEN);

function newSessionToken() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function suggestMapbox(q, proximity, sessionToken) {
  const params = [
    `access_token=${MAPBOX_TOKEN}`,
    `session_token=${sessionToken}`,
    'country=cl',
    'language=es',
    'limit=6',
    'types=poi,address,place,locality,neighborhood,street',
  ];
  if (proximity?.lng != null && proximity?.lat != null) {
    params.push(`proximity=${proximity.lng},${proximity.lat}`);
  }
  const url =
    `https://api.mapbox.com/search/searchbox/v1/suggest?q=${encodeURIComponent(q)}&` +
    params.join('&');
  const resp = await fetch(url);
  const data = await resp.json();
  return (data?.suggestions || []).map((s) => ({
    id: s.mapbox_id,
    label:
      [s.name, s.place_formatted || s.full_address]
        .filter(Boolean)
        .join(' · ') || s.name,
    name: s.name,
    placeFormatted: s.place_formatted || s.full_address || '',
    provider: 'mapbox',
  }));
}

/**
 * LOS CANDIDATOS A COMUNA, DEL MÁS ESPECÍFICO AL MÁS GENERAL (2026-10-17).
 *
 * Esto antes elegía uno solo y empezaba por `city`. Para una dirección del
 * Gran Santiago, Nominatim contesta `city: Santiago` y `suburb: Ñuñoa`: la
 * COMUNA es la segunda. Con `city` primero, Irarrázaval 3000 se publicaba
 * en «Santiago» en vez de en «Ñuñoa» — y la comuna es con lo que la app
 * busca, filtra y arma «partidos cerca de ti», así que medio Gran Santiago
 * terminaba en el mismo saco. Se probó contra Nominatim de verdad.
 *
 * Se devuelven TODOS en orden y quien recibe se queda con el primero que
 * sea una comuna del catálogo (`matchComuna`). Un `suburb` que sea un
 * barrio y no una comuna no coincide con nada y cede el turno al
 * siguiente, que es exactamente lo que tiene que pasar en una ciudad donde
 * la comuna sí es el `city`, como Puente Alto.
 */
function candidatosOsm(a = {}) {
  return [
    a.suburb,
    a.city_district,
    a.town,
    a.village,
    a.municipality,
    a.city,
    a.county,
  ].filter(Boolean);
}

async function retrieveMapbox(mapboxId, sessionToken) {
  const url =
    `https://api.mapbox.com/search/searchbox/v1/retrieve/${encodeURIComponent(mapboxId)}?` +
    // `language=es` también acá: sin él, Mapbox devuelve la dirección completa
    // en inglés («Santiago Metropolitan Region») y así quedaba guardada en el
    // partido aunque la sugerencia se viera en español.
    `access_token=${MAPBOX_TOKEN}&session_token=${sessionToken}&language=es`;
  const resp = await fetch(url);
  const data = await resp.json();
  const f = data?.features?.[0];
  if (!f) return null;
  const p = f.properties || {};
  const ctx = p.context || {};
  return {
    lat: f.geometry?.coordinates?.[1],
    lng: f.geometry?.coordinates?.[0],
    address: p.full_address || p.place_formatted || p.name,
    // En Mapbox el orden ya va de lo específico a lo general.
    comunaCandidatos: [ctx.locality?.name, ctx.place?.name, ctx.neighborhood?.name]
      .filter(Boolean),
    comunaRaw:
      ctx.place?.name ||
      ctx.locality?.name ||
      ctx.neighborhood?.name ||
      null,
    regionRaw: ctx.region?.name || null,
  };
}

/**
 * Geocoding inverso: dada una coordenada devuelve dirección + comuna + región.
 * Usa Mapbox si hay token; cae a Nominatim si no.
 */
export async function reverseGeocode({ lat, lng }) {
  if (lat == null || lng == null) return null;
  if (MAPBOX_TOKEN) {
    try {
      const url =
        'https://api.mapbox.com/search/searchbox/v1/reverse?' +
        `longitude=${lng}&latitude=${lat}&access_token=${MAPBOX_TOKEN}` +
        '&country=cl&language=es&limit=1' +
        '&types=address,place,locality,neighborhood,poi';
      const resp = await fetch(url);
      const data = await resp.json();
      const f = data?.features?.[0];
      if (f) {
        const p = f.properties || {};
        const ctx = p.context || {};
        return {
          address: p.full_address || p.place_formatted || p.name,
          comunaRaw:
            ctx.place?.name ||
            ctx.locality?.name ||
            ctx.neighborhood?.name ||
            null,
          regionRaw: ctx.region?.name || null,
        };
      }
    } catch (e) {
      console.warn('[FutFinder] reverse mapbox:', e?.message || e);
    }
  }
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}` +
      '&format=jsonv2&addressdetails=1&accept-language=es';
    const resp = await fetch(url, { headers: { 'Accept-Language': 'es' } });
    const data = await resp.json();
    const a = data?.address || {};
    return {
      address: data?.display_name || null,
      comunaCandidatos: candidatosOsm(a),
      comunaRaw: candidatosOsm(a)[0] || null,
      regionRaw: a.state || a.region || null,
    };
  } catch (e) {
    console.warn('[FutFinder] reverse osm:', e?.message || e);
    return null;
  }
}

async function searchNominatim(q) {
  const url =
    'https://nominatim.openstreetmap.org/search?' +
    `q=${encodeURIComponent(q)}&format=jsonv2&addressdetails=1&limit=6&countrycodes=cl&accept-language=es`;
  const resp = await fetch(url, { headers: { 'Accept-Language': 'es' } });
  const data = await resp.json();
  return (Array.isArray(data) ? data : []).map((item) => {
    const a = item.address || {};
    return {
      id: String(item.place_id || ''),
      label: item.display_name,
      provider: 'osm',
      // Coords y datos ya disponibles (Nominatim devuelve todo en un solo request)
      _direct: {
        lat: parseFloat(item.lat),
        lng: parseFloat(item.lon),
        address: item.display_name,
        comunaCandidatos: candidatosOsm(a),
        comunaRaw: candidatosOsm(a)[0] || null,
        regionRaw: a.state || a.region || null,
      },
    };
  });
}

export default function LocationAutocomplete({
  value,
  onChangeText,
  onSelect,
  placeholder,
  proximity,
  /**
   * Overrides de estilo opcionales. El rediseño de Partidos necesita el mismo
   * buscador (canchas de FutFinder + Mapbox/OSM) con su propia paleta, así que
   * en vez de duplicar la lógica de búsqueda se le pasan los estilos.
   */
  inputRowStyle,
  inputStyle,
  dropdownStyle,
  optionStyle,
  optionTextStyle,
  placeholderColor,
  accentColor,
  spinnerColor,
}) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef(null);
  const sessionToken = useRef(newSessionToken());

  // Limpia el timer al desmontar
  useEffect(() => () => timer.current && clearTimeout(timer.current), []);

  const handleChange = (text) => {
    onChangeText?.(text);
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    if (!text || text.trim().length < 3) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => doSearch(text.trim()), 350);
  };

  const doSearch = async (q) => {
    setLoading(true);
    try {
      // 1) Primero canchas del directorio de FutFinder (registradas por otros usuarios)
      const { data: canchas } = await searchCanchas(q, { limit: 4 });
      const futItems = (canchas || []).map((c) => ({
        id: `fut:${c.id}`,
        label: c.nombre + (c.comuna ? ` · ${c.comuna}` : ''),
        provider: 'futfinder',
        _direct: {
          lat: c.latitud,
          lng: c.longitud,
          address: c.direccion || c.nombre,
          comunaRaw: c.comuna,
          regionRaw: c.region,
          canchaName: c.nombre,
        },
        _usos: c.usos_count,
      }));

      // 2) Después Mapbox (o OSM como fallback)
      let extItems = [];
      if (USE_MAPBOX) {
        extItems = await suggestMapbox(q, proximity, sessionToken.current);
        if (extItems.length === 0) {
          extItems = await searchNominatim(q);
        }
      } else {
        extItems = await searchNominatim(q);
      }

      setResults(sugerenciasSinRepetir([...futItems, ...extItems]));
    } catch (e) {
      console.warn('[FutFinder] location search:', e?.message || e);
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const pick = async (item) => {
    setLoading(true);
    try {
      let payload;
      if (item.provider === 'mapbox') {
        payload = await retrieveMapbox(item.id, sessionToken.current);
        sessionToken.current = newSessionToken();
      } else if (item._direct) {
        payload = item._direct;
      }
      if (payload) {
        onSelect?.({
          lat: payload.lat,
          lng: payload.lng,
          address: payload.address,
          // La lista ordenada es lo que de verdad decide la comuna;
          // `comunaRaw` viaja sólo por compatibilidad.
          comunaCandidatos: payload.comunaCandidatos || null,
          comunaRaw: payload.comunaRaw,
          regionRaw: payload.regionRaw,
          canchaName: payload.canchaName || null,
        });
        onChangeText?.(payload.address);
      }
    } catch (e) {
      console.warn('[FutFinder] location pick:', e?.message || e);
    } finally {
      setLoading(false);
      setResults([]);
      setOpen(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.inputRow, inputRowStyle]}>
        <SearchIcon color={placeholderColor || C.textMuted} size={16} />
        <TextInput
          style={[styles.input, inputStyle]}
          placeholder={placeholder || 'Busca por nombre, dirección o sector…'}
          placeholderTextColor={placeholderColor || C.textMuted}
          value={value}
          onChangeText={handleChange}
          onFocus={() => results.length > 0 && setOpen(true)}
        />
        {loading && <ActivityIndicator color={spinnerColor || C.green} size="small" />}
      </View>

      {open && results.length > 0 && (
        <View style={[styles.dropdown, dropdownStyle]}>
          {results.map((item, i) => {
            const isFut = item.provider === 'futfinder';
            return (
              <Pressable
                key={item.id || String(i)}
                onPress={() => pick(item)}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                style={({ pressed }) => [
                  styles.option,
                  isFut && styles.optionFut,
                  optionStyle,
                  pressed && { opacity: 0.7 },
                ]}
              >
                {isFut ? (
                  <Star
                    color={accentColor || C.green}
                    size={14}
                    fill={accentColor || C.green}
                    style={{ marginTop: 2 }}
                  />
                ) : (
                  <MapPin color={accentColor || C.green} size={14} style={{ marginTop: 2 }} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optionText, optionTextStyle]} numberOfLines={3}>
                    {item.label}
                  </Text>
                  {isFut && (
                    <Text style={[styles.optionBadge, accentColor && { color: accentColor }]}>
                      Cancha FutFinder · {item._usos} {item._usos === 1 ? 'uso' : 'usos'}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {open && !loading && results.length === 0 && (value || '').trim().length >= 3 && (
        <Text style={styles.noResults}>
          Sin sugerencias. Prueba con la dirección (ej. "Av. Las Condes 12000")
          o el sector.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative', zIndex: 30 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    borderRadius: R.row,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
  },
  input: {
    flex: 1,
    color: C.textPrimary,
    fontSize: 14,
    ...Platform.select({ web: { outlineStyle: 'none' } }),
  },
  dropdown: {
    marginTop: 6,
    backgroundColor: C.surface,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: C.borderSoft,
  },
  optionFut: {
    backgroundColor: C.greenSoft,
  },
  optionBadge: {
    color: C.green,
    fontSize: 10,
    fontFamily: F.bold,
    letterSpacing: 0.3,
    marginTop: 2,
    textTransform: 'uppercase',
  },
  optionText: {
    flex: 1,
    color: C.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  noResults: {
    color: C.textMuted,
    fontSize: 11,
    marginTop: 8,
    lineHeight: 15,
  },
});

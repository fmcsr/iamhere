import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import type { Venue } from '@/data/mock';
import { useApp } from '@/data/store';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';

export type VenueMapProps = {
  venues: Venue[];
  selectedId?: string;
  /** Verilmezse pine dokununca mekân sayfası açılır. */
  onSelect?: (venueId: string) => void;
  style?: StyleProp<ViewStyle>;
  /** Yer bildirme yarıçapı (m): kullanıcının çevresinde daire çizer. */
  radius?: number;
  /** Telefonun konumunu göster (izin verildiyse). */
  showMe?: boolean;
  /** Küçük önizleme haritalarında kaydırma/yakınlaştırma kapalı. */
  interactive?: boolean;
  zoom?: number;
  /** Haritayı gezdikten sonra konuma dönmek için köşede cam düğme. */
  recenter?: boolean;
};

// Prototipte iOS'ta Apple Haritalar kullanılır. Google Places verisi geldiğinde
// Google sağlayıcısına geçilecek.
export function VenueMap({ venues, selectedId, onSelect, style, radius, showMe, interactive = true, zoom = 0.018, recenter }: VenueMapProps) {
  const theme = useTheme();
  const t = useT();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { location } = useApp();
  // Konum yoksa İstanbul'daki ilk mekân ortada (mekânlar beş şehirde; harita rastgele birinde açılmasın).
  const first = venues.find((v) => v.city === 'istanbul') ?? venues[0];
  const fallback = first ? { latitude: first.latitude, longitude: first.longitude } : { latitude: 41.015, longitude: 28.98 };
  const center = location ?? fallback;
  const region = { ...center, latitudeDelta: zoom, longitudeDelta: zoom };
  const mapRef = useRef<MapView>(null);
  // `initialRegion` yalnızca açılışta okunur: konum haritadan sonra gelirse harita bir kez oraya gider.
  const centered = useRef(Boolean(location));
  useEffect(() => {
    if (!location || centered.current) return;
    centered.current = true;
    mapRef.current?.animateToRegion({ ...location, latitudeDelta: zoom, longitudeDelta: zoom }, 350);
  }, [location, zoom]);

  const map = (
    <MapView
      ref={mapRef}
      style={recenter ? StyleSheet.absoluteFill : (style ?? { flex: 1 })}
      initialRegion={region}
      userInterfaceStyle={scheme}
      showsPointsOfInterests={false}
      showsCompass={false}
      pitchEnabled={false}
      rotateEnabled={false}
      scrollEnabled={interactive}
      zoomEnabled={interactive}>
      {radius !== undefined && location && (
        <Circle center={location} radius={radius} strokeColor={theme.accent} strokeWidth={1.5} fillColor="rgba(225, 29, 73, 0.10)" />
      )}
      {showMe && location && (
        <Marker coordinate={location} anchor={{ x: 0.5, y: 0.5 }} accessibilityLabel={t.map.you}>
          <View style={styles.me} />
        </Marker>
      )}
      {venues.map((v) => {
        const active = v.id === selectedId;
        return (
          <Marker
            key={v.id}
            coordinate={{ latitude: v.latitude, longitude: v.longitude }}
            anchor={{ x: 0.5, y: 0.5 }}
            accessibilityLabel={`${v.name}, ${t.people(v.here)}`}
            onPress={() => (onSelect ? onSelect(v.id) : router.push({ pathname: '/venue/[id]', params: { id: v.id } }))}>
            {/* Kalabalık arttıkça pin daha parlak; seçili pin büyür. */}
            <View
              style={[
                styles.pin,
                { backgroundColor: theme.accent, opacity: v.here >= 20 || active ? 1 : 0.75 },
                active && styles.pinActive,
              ]}>
              <View style={styles.pinDot} />
              <Text style={[styles.pinText, active && { fontSize: 15 }]}>{v.here}</Text>
            </View>
          </Marker>
        );
      })}
    </MapView>
  );
  if (!recenter) return map;
  return (
    <View style={style ?? { flex: 1 }}>
      {map}
      <Pressable
        onPress={() => mapRef.current?.animateToRegion(region, 350)}
        accessibilityRole="button"
        accessibilityLabel={t.map.recenter}
        hitSlop={6}
        style={styles.recenter}>
        <Glass style={styles.recenterGlass} interactive>
          <Icon ios="location.fill" md="my_location" size={17} color={theme.text} />
        </Glass>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  me: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#0A84FF', borderWidth: 3, borderColor: '#FFFFFF' },
  pin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  recenter: { position: 'absolute', right: 10, bottom: 10 },
  recenterGlass: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pinActive: { height: 34, borderRadius: 17, paddingHorizontal: 12 },
  pinDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFFFFF' },
  pinText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
});

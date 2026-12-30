import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { LiveCount, VenueIcon, formatDistance } from '@/components/kit';
import { Text } from '@/components/text';
import { VenueMap } from '@/components/venue-map';
import { Type } from '@/constants/theme';
import { type Category } from '@/data/mock';
import { useApp } from '@/data/store';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';

type Filter = 'all' | Category;

/** Süzgeçler; 'all' "Şu an canlı", diğerleri kategori adıyla görünür. */
const FILTERS: Filter[] = ['all', 'bar', 'konser', 'yemek', 'kafe', 'acik'];

const CARD_WIDTH = 264;
const CARD_GAP = 10;

/**
 * Keşfet: tam ekran harita, üstünde cam kontroller, altta cam mekân kartları.
 * Kişilerin konumu asla gösterilmez; yalnızca mekânlar ve oradaki kişi sayısı.
 */
export default function ExploreScreen() {
  const theme = useTheme();
  const t = useT();
  const { venues, localVenues, location } = useApp();
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string>();
  const carousel = useRef<ScrollViewInstance>(null);

  // Harita bütün şehirleri gezdirir; kartlarda önce çevrendekiler (konum yoksa İstanbul), sonra diğer şehirler.
  const local = new Set(localVenues.map((v) => v.id));
  const shown = venues
    .filter((v) => filter === 'all' || v.category === filter)
    .sort((a, b) => Number(local.has(b.id)) - Number(local.has(a.id)) || b.here - a.here);
  const nearest = location && [...localVenues].sort((a, b) => a.distanceM - b.distanceM)[0];
  const place = nearest?.area ?? (location ? t.home.explore.around : 'İstanbul');

  const select = (id: string) => {
    setSelected(id);
    const index = shown.findIndex((v) => v.id === id);
    if (index >= 0) carousel.current?.scrollTo({ x: index * (CARD_WIDTH + CARD_GAP), animated: true });
  };

  return (
    <View style={{ flex: 1 }}>
      <VenueMap venues={shown} selectedId={selected} onSelect={select} style={StyleSheet.absoluteFill} />

      <SafeAreaView edges={{ top: true, bottom: true, left: true, right: true }} style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.top} pointerEvents="box-none">
          <View style={styles.topRow} pointerEvents="box-none">
            <Glass style={styles.place}>
              <Icon ios="location.fill" md="near_me" size={14} color={theme.text} />
              <Text style={[Type.subheadline, { color: theme.text, fontWeight: '600' }]}>{place}</Text>
              <Text style={[Type.subheadline, { color: theme.textSecondary }]}>· {t.home.explore.liveVenues(shown.filter((v) => local.has(v.id)).length)}</Text>
            </Glass>
          </View>
          {/* flexGrow 0: yatay ScrollView aksi hâlde tüm boşluğu kaplayıp haritaya giden dokunuşları yutuyor. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsView} contentContainerStyle={styles.chips}>
            {FILTERS.map((f) => {
              const active = f === filter;
              return (
                <Pressable
                  key={f}
                  onPress={() => setFilter(f)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}>
                  <Glass style={styles.chip} tint={active ? theme.accent : undefined} interactive>
                    <Text style={[Type.subheadline, { color: active ? theme.onAccent : theme.text, fontWeight: '600' }]}>
                      {f === 'all' ? t.home.liveNow : t.categories[f]}
                    </Text>
                  </Glass>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <ScrollView
          ref={carousel}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={CARD_WIDTH + CARD_GAP}
          decelerationRate="fast"
          contentContainerStyle={styles.carousel}
          style={styles.carouselView}>
          {shown.map((v) => (
            <Pressable
              key={v.id}
              onPress={() => router.push({ pathname: '/venue/[id]', params: { id: v.id } })}
              accessibilityRole="button"
              accessibilityLabel={t.venueCard.a11y(v.name, t.categories[v.category], formatDistance(v.distanceM, t), v.here)}>
              <Glass
                style={[styles.card, { width: CARD_WIDTH }]}
                tint={v.id === selected ? 'rgba(225, 29, 73, 0.22)' : undefined}
                interactive>
                <VenueIcon category={v.category} size={44} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[Type.headline, { color: theme.text }]} numberOfLines={1}>
                    {v.name}
                  </Text>
                  <Text style={[Type.footnote, { color: theme.textSecondary }]} numberOfLines={1}>
                    {t.categories[v.category]} · {formatDistance(v.distanceM, t)}
                  </Text>
                  <LiveCount count={v.here} text={t.live.short(v.here)} />
                </View>
              </Glass>
            </Pressable>
          ))}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flex: 1, gap: 10, paddingTop: 8 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 16 },
  place: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 20, flexShrink: 1 },
  chipsView: { flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 16 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center' },
  carouselView: { flexGrow: 0 },
  carousel: { gap: CARD_GAP, paddingHorizontal: 16, paddingBottom: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 24 },
});

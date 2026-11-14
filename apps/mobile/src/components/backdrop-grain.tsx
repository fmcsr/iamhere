import type { ReactElement, ReactNode } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Zemin gürültüsü (14.11.2026): marka gradyanının koyu, yavaş geçen ışıkları 8 bitlik ekranda halka halka
 * basamaklanıyordu (en çok boş profilde). ±1–2 seviyelik rastgele gürültü basamakların sınırını dağıtır, göz
 * kesintisiz bir geçiş görür. Gürültü içeriğin ardından gelir, yani üstünde durur: react-native-screens kaydırma
 * görünümünü ilk alt görünüm zincirinde arıyor (büyük başlık, iOS 26 kenar efekti), ilk sırada ekranın kendisi
 * kalmalı. Bu kadar hafifken yazıda ve fotoğrafta fark edilmez; dokunmayı ve VoiceOver'ı etkilemez.
 * Karo: scripts/generate-noise.swift.
 */
export function BackdropGrain({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={StyleSheet.absoluteFill}>
        {/* expo-image karo döşemiyor; React Native Image'ın "repeat" kipi döşüyor. */}
        <Image source={require('@/assets/images/noise.png')} resizeMode="repeat" style={styles.grain} />
      </View>
    </>
  );
}

/** Yığınların `screenLayout`'u: marka zemini olan ekranlara gürültü; saydam ekranlara (yer bildirme sayfası, cam sayfa) değil. */
export function withGrain({ children, options }: { children: ReactElement; options: { contentStyle?: StyleProp<ViewStyle> } }) {
  // contentStyle burada hep tek nesne: zemin ya da { backgroundColor: 'transparent' }.
  const transparent = (options.contentStyle as ViewStyle | undefined)?.backgroundColor === 'transparent';
  return transparent ? children : <BackdropGrain>{children}</BackdropGrain>;
}

const styles = StyleSheet.create({
  // ±1,3 seviye (255 × 0,01 ≈ 2,6): basamakları dağıtmaya yeter, açık zeminde de göze görünmez.
  grain: { width: '100%', height: '100%', opacity: 0.01 },
});

import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionButton } from '@/components/native-controls';
import { Text } from '@/components/text';
import { Gap, Type } from '@/constants/theme';
import { useApp } from '@/data/store';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';

/**
 * Hoş geldin (giriş öncesi): simge, ad, kısa tanıtım ve üç giriş yolu (K-09). Zemin marka gradyanı.
 * Apple ve Google şimdilik telefona şifresiz bir hesap açar; telefon numara ve kod adımlarına gider (welcome/phone.tsx,
 * welcome/code.tsx). Kullanım Koşulları'nın hemen altında küçük "Admin girişi" (09.11.2026): ekip ve deneme
 * kullanıcıları için, o da şifresiz hesap açar; mağazaya çıkmadan önce kalkacak. Hesap açılınca ad ve kullanıcı adı
 * (welcome/profile.tsx); yarıda kaldıysa açılışta oraya dönülür.
 */
export default function Welcome() {
  const theme = useTheme();
  const t = useT().auth;
  const { signIn, needsProfile } = useApp();
  const insets = useSafeAreaInsets();
  const start = async () => {
    if (await signIn()) router.replace('/welcome/profile');
  };

  if (needsProfile) return <Redirect href="/welcome/profile" />;

  return (
    // Sığdığı sürece kaymaz; küçük ekranda ya da büyük yazı boyutunda düğmeler ekran dışında kalmasın diye kayar.
    <ScrollView
      alwaysBounceVertical={false}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.page, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.hero}>
        <Image source={require('@/assets/images/icon.png')} style={styles.icon} accessibilityIgnoresInvertColors />
        <Text style={[styles.name, { color: theme.text }]}>HERE</Text>
        <Text style={[Type.title3, styles.center, { color: theme.text }]}>{t.tagline}</Text>
        <Text style={[Type.subheadline, styles.center, { color: theme.textSecondary }]}>{t.pitch}</Text>
      </View>

      <View style={styles.actions}>
        {Platform.OS === 'ios' && (
          <ActionButton title={t.apple} systemImage="apple.logo" onPress={start} color={theme.text} labelColor={theme.background} fullWidth />
        )}
        <ActionButton title={t.google} variant="glass" onPress={start} fullWidth />
        <ActionButton title={t.phone} systemImage="phone" variant="glass" onPress={() => router.push('/welcome/phone')} fullWidth />
        <View style={styles.footer}>
          <Text style={[Type.caption, styles.center, styles.terms, { color: theme.textSecondary }]}>{t.terms}</Text>
          <Pressable
            onPress={start}
            accessibilityRole="button"
            accessibilityLabel={t.admin}
            hitSlop={12}
            style={({ pressed }) => [styles.admin, { opacity: pressed ? 0.6 : 1 }]}>
            <Text style={[Type.caption, { color: theme.textSecondary }]}>
              {'•  '}
              <Text style={styles.adminLabel}>{t.admin}</Text>
            </Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'space-between', gap: 40, paddingHorizontal: 24, width: '100%', maxWidth: 520, alignSelf: 'center' },
  hero: { alignItems: 'center', gap: Gap.block },
  icon: { width: 96, height: 96, borderRadius: 22, marginBottom: 4 },
  name: { fontSize: 44, fontWeight: '800', letterSpacing: 1 },
  center: { textAlign: 'center' },
  actions: { gap: Gap.block },
  footer: { marginTop: 4, gap: Gap.tight },
  terms: { paddingHorizontal: 12 },
  admin: { alignSelf: 'center' },
  adminLabel: { fontWeight: '700', textDecorationLine: 'underline' },
});

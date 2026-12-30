import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ActionButton } from '@/components/native-controls';
import { Text } from '@/components/text';
import { Gap, Type } from '@/constants/theme';
import { useApp } from '@/data/store';
import { useBackdrop } from '@/hooks/use-backdrop';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';

/**
 * "Bağlanılamadı" (22.12.2026): telefonda kayıtlı hesap var ama veriler alınamadı. Hoş geldin sayfası gösterilmez:
 * oradaki giriş düğmeleri yeni bir hesap açar, şifresiz eski hesaba bir daha dönülemezdi.
 */
export function OfflineScreen() {
  const theme = useTheme();
  const backdrop = useBackdrop();
  const t = useT();
  const { retry } = useApp();
  const [trying, setTrying] = useState(false);

  const again = async () => {
    setTrying(true);
    await retry();
    setTrying(false);
  };

  return (
    <View style={[styles.page, { backgroundColor: theme.background }, backdrop]}>
      <Icon ios="wifi.slash" md="wifi_off" size={40} color={theme.text} />
      <Text style={[Type.title2, { color: theme.text }]} accessibilityRole="header">
        {t.errors.offlineTitle}
      </Text>
      <Text style={[Type.subheadline, styles.note, { color: theme.textSecondary }]}>{t.errors.offlineNote}</Text>
      <ActionButton title={t.actions.retry} variant="filled" onPress={again} disabled={trying} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Gap.block, padding: 32 },
  note: { textAlign: 'center', maxWidth: 360 },
  button: { marginTop: 8, alignSelf: 'center' },
});

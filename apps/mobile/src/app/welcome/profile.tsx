import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { ActionButton } from '@/components/native-controls';
import { Text, TextInput } from '@/components/text';
import { Gap, Type } from '@/constants/theme';
import { useApp } from '@/data/store';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';
import { cleanUsername, NAME_MAX, usernameProblem } from '@/lib/profile-rules';

/**
 * Girişin son adımı (09.11.2026): hesap açıldı, şimdi ad ve kullanıcı adı. Kaydedince uygulama açılır; deneme
 * süresince sahte kişilerle takipleşmiş başlarsın. Fotoğraf, hakkında ve ilgi alanları sonra Profili düzenle'den.
 */
export default function ProfileStep() {
  const theme = useTheme();
  const t = useT();
  const { createProfile, usernameTaken } = useApp();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  // Kullanıcı adına dokunulmadıkça addan önerilir (Elif Yılmaz → elif.yilmaz).
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [saving, setSaving] = useState(false);

  const shown = usernameEdited ? username : cleanUsername(name.trim().replace(/\s+/g, '.'));
  const problem = shown ? usernameProblem(shown, usernameTaken(shown)) : undefined;
  const ready = name.trim().length > 0 && shown.length > 0 && !problem && !saving;

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    await createProfile(name.trim(), shown);
    setSaving(false);
  };

  return (
    <View style={styles.page}>
      <Text style={[Type.largeTitle, { color: theme.text }]}>{t.auth.profileTitle}</Text>
      <Text style={[Type.subheadline, { color: theme.textSecondary }]}>{t.auth.profileNote}</Text>
      <GlassCard style={styles.field}>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={NAME_MAX}
          placeholder={t.profile.edit.namePlaceholder}
          placeholderTextColor={theme.textSecondary}
          textContentType="name"
          autoComplete="name"
          autoFocus
          accessibilityLabel={t.profile.edit.name}
          style={[Type.title3, styles.input, { color: theme.text }]}
        />
      </GlassCard>
      <GlassCard style={styles.field}>
        <Text style={[Type.title3, { color: theme.textSecondary }]}>@</Text>
        <TextInput
          value={shown}
          onChangeText={(text) => {
            setUsernameEdited(true);
            setUsername(cleanUsername(text));
          }}
          placeholder={t.auth.usernamePlaceholder}
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="username"
          accessibilityLabel={t.profile.edit.username}
          style={[Type.title3, styles.input, { color: theme.text }]}
        />
      </GlassCard>
      {problem && <Text style={[Type.footnote, { color: theme.accentInk }]}>{t.profile.edit.usernameProblem[problem]}</Text>}
      <ActionButton title={t.auth.start} onPress={save} disabled={!ready} fullWidth />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, paddingTop: 120, gap: Gap.block, width: '100%', maxWidth: 520, alignSelf: 'center' },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16 },
  input: { flex: 1, padding: 0 },
});

import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Avatar } from '@/components/kit';
import { ActionButton } from '@/components/native-controls';
import { PageColumn } from '@/components/page-column';
import { Text, TextInput } from '@/components/text';
import { TitleFonts, Type } from '@/constants/theme';
import { useApp, type ReportReason, type ReportTarget } from '@/data/store';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n/use-t';

const REASONS: ReportReason[] = ['taciz', 'tehdit', 'cinsel', 'nefret', 'spam', 'sahte', 'yas', 'diger'];
const NOTE_MAX = 500;
/** "Ekibe bildir"de ve "Başka bir şey"de ne olduğunu kısaca yazmak gerekir. */
const NOTE_MIN = 10;

/**
 * Bildir: bir kişiyi, paylaşımı ya da mesajı ekibe bildirir; neden seçilir, istenirse ne olduğu yazılır, kişi aynı
 * anda engellenebilir. Ya da (Ayarlar › Ekibe bildir) hiçbirine bağlı olmayan bir durumu anlatır: ör. engellediğin
 * biri başka bir hesaptan rahatsız etmeye devam ediyor. Orada asıl olan yazı: ilgili kişinin adı ayrı alan değil,
 * hatırlıyorsa yazıda geçer (30.10.2026; adı bilmeyebilir ya da yanlış hatırlayabilir), konu isteğe bağlı.
 * Göndermek için eksik ne varsa düğmenin üstünde yazar. Bildirilen kişi bunu öğrenmez. Mesaj 04:00'te silinse de
 * bildirim anındaki içerik ekipte kanıt olarak kalır (veritabanı: reports).
 */
export default function ReportScreen() {
  const theme = useTheme();
  const t = useT();
  const r = t.report;
  const params = useLocalSearchParams<{ kind?: 'user' | 'post' | 'message' | 'other'; id?: string; user?: string }>();
  const { userById, posts, messages, blocked, block, submitReport } = useApp();
  const [reason, setReason] = useState<ReportReason>();
  const [note, setNote] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  const general = params.kind === 'other' || !params.user || !params.id;
  const person = general ? undefined : userById(params.user!);
  const message = params.kind === 'message' ? messages.find((m) => m.id === params.id) : undefined;
  const post = params.kind === 'post' ? posts.find((p) => p.id === params.id) : undefined;
  const canBlock = Boolean(person && !blocked.includes(person.id));
  const noteRequired = general || reason === 'diger';
  // Gönder neden kapalı: kişi, paylaşım ya da mesaj bildirirken neden gerekir; yazı gerekiyorsa en az 10 harf.
  const missing =
    !general && !reason ? r.needReason : noteRequired && note.trim().length < NOTE_MIN ? r.needNote(NOTE_MIN) : undefined;

  const send = async () => {
    if (missing || sending) return;
    setSending(true);
    const target: ReportTarget = general
      ? { kind: 'other' }
      : { kind: params.kind as 'user' | 'post' | 'message', id: params.id!, userId: params.user! };
    // Ekibe bildir'de konu seçilmediyse "Başka bir şey". Önce bildirim: kanıt, engellemeden önceki hâliyle saklansın.
    // Gitmediyse (hata söylendi) yazılanlar yerinde kalır; "ulaştı" denmez, kişi de engellenmez.
    const ok = await submitReport(target, reason ?? 'diger', note);
    setSending(false);
    if (!ok) return;
    if (person && canBlock && alsoBlock) block(person.id);
    setSent(true);
  };

  if (sent) {
    return (
      <View style={styles.done}>
        <Stack.Title {...TitleFonts}>{general ? r.titleGeneral : r.title}</Stack.Title>
        <Icon ios="checkmark.shield.fill" md="verified_user" size={44} color={theme.accent} />
        <Text style={[Type.title3, { color: theme.text, textAlign: 'center' }]}>{r.sentTitle}</Text>
        <Text style={[Type.subheadline, { color: theme.textSecondary, textAlign: 'center' }]}>
          {general ? r.sentNoteGeneral : r.sentNote}
        </Text>
        <ActionButton title={t.report.close} variant="filled" fullWidth onPress={() => router.back()} style={styles.doneButton} />
      </View>
    );
  }

  const noteField = (
    <View style={[styles.field, styles.noteField, { backgroundColor: theme.fill }]}>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder={general ? r.notePlaceholderGeneral : noteRequired ? r.notePlaceholderRequired : r.notePlaceholder}
        placeholderTextColor={theme.textSecondary}
        accessibilityLabel={r.noteA11y}
        maxLength={NOTE_MAX}
        multiline
        style={[Type.body, styles.noteInput, { color: theme.text }]}
      />
    </View>
  );

  return (
    // Klavye açılınca yazılan alan görünür kalır, düğmeye klavye kapanmadan da dokunulur.
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}>
      <Stack.Title {...TitleFonts}>{general ? r.titleGeneral : r.title}</Stack.Title>
      <PageColumn style={styles.content}>
        {general ? (
          <>
            <Text style={[Type.subheadline, { color: theme.textSecondary }]}>{r.generalIntro}</Text>
            {noteField}
          </>
        ) : (
          person && (
            <GlassCard style={styles.target}>
              <View style={styles.targetHead}>
                <Avatar name={person.displayName} color={person.avatarColor} uri={person.avatarUri} size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={[Type.headline, { color: theme.text }]} numberOfLines={1}>
                    @{person.username}
                  </Text>
                  <Text style={[Type.footnote, { color: theme.textSecondary }]}>{r.kind[params.kind as 'user' | 'post' | 'message']}</Text>
                </View>
                {post && <Image source={{ uri: post.imageUri }} style={styles.postThumb} contentFit="cover" />}
              </View>
              {message && (
                <Text style={[Type.subheadline, { color: theme.text }]} numberOfLines={3}>
                  “{message.text}”
                </Text>
              )}
            </GlassCard>
          )
        )}

        <Text style={[Type.section, { color: theme.text }]}>{general ? r.topic : r.why}</Text>
        <GlassCard style={styles.list}>
          {REASONS.map((key, i) => {
            const on = reason === key;
            return (
              <View key={key}>
                {i > 0 && <View style={[styles.separator, { backgroundColor: theme.separator }]} />}
                <Pressable
                  // Ekibe bildir'de konu isteğe bağlı: seçileni yeniden dokununca kaldırırsın.
                  onPress={() => setReason(general && on ? undefined : key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  style={({ pressed }) => [styles.reason, { opacity: pressed ? 0.6 : 1 }]}>
                  <Text style={[Type.body, { color: theme.text, flex: 1 }]}>{r.reasons[key]}</Text>
                  {on && <Icon ios="checkmark" md="check" size={16} color={theme.accentInk} />}
                </Pressable>
              </View>
            );
          })}
        </GlassCard>

        {!general && noteField}

        {canBlock && person && (
          <View style={styles.blockRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[Type.body, { color: theme.text }]}>{r.alsoBlock(`@${person.username}`)}</Text>
              <Text style={[Type.footnote, { color: theme.textSecondary }]}>{r.alsoBlockNote}</Text>
            </View>
            <Switch value={alsoBlock} onValueChange={setAlsoBlock} accessibilityLabel={r.alsoBlock(`@${person.username}`)} />
          </View>
        )}

        <View style={styles.notes}>
          <Text style={[Type.footnote, { color: theme.textSecondary }]}>{general ? r.privateNoteGeneral : r.privateNote}</Text>
          <Text style={[Type.footnote, { color: theme.text, fontWeight: '600' }]}>{r.emergency}</Text>
        </View>

        {missing && (
          <Text style={[Type.footnote, { color: theme.textSecondary, textAlign: 'center' }]} accessibilityLiveRegion="polite">
            {missing}
          </Text>
        )}
        <ActionButton title={r.send} variant="filled" fullWidth disabled={Boolean(missing)} onPress={send} />
      </PageColumn>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 40 },
  content: { padding: 16, gap: 14 },
  target: { borderRadius: 20, padding: 14, gap: 10 },
  targetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  postThumb: { width: 44, height: 55, borderRadius: 8 },
  list: { borderRadius: 20, paddingHorizontal: 14, paddingVertical: 2 },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 },
  separator: { height: StyleSheet.hairlineWidth },
  field: { borderRadius: 16, paddingHorizontal: 14 },
  noteField: { paddingTop: 4, paddingBottom: 8 },
  noteInput: { minHeight: 88, maxHeight: 180, paddingTop: 10, textAlignVertical: 'top' },
  blockRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  notes: { gap: 6 },
  done: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  doneButton: { marginTop: 12, alignSelf: 'stretch' },
});

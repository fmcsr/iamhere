import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { strings } from '@/i18n';

/** Menüdeki bir seçenek. `destructive`: iOS'ta kırmızı yazılır. */
export type MenuChoice = { label: string; destructive?: boolean; onPress: () => void };

/** iOS, eylem menüsü kapanırken açılan sayfayı ya da uyarıyı gösteremiyor; seçim menü kapandıktan sonra çalışır. */
const AFTER_SHEET_MS = 350;
/** Android'in uyarı penceresinde en fazla üç düğme olur; fazlası sessizce düşer. */
const ANDROID_MAX_BUTTONS = 3;

/**
 * Yerel seçenek menüsü: iOS'ta alttan açılan eylem sayfası, Android'de uyarı penceresi (dışına dokununca ya da
 * geri tuşuyla kapanır). Android'de üçten fazla seçenek varsa ilk ikisi ve "Diğer seçenekler" gösterilir.
 */
export function showMenu(title: string | undefined, choices: MenuChoice[]) {
  const { cancel, more } = strings().actions;
  if (Platform.OS === 'ios') {
    const destructive = choices.flatMap((c, i) => (c.destructive ? [i] : []));
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...choices.map((c) => c.label), cancel],
        cancelButtonIndex: choices.length,
        destructiveButtonIndex: destructive.length ? destructive : undefined,
      },
      (index) => {
        const choice = choices[index];
        if (choice) setTimeout(choice.onPress, AFTER_SHEET_MS);
      },
    );
    return;
  }
  const shown =
    choices.length > ANDROID_MAX_BUTTONS
      ? [...choices.slice(0, ANDROID_MAX_BUTTONS - 1), { label: more, onPress: () => showMenu(title, choices.slice(ANDROID_MAX_BUTTONS - 1)) }]
      : choices;
  const buttons = shown.map((c) => ({ text: c.label, onPress: c.onPress }));
  Alert.alert(
    title ?? '',
    undefined,
    buttons.length < ANDROID_MAX_BUTTONS ? [...buttons, { text: cancel, style: 'cancel' as const }] : buttons,
    { cancelable: true },
  );
}

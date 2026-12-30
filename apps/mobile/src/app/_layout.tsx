import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
  DMSans_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/dm-sans';
import { isRunningInExpoGo } from 'expo';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { LogBox } from 'react-native';

import { withGrain } from '@/components/backdrop-grain';
import { OfflineScreen } from '@/components/offline-screen';
import { Colors, HeaderFonts } from '@/constants/theme';
import { AppProvider, useApp } from '@/data/store';
import { useBackdrop } from '@/hooks/use-backdrop';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { STRINGS } from '@/i18n';
import { useStillHereResponses } from '@/lib/still-here';

// Yazılar (DM Sans) yüklenene ve kayıtlı görünüm (açık/koyu) ekrana yansıyana kadar açılış ekranı
// kalır: telefon açık modda olsa da "Koyu" seçen kullanıcı açılışta beyaz flaş görmez.
// Kalkarken yumuşakça solar (Expo Go desteklemez).
SplashScreen.preventAutoHideAsync();
if (!isRunningInExpoGo()) SplashScreen.setOptions({ duration: 250, fade: true });

// React Native'in bilinen, zararsız geliştirme uyarısı (yerel sekme/başlık animasyonlarından);
// simülatörde sekme çubuğunun üstünü kapatmasın.
LogBox.ignoreLogs(['Sending `onAnimatedValueUpdate` with no listeners registered.']);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
    DMSans_800ExtraBold,
  });
  // Yazı yüklenmeden çizilirse önce sistem yazısı görünür; bu sürede açılış ekranı kalır.
  if (!fontsLoaded && !fontError) return null;

  return (
    <AppProvider>
      <RootStack />
    </AppProvider>
  );
}

function RootStack() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const backdrop = useBackdrop();
  const { settings, appearanceLoaded, offline, lang, signedIn, checkIn, stillHere, leaveVenue } = useApp();
  const title = STRINGS[lang].titles;
  // "Hâlâ orada mısın?" bildiriminin düğmeleri.
  useStillHereResponses(STRINGS[lang], { venueId: checkIn?.venueId, onStillHere: stillHere, onLeft: leaveVenue });
  const ready = appearanceLoaded && (settings.appearance === 'system' || settings.appearance === scheme);

  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  // Oturum kaydı okunmadan yönlendirme yapılmasın (açılış ekranı hâlâ üstte).
  if (!appearanceLoaded) return null;
  // Kayıtlı hesap var ama bağlantı yok: hoş geldin sayfasına düşmesin.
  if (offline) return <OfflineScreen />;

  const theme = Colors[scheme];
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  // Başlık düğmeleri metin renginde (fuşya değil); zemin uygulamanın kendi rengi (beyaz parlama olmasın).
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, primary: theme.text, background: theme.background, card: theme.surface, text: theme.text, border: theme.separator },
  };

  return (
    <ThemeProvider value={navigationTheme}>
      {/* Her ekranın zemini marka gradyanı; ekran kendi zeminini taşıdığı için geçişlerde üst üste binme olmaz.
          Gürültüyü (tabs) ve welcome'da içteki yığınların ekranları alır; burada da eklense iki kat olurdu. */}
      <Stack
        screenOptions={{ headerBackButtonDisplayMode: 'minimal', contentStyle: backdrop, ...HeaderFonts }}
        screenLayout={({ route, ...args }) => (route.name === '(tabs)' || route.name === 'welcome' ? args.children : withGrain(args))}>
        {/* Girişsiz kullanıcı yalnızca hoş geldin ve giriş sayfalarını görür; çıkış yapınca oraya döner. */}
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="welcome" options={{ headerShown: false, animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="venue/[id]" options={{ title: '' }} />
          <Stack.Screen name="chat/[id]" options={{ title: title.chat }} />
          {/* Profil kapağı ekranın en üstünden başlar; geri ve ••• düğmeleri kapağın üstünde (kendi profilin gibi). */}
          <Stack.Screen name="user/[username]" options={{ headerShown: false }} />
          {/* Yer bildirme sayfası: ekranın üstünde saydam katman; sayfa alttan kendi animasyonuyla kayar. */}
          <Stack.Screen
            name="check-in/[venueId]"
            options={{ presentation: 'transparentModal', animation: 'none', headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}
          />
          {/* Yarım yükseklikte cam sayfa: zemin şeffaf kalır ki iOS 26+ camı görünsün. */}
          <Stack.Screen
            name="people/[venueId]"
            options={{
              presentation: 'formSheet',
              sheetAllowedDetents: [0.5, 1],
              sheetGrabberVisible: true,
              headerShown: false,
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
          <Stack.Screen name="settings" options={{ title: title.settings }} />
          {/* Alttan açılan sayfa; üstte arkadaki profil görünür. İçerik kendi içinde kaymaz (edit-profile.tsx). */}
          <Stack.Screen name="edit-profile" options={{ presentation: 'modal', title: title.editProfile }} />
          <Stack.Screen name="new-message" options={{ title: title.newMessage }} />
          <Stack.Screen name="follows" options={{ title: '' }} />
          <Stack.Screen name="posts" options={{ title: title.posts }} />
          <Stack.Screen name="nights" options={{ title: title.memories }} />
          {/* Bildir ve Ayarlar › Ekibe bildir: alttan açılan sayfa. */}
          <Stack.Screen name="report" options={{ presentation: 'modal', title: '' }} />
          <Stack.Screen name="blocked" options={{ title: '' }} />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}

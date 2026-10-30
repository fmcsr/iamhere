import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';

import type { Venue } from '@/data/mock';
import { strings, type Strings } from '@/i18n';
import { nextReset } from '@/lib/night';

/**
 * "Hâlâ orada mısın?" (K-06, 28.10.2026): yer bildirdikten 3 saat sonra bir kez sorulur; "Evet, buradayım"
 * canlı sayıda tutar, "Ayrıldım" yer bildirimini kapatır (sohbet 04:00'e kadar okunur). Cevapsızsa hiçbir şey
 * değişmez. Telefonun kendi (yerel) bildirimi: sunucu ve bildirim servisi yok, maliyeti yok. Başka yerde yer
 * bildirince ya da "Ayrıldım" deyince iptal edilir.
 */
const ASK_AFTER_S = 3 * 60 * 60;
/** Sabit kimlik: yeni yer bildirimi bekleyen soruyu değiştirir, iptal için kimliği saklamak gerekmez. */
const REQUEST_ID = 'still-here';
const CATEGORY = 'stillhere';
const YES = 'yes';
const LEFT = 'left';

// Uygulama açıkken gelen bildirim de üstte görünsün.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/**
 * Yer bildirince çağrılır: önceki mekânın sorusu (bekleyen ya da gösterilmiş) kalkar; izin yoksa bir kez sorar,
 * 3 saat sonrasına soruyu kurar. Soru 04:00'ten sonraya düşüyorsa kurulmaz: yer bildirimi zaten o an biter.
 */
export async function scheduleStillHere(venue: Venue, t: Strings = strings()) {
  await cancelStillHere();
  if (Date.now() + ASK_AFTER_S * 1000 >= nextReset(new Date()).getTime()) return;
  let { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted && canAskAgain) ({ granted } = await Notifications.requestPermissionsAsync());
  if (!granted) return;
  await Notifications.scheduleNotificationAsync({
    identifier: REQUEST_ID,
    content: { title: t.home.stillHere.title, body: t.home.stillHere.body(venue.name), categoryIdentifier: CATEGORY, data: { venueId: venue.id } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: ASK_AFTER_S },
  });
}

/** Bekleyen soruyu iptal eder, gösterilmiş ama cevaplanmamış olanı da bildirim merkezinden kaldırır. */
export async function cancelStillHere() {
  // Biri başarısız olsa da öteki yapılsın; yeni soru da kurulabilsin.
  await Promise.all([
    Notifications.cancelScheduledNotificationAsync(REQUEST_ID).catch(() => {}),
    Notifications.dismissNotificationAsync(REQUEST_ID).catch(() => {}),
  ]);
}

/**
 * Bildirimin düğmeleri ve cevabı. Düğme yazıları seçili dilde (dil değişince yeniden kaydedilir). Bildirime
 * dokununca o mekânın sohbeti açılır. Düğmeler yalnızca sorulan mekânda hâlâ yer bildirimin varsa işler: eski bir
 * sorunun "Ayrıldım"ı yeni mekândaki yer bildirimini kapatmaz. `venueId`: şu an yer bildirdiğin mekân.
 */
export function useStillHereResponses(
  t: Strings,
  { venueId: current, onStillHere, onLeft }: { venueId?: string; onStillHere: () => void; onLeft: () => void },
) {
  useEffect(() => {
    Notifications.setNotificationCategoryAsync(CATEGORY, [
      { identifier: YES, buttonTitle: t.home.stillHere.yes, options: { opensAppToForeground: false } },
      { identifier: LEFT, buttonTitle: t.home.leave.button, options: { isDestructive: true, opensAppToForeground: true } },
    ]).catch(() => {});
  }, [t]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const venueId = response.notification.request.content.data?.venueId;
      if (typeof venueId !== 'string') return;
      if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
        router.push({ pathname: '/chat/[id]', params: { id: `c-${venueId}` } });
      } else if (venueId === current) {
        if (response.actionIdentifier === YES) onStillHere();
        else if (response.actionIdentifier === LEFT) onLeft();
      }
    });
    return () => subscription.remove();
  }, [current, onStillHere, onLeft]);
}

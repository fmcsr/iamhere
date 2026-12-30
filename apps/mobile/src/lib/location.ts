import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export type Coords = { latitude: number; longitude: number };

/** İki nokta arası metre (kısa mesafelerde yeterince doğru). */
export function metresBetween(a: Coords, b: Coords): number {
  const r = Math.PI / 180;
  const x = (b.longitude - a.longitude) * r * Math.cos(((a.latitude + b.latitude) / 2) * r);
  const y = (b.latitude - a.latitude) * r;
  return Math.round(Math.sqrt(x * x + y * y) * 6_371_000);
}

/** Bundan eski ya da bundan kaba bir konumla yer bildirilmez: kişi mekândan çoktan ayrılmış olabilir. */
const MAX_AGE_MS = 60_000;
const MAX_ERROR_M = 100;
const FIX_TIMEOUT_MS = 12_000;

const toCoords = ({ coords: c }: Location.LocationObject): Coords => ({ latitude: c.latitude, longitude: c.longitude });

/** Şu anki konum: yer bildirirken ekrandaki (belki eski) konuma güvenilmez, yenisi alınır. Alınamazsa null. */
export async function currentPosition(): Promise<Coords | null> {
  try {
    // Uygulama konumu zaten izliyor; birkaç saniyelik konum yeter. Daha eskisi alınmaz ki reddedilince tekrar denemek işe yarasın.
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 3_000, requiredAccuracy: 30 });
    if (recent) return toCoords(recent);
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), FIX_TIMEOUT_MS)),
    ]);
    if (fix) return toCoords(fix);
    // Kapalı mekânda yeni konum gecikebilir: son bir dakikanın konumu yeter.
    const last = await Location.getLastKnownPositionAsync({ maxAge: MAX_AGE_MS, requiredAccuracy: MAX_ERROR_M });
    return last && toCoords(last);
  } catch {
    return null;
  }
}

/**
 * Telefonun konumu (09.11.2026: gerçek konum). İzin bir kez sorulur (`enabled` olunca: girişten sonra); uygulama
 * öndeyken izlenir (10 m'de bir). İzin yoksa `null` ve `denied`: mekânlar yine listelenir, yer bildirilemez. İzin sonra
 * iOS Ayarları'ndan verilirse uygulamaya dönünce kendiliğinden başlar.
 */
export function useDeviceLocation(enabled: boolean): { coords: Coords | null; denied: boolean } {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    let starting = false;
    const start = async (ask: boolean) => {
      if (starting || subscription) return;
      starting = true;
      try {
        const { status } = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
        if (cancelled) return;
        setDenied(status !== 'granted');
        if (status !== 'granted') return;
        const update = (position: Location.LocationObject) => setCoords(toCoords(position));
        const first = await Location.getLastKnownPositionAsync({ maxAge: MAX_AGE_MS, requiredAccuracy: MAX_ERROR_M });
        if (first && !cancelled) update(first);
        const watching = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 10 }, update);
        if (cancelled) watching.remove();
        else subscription = watching;
      } catch {
        // Konum servisleri kapalı olabilir; uygulamaya dönünce yine denenir.
        if (!cancelled) setDenied(true);
      } finally {
        starting = false;
      }
    };
    start(true);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') start(false);
    });
    return () => {
      cancelled = true;
      app.remove();
      subscription?.remove();
    };
  }, [enabled]);

  return { coords, denied };
}

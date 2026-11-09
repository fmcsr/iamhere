import * as Location from 'expo-location';
import { useEffect, useState } from 'react';

export type Coords = { latitude: number; longitude: number };

/** İki nokta arası metre (kısa mesafelerde yeterince doğru). */
export function metresBetween(a: Coords, b: Coords): number {
  const r = Math.PI / 180;
  const x = (b.longitude - a.longitude) * r * Math.cos(((a.latitude + b.latitude) / 2) * r);
  const y = (b.latitude - a.latitude) * r;
  return Math.round(Math.sqrt(x * x + y * y) * 6_371_000);
}

/**
 * Telefonun konumu (09.11.2026: gerçek konum). İzin bir kez sorulur (`enabled` olunca: girişten sonra); uygulama
 * öndeyken izlenir (10 m'de bir). İzin yoksa `null`: mekânlar yine listelenir, yer bildirilemez.
 */
export function useDeviceLocation(enabled: boolean): { coords: Coords | null; denied: boolean } {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (status !== 'granted') {
        setDenied(true);
        return;
      }
      const update = ({ coords: c }: Location.LocationObject) => setCoords({ latitude: c.latitude, longitude: c.longitude });
      const first = await Location.getLastKnownPositionAsync();
      if (first && !cancelled) update(first);
      subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 10 }, update);
      if (cancelled) subscription.remove();
    })().catch(() => setDenied(true));
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [enabled]);

  return { coords, denied };
}

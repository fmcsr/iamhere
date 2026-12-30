import 'expo-sqlite/localStorage/install';

import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

/**
 * Veritabanı (Supabase). Adres ve herkese açık anahtar .env'den (bkz. .env.example); anahtar herkese açıktır, veriyi
 * veritabanındaki kurallar (RLS) korur. Oturum telefonda saklanır ve uygulama öndeyken yenilenir.
 */
export const supabase = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
  auth: { storage: localStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});

/** Profil fotoğrafının adresi: dış bağlantıysa olduğu gibi, değilse `profiles` deposundaki dosya (herkese açık). */
export function profilePhotoUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//.test(path)) return path;
  return supabase.storage.from('profiles').getPublicUrl(path).data.publicUrl;
}

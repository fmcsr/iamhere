import AsyncStorage from '@react-native-async-storage/async-storage';
import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Appearance, Platform } from 'react-native';

import type { BackdropVariant } from '@/constants/theme';

import type { Conversation, Message, Plan, Post, PresenceVisibility, User, Venue } from './mock';
import {
  check,
  insertOnce,
  loadPerson,
  loadWorld,
  PROFILE_COLUMNS,
  uniqueById,
  uploadPhoto,
  type BlockedRow,
  type CheckInRow,
  type PersonHistory,
  type PostRow,
  type ProfileRow,
  type World,
} from './db';
import { resolveLang, setLang, strings, type Lang, type LanguageSetting } from '@/i18n';
import { currentPosition, metresBetween, useDeviceLocation } from '@/lib/location';
import { clockTime, nextReset } from '@/lib/night';
import { collectNights, dayNumber, nightKeyOf, tonightKey } from '@/lib/nights';
import { cancelStillHere, scheduleStillHere } from '@/lib/still-here';
import { profilePhotoUrl, supabase } from '@/lib/supabase';

export type { PresenceVisibility };

/** Görünüm: sistemi izle ya da her zaman açık / koyu. Cihazda saklanır. */
export type AppearanceMode = 'system' | 'light' | 'dark';

const APPEARANCE_KEY = 'here.appearance';

/** Ayarlar › Görünüm alanının üç tasarım seçeneği. */
export type AppearanceUI = 'onizleme' | 'ios' | 'menu';

/** Tasarım denemesi (prototip): karşılaştırıp karar vermek için; cihazda saklanır. */
export type Trial = { backdrop: BackdropVariant; appearanceUI: AppearanceUI };

const TRIAL_KEY = 'here.trial';
/** Uygulamanın dili; cihazda saklanır. */
const LANGUAGE_KEY = 'here.language';
/** Okunan sohbetler (sohbet + son mesaj) ve sessize alınanlar; yalnızca bu telefonda. */
const READ_KEY = 'here.read';
const MUTED_KEY = 'here.muted';
/** Mesajlar her gece silindiği için eski okundu kayıtları birikmesin. */
const READ_KEEP = 300;
/** İlk yükleme bu kadar sürerse "bağlanılamadı" sayfası çıkar; yükleme arkada sürer. */
const FIRST_LOAD_MS = 15_000;
const LANGUAGES: LanguageSetting[] = ['system', 'tr', 'en'];
type ProfileEdit = Pick<User, 'displayName' | 'username' | 'bio' | 'interests' | 'avatarUri' | 'coverUri'>;
const BACKDROPS: BackdropVariant[] = ['ust', 'kose', 'genis'];
const APPEARANCE_UIS: AppearanceUI[] = ['onizleme', 'ios', 'menu'];

type Settings = {
  privateAccount: boolean;
  presenceVisibility: PresenceVisibility;
  appearance: AppearanceMode;
  /** Ayarlar › Dil: Sistem / Türkçe / English. */
  language: LanguageSetting;
};

/** Seçimi tüm yerel arayüze uygular (sekme çubuğu, cam, haritalar, SwiftUI dahil). */
function applyAppearance(mode: AppearanceMode) {
  Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode);
}

/** `stillHereAt`: "Hâlâ orada mısın?" sorusuna "Evet, buradayım". */
type CheckIn = { venueId: string; at: number; stillHereAt?: number };

/** Yer bildirimi; fotoğraf çektiysen paylaşım da olur: altına yazı ve "Kimlerle?" etiketi. */
type CheckInInput = { venueId: string; text: string; imageUri?: string; tagged: string[] };

/** Bildirme nedeni; ekip görür (veritabanında reports.reason). */
export type ReportReason = 'taciz' | 'tehdit' | 'cinsel' | 'nefret' | 'spam' | 'sahte' | 'yas' | 'diger';

/**
 * Neyin bildirildiği: bir kişi, paylaşım ya da mesaj; ya da hiçbirine bağlı olmayan bir durum ("Ekibe bildir",
 * ör. engellediğin biri başka bir hesaptan rahatsız etmeye devam ediyor; ilgili kişinin adı yazının içinde geçer).
 */
export type ReportTarget = { kind: 'user' | 'post' | 'message'; id: string; userId: string } | { kind: 'other' };

const PRESENCE_TO_APP = { everyone: 'herkes', mutual: 'karsilikli', nobody: 'kimse' } as const;
const PRESENCE_TO_DB = { herkes: 'everyone', karsilikli: 'mutual', kimse: 'nobody' } as const;

/** Profil fotoğrafı yokken baş harfin zemini: kişiye göre sabit bir renk. */
const AVATAR_COLORS = ['#7048E8', '#C2410C', '#0B7285', '#A61E4D', '#2B8A3E', '#5F3DC4', '#1864AB', '#C92A2A', '#5C940D', '#D6336C', '#1971C2', '#E8590C'];
const colorFor = (id: string) => {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

/** Canlı sayıdaki gibi: son 3 saatte gelen ya da "Hâlâ buradayım" diyen, ayrılmamış. */
const LIVE_WINDOW_MS = 3 * 3_600_000;
const isLive = (c: CheckInRow, tonight: string) =>
  c.cycle_date === tonight && !c.left_at && (Boolean(c.still_here_at) || Date.parse(c.created_at) > Date.now() - LIVE_WINDOW_MS);

/** Planın saati ("00:30") bu gecenin hangi anı: 04:00'ten önceki saatler ertesi güne düşer. */
const planStartsAt = (time: string, tonight: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.parse(`${tonight}T00:00:00+03:00`) + ((h < 4 ? 24 : 0) + h) * 3_600_000 + m * 60_000).toISOString();
};

/** Veritabanının hata mesajını kişiye anlatır. */
function explain(error: unknown): string {
  const t = strings().errors;
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('too_far')) return t.tooFar;
  if (message.includes('location_required')) return t.noLocation;
  if (message.includes('link_in_request')) return t.linkInRequest;
  if (message.includes('request_limit')) return t.requestLimit;
  if (message.includes('profiles_username_key')) return t.usernameTaken;
  return t.generic;
}

function showError(error: unknown) {
  Alert.alert(strings().errors.title, explain(error));
}

/** Fotoğraf yüklenemedi: yer bildirimi yapıldı, yalnızca fotoğraf için yeniden denensin mi? (Webde uyarı penceresi yok.) */
const askRetryPhoto = () =>
  new Promise<boolean>((resolve) => {
    if (Platform.OS === 'web') return resolve(false);
    const t = strings();
    Alert.alert(t.errors.photoTitle, t.errors.photoNote, [
      { text: t.errors.photoSkip, style: 'cancel', onPress: () => resolve(false) },
      { text: t.actions.retry, onPress: () => resolve(true) },
    ]);
  });

/** Henüz yüklenmemiş ya da görünmeyen bir kişi (ör. seni engelleyen). */
const unknownUser = (id: string): User => ({ id, username: 'hesap', displayName: '—', bio: '', interests: [], avatarColor: '#868E96' });

function useAppState() {
  const [prefs, setPrefs] = useState<Pick<Settings, 'appearance' | 'language'>>({ appearance: 'system', language: 'system' });
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [trial, setTrialState] = useState<Trial>({ backdrop: 'ust', appearanceUI: 'onizleme' });
  // Oturum ve veritabanından okunan her şey.
  const [session, setSession] = useState<Session | null>(null);
  /** Açılış bitti: oturum olmadığı kesinleşti ya da ilk veriler geldi. Bir kez true olur, öyle kalır. */
  const [started, setStarted] = useState(false);
  /** Kayıtlı oturum olmadığı kesinleşti: ancak o zaman hoş geldin sayfası çıkar. */
  const [signedOut, setSignedOut] = useState(false);
  /** Kayıtlı oturum var ama veriler alınamadı (bağlantı yok): yeni hesap açtırılmaz, yeniden denenir. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [loaded, setWorld] = useState<World | null>(null);
  // Profili açılan kişilerin geçmişi (geceler, eski paylaşımlar); akışla birlikte her dakika okunmaz.
  const [histories, setHistories] = useState<Record<string, PersonHistory>>({});
  // Yenilemeler sıra numarası alır: geç gelen eski cevap yenisinin üstüne yazmaz.
  const requested = useRef(0);
  const applied = useRef(0);
  // Süren yazma işleri: aynı düğmeye iki kez dokununca ikincisi yok sayılır.
  const busy = useRef(new Set<string>());
  // Telefonda kalanlar: okunan sohbetler ve sessize alınanlar (paylaşımları akışta görünmez).
  const [readConversations, setReadConversations] = useState<Set<string>>(() => new Set());
  const [muted, setMuted] = useState<string[]>([]);

  const myId = session?.user.id ?? '';
  // Başka bir hesabın geç gelen verisi gösterilmez.
  const world = loaded && loaded.myId === myId ? loaded : null;
  const signedIn = Boolean(session && world?.me);
  const { coords, denied: locationDenied } = useDeviceLocation(signedIn);

  const settings: Settings = {
    ...prefs,
    privateAccount: world?.me?.is_private ?? false,
    presenceVisibility: PRESENCE_TO_APP[world?.me?.presence_visibility ?? 'mutual'],
  };
  const lang: Lang = resolveLang(settings.language);

  // Kayıtlı görünüm tercihini, tasarım denemesini ve dili açılışta uygula.
  useEffect(() => {
    Promise.all([APPEARANCE_KEY, TRIAL_KEY, LANGUAGE_KEY, READ_KEY, MUTED_KEY].map((key) => AsyncStorage.getItem(key)))
      .then(([value, saved, language, read, mutedIds]) => {
        if (LANGUAGES.includes(language as LanguageSetting)) {
          const setting = language as LanguageSetting;
          setLang(resolveLang(setting));
          setPrefs((s) => ({ ...s, language: setting }));
        }
        if (value === 'light' || value === 'dark' || value === 'system') {
          applyAppearance(value);
          setPrefs((s) => ({ ...s, appearance: value }));
        }
        if (read) setReadConversations((prev) => new Set([...(JSON.parse(read) as string[]), ...prev]));
        if (mutedIds) setMuted(JSON.parse(mutedIds) as string[]);
        const parsed = saved ? (JSON.parse(saved) as Partial<Trial>) : {};
        setTrialState((t) => ({
          backdrop: BACKDROPS.includes(parsed.backdrop as BackdropVariant) ? (parsed.backdrop as BackdropVariant) : t.backdrop,
          appearanceUI: APPEARANCE_UIS.includes(parsed.appearanceUI as AppearanceUI) ? (parsed.appearanceUI as AppearanceUI) : t.appearanceUI,
        }));
      })
      .catch(() => {})
      .finally(() => setPrefsLoaded(true));
  }, []);

  // Okunan sohbetler ve sessize alınanlar değişince saklanır.
  useEffect(() => {
    if (prefsLoaded) AsyncStorage.setItem(READ_KEY, JSON.stringify([...readConversations].slice(-READ_KEEP))).catch(() => {});
  }, [prefsLoaded, readConversations]);
  useEffect(() => {
    if (prefsLoaded) AsyncStorage.setItem(MUTED_KEY, JSON.stringify(muted)).catch(() => {});
  }, [prefsLoaded, muted]);

  /**
   * Telefonda saklanan oturumu okur. Süresi dolmuş oturum bağlantı yokken yenilenemez: bu "çıkış yapılmış" demek
   * değildir. Şifresiz hesaba yeniden girilemediği için bu ayrım önemli: oturum varken yeni hesap açılmaz.
   */
  const restoreSession = async (): Promise<Session | null> => {
    const { data, error } = await supabase.auth.getSession();
    if (data.session) {
      setSession(data.session);
      setSignedOut(false);
    } else if (error && isAuthRetryableFetchError(error)) setLoadFailed(true);
    else {
      setLoadFailed(false);
      setSignedOut(true);
      setStarted(true);
    }
    return data.session;
  };

  // Oturum açılışta geri gelir, çıkışta kapanır.
  useEffect(() => {
    const first = setTimeout(() => restoreSession().catch(() => setLoadFailed(true)), 0);
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (next) {
        setSession(next);
        setSignedOut(false);
      } else if (event === 'SIGNED_OUT') {
        setSession(null);
        setWorld(null);
        setHistories({});
        setLoadFailed(false);
        setSignedOut(true);
        setStarted(true);
      }
    });
    return () => {
      clearTimeout(first);
      data.subscription.unsubscribe();
    };
  }, []);

  // Çok yavaş bağlantıda açılış ekranında kalınmasın; veri gelince "bağlanılamadı" sayfası kendiliğinden kapanır.
  useEffect(() => {
    if (started) return;
    const slow = setTimeout(() => setLoadFailed(true), FIRST_LOAD_MS);
    return () => clearTimeout(slow);
  }, [started]);

  /** Her şeyi veritabanından yeniden okur. */
  const reload = async () => {
    if (!myId) return;
    const order = ++requested.current;
    try {
      const next = await loadWorld(myId, tonightKey());
      if (order < applied.current) return;
      applied.current = order;
      setWorld(next);
      setLoadFailed(false);
      setStarted(true);
    } catch {
      // Bağlantı yoksa eldeki veriyle devam; bir sonraki yenilemede yine denenir. Elde veri yoksa "bağlanılamadı" sayfası.
      setLoadFailed(true);
    }
  };

  /** "Bağlanılamadı" sayfasındaki düğme: önce oturum, sonra veriler. */
  const retry = async () => {
    if (myId) await reload();
    else await restoreSession().catch(() => null);
  };

  // Oturum açılınca yükle; sonra dakikada bir ve 04:00'te (gece biter) yenile.
  useEffect(() => {
    if (!myId) return;
    const first = setTimeout(reload, 0);
    const every = setInterval(reload, 60_000);
    const atReset = setTimeout(reload, nextReset(new Date()).getTime() - Date.now() + 5_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      clearTimeout(atReset);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId]);

  // Sohbetler canlı: yeni mesaj, plan ya da katılım gelince yeniden oku.
  useEffect(() => {
    if (!myId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 400);
    };
    const channel = supabase
      .channel('here-sohbetler')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plans' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_participants' }, soon)
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId]);

  /** Bir yazma işi: önce veritabanına, sonra yeniden okuma; hata olursa kişiye söylenir. */
  const write = async (work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await work();
      await reload();
      return true;
    } catch (error) {
      showError(error);
      // Beklenmez: bağlantı yokken yenileme uzun sürer, düğme o sürece kilitli kalmasın.
      reload().catch(() => {});
      return false;
    }
  };

  /** Aynı iş sürerken gelen ikinci dokunuşu yok sayar (ör. "Takip et"e art arda basmak). */
  const once = async (key: string, work: () => Promise<unknown>): Promise<boolean> => {
    if (busy.current.has(key)) return false;
    busy.current.add(key);
    try {
      return await write(work);
    } finally {
      busy.current.delete(key);
    }
  };

  /** Kişinin geçmişini okur; profili, anıları ya da paylaşımları açılınca çağrılır. Kendi geçmişim zaten hep yüklü. */
  const loadHistory = async (userId: string) => {
    if (!myId || userId === 'me') return;
    try {
      const history = await loadPerson(userId);
      setHistories((prev) => ({ ...prev, [userId]: history }));
    } catch {
      // Bağlantı yoksa akıştaki kadarı görünür.
    }
  };

  /** Paylaşımları hem akışta hem açılmış profillerin geçmişinde değiştirir. */
  const patchPosts = (change: (posts: PostRow[]) => PostRow[]) => {
    setWorld((w) => w && { ...w, posts: change(w.posts) });
    setHistories((prev) => Object.fromEntries(Object.entries(prev).map(([id, h]) => [id, { ...h, posts: change(h.posts) }])));
  };

  // ── Veritabanı kimlikleri ↔ uygulama: ben her yerde 'me' ──────────────────

  const toApp = (id: string) => (id === myId ? 'me' : id);
  const toDb = (id: string) => (id === 'me' ? myId : id);
  const toUser = (p: ProfileRow): User => ({
    id: toApp(p.id),
    username: p.username,
    displayName: p.display_name,
    bio: p.bio ?? '',
    interests: p.interests ?? [],
    avatarColor: colorFor(p.id),
    avatarUri: profilePhotoUrl(p.avatar_path),
    coverUri: profilePhotoUrl(p.cover_path),
    isPrivate: p.is_private,
    presence: PRESENCE_TO_APP[p.presence_visibility],
    counts: { followers: p.follower_count, following: p.following_count, nights: p.night_count },
  });
  // Engellediğim kişinin profili kapalı: yalnızca adı ve fotoğrafı bilinir (Engellenenler listesi).
  const toBlockedUser = (b: BlockedRow): User => ({
    ...unknownUser(b.id),
    username: b.username,
    displayName: b.display_name,
    avatarColor: colorFor(b.id),
    avatarUri: profilePhotoUrl(b.avatar_path),
  });

  const tonight = tonightKey();
  const me: User = world?.me ? toUser(world.me) : unknownUser('me');
  const others = (world?.profiles ?? []).filter((p) => p.id !== myId).map(toUser);
  const everyone = [me, ...others];
  const blockedUsers = (world?.blocks ?? []).map(toBlockedUser);
  const userById = (id: string): User =>
    id === 'me' ? me : (others.find((u) => u.id === id) ?? blockedUsers.find((u) => u.id === id) ?? unknownUser(id));

  const venues: Venue[] = (world?.venues ?? []).map((v) => ({
    id: v.id,
    name: v.name,
    category: v.category,
    area: v.area,
    city: v.city,
    event: v.event ?? undefined,
    latitude: v.lat,
    longitude: v.lng,
    radiusM: v.radius_m,
    coverUri: v.cover_url ?? '',
    here: v.here_count,
    distanceM: coords ? metresBetween(coords, { latitude: v.lat, longitude: v.lng }) : Number.POSITIVE_INFINITY,
    nightPhotos: [],
  }));
  const venueById = (id: string) => venues.find((v) => v.id === id);
  // Bulunduğun şehirdekiler (30 km): "Şu an canlı", "Bu gece", grup sohbetleri. Arama ve harita bütün şehirleri gösterir.
  // Konum yoksa (izin verilmedi ya da henüz gelmedi) beta şehri İstanbul; Londra'nın, New York'un etkinlikleri karışmasın.
  const LOCAL_RADIUS_M = 30_000;
  const localVenues = coords ? venues.filter((v) => v.distanceM <= LOCAL_RADIUS_M) : venues.filter((v) => v.city === 'istanbul');

  const openedHistories = Object.values(histories);
  const postRows = uniqueById([...(world?.posts ?? []), ...openedHistories.flatMap((h) => h.posts)]).sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
  const photoUrls: Record<string, string> = Object.assign({}, ...openedHistories.map((h) => h.photoUrls), world?.photoUrls);
  const posts: Post[] = postRows.map((p) => ({
    id: p.id,
    userId: toApp(p.user_id),
    venueId: p.venue_id,
    text: p.caption || undefined,
    imageUri: /^https?:\/\//.test(p.photo_path) ? p.photo_path : (photoUrls[p.photo_path] ?? ''),
    createdAt: Date.parse(p.created_at),
    // Kartta "beğeni + benim beğenim" gösterilir: sayıdan benimki çıkarılır.
    likes: p.like_count - (p.liked_by_me ? 1 : 0),
    tagged: p.post_tags.length ? p.post_tags.map((t) => toApp(t.user_id)) : undefined,
  }));
  const liked = new Set(postRows.filter((p) => p.liked_by_me).map((p) => p.id));

  // Takipler: benimkiler canlı, diğerleri görebildiğim kadarıyla (veritabanı süzer).
  const allFollows = world?.follows ?? [];
  const following = new Set(allFollows.filter((f) => f.follower_id === myId && f.status === 'accepted').map((f) => toApp(f.followee_id)));
  const followRequests = new Set(allFollows.filter((f) => f.follower_id === myId && f.status === 'pending').map((f) => toApp(f.followee_id)));
  const followEdges = new Set(allFollows.filter((f) => f.status === 'accepted').map((f) => `${toApp(f.follower_id)}>${toApp(f.followee_id)}`));
  const follows = (a: string, b: string) => followEdges.has(`${a}>${b}`);
  const followsMe = (userId: string) => follows(userId, 'me');
  const isMutual = (userId: string) => following.has(userId) && followsMe(userId);
  const blocked = blockedUsers.map((u) => u.id);
  /** Gizli hesabıma gelen, cevap bekleyen takip istekleri. */
  const incomingFollows = allFollows
    .filter((f) => f.followee_id === myId && f.status === 'pending')
    .map((f) => userById(f.follower_id))
    .filter((u, i, all) => !blocked.includes(u.id) && all.findIndex((x) => x.id === u.id) === i);
  // Takip listelerinde engellediklerim görünmez.
  const followersOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(u.id, userId));
  const followingOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(userId, u.id));

  // Yer bildirimleri: benim bu gecekilerim (etkin olan ve ayrıldıklarım) ve görebildiğim kadarıyla diğerleri.
  const checkIns = uniqueById([...(world?.checkIns ?? []), ...openedHistories.flatMap((h) => h.checkIns)]);
  const myTonight = checkIns.filter((c) => c.user_id === myId && c.cycle_date === tonight).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const active = myTonight.find((c) => !c.left_at);
  const checkIn: CheckIn | null = active
    ? { venueId: active.venue_id, at: Date.parse(active.created_at), stillHereAt: active.still_here_at ? Date.parse(active.still_here_at) : undefined }
    : null;
  // Bu gece yer bildirdiğin mekânlar: ayrıldıklarının sohbeti 04:00'e kadar okunur, yazılamaz.
  const visited = [...new Set(myTonight.map((c) => c.venue_id))];
  const liveVenueOf = new Map(checkIns.filter((c) => c.user_id !== myId && isLive(c, tonight)).map((c) => [toApp(c.user_id), c.venue_id]));

  /**
   * Profilini, paylaşımlarını ve geçmiş gecelerini görebilir miyim: açık hesap herkese, gizli hesap
   * yalnızca onaylı takipçilere.
   */
  const canSeeProfile = (userId: string) =>
    userId === 'me' || (!blocked.includes(userId) && (!userById(userId).isPrivate || following.has(userId)));

  /**
   * Bu geceki konumunu görebilir miyim: kişinin "Şu an burada kimler görsün" ayarı. Burada listesi,
   * profildeki halka ve takvimdeki bu gece buna uyar.
   */
  const canSeePresence = (userId: string) => {
    if (userId === 'me') return true;
    if (blocked.includes(userId)) return false;
    const presence = userById(userId).presence ?? 'karsilikli';
    return presence === 'herkes' || (presence === 'karsilikli' && isMutual(userId));
  };

  /** Kişinin bütün geceleri: yer bildirimleri (görebildiklerim) ve paylaşımları. */
  const allNightsOf = (userId: string) => {
    const today = dayNumber(tonight);
    const history = checkIns
      .filter((c) => c.user_id === toDb(userId))
      .map((c) => ({ daysAgo: today - dayNumber(c.cycle_date), venueId: c.venue_id }));
    return collectNights({ history, posts: posts.filter((p) => p.userId === userId) });
  };

  /** Görebildiğim geceleri (profil takvimi): bu gece "şu an burada" ayarına, geçmiş geceler hesabın gizliliğine uyar. */
  const nightsOf = (userId: string) => {
    if (!canSeeProfile(userId)) return [];
    const nights = allNightsOf(userId);
    return canSeePresence(userId) ? nights : nights.filter((n) => n.key !== tonight);
  };

  /** Profildeki fuşya halka: bu gece bir mekânda ve konumunu görebiliyorum (hesabın gizliliğinden bağımsız). */
  const isOutTonight = (userId: string) => canSeePresence(userId) && allNightsOf(userId)[0]?.key === tonight;

  /** Paylaşımı görebilir miyim: hesabın gizliliği; paylaşım başına kitle yok. */
  const canSee = (post: Post) => canSeeProfile(post.userId);

  /**
   * Paylaşımda görebildiğim "Kimlerle?" etiketleri: engellediklerim görünmez; bu geceki paylaşımda etiket o kişinin
   * de bu gece orada olduğunu söyler, o yüzden onun "Şu an burada kimler görsün" ayarına uyar.
   */
  const visibleTags = (post: Post) => {
    const isTonight = nightKeyOf(post.createdAt) === tonight;
    return (post.tagged ?? []).filter((id) => (isTonight ? canSeePresence(id) : !blocked.includes(id)));
  };

  /** Kişinin etiketlendiği (görebildiğim) paylaşımlar; yeniden eskiye. */
  const taggedPostsOf = (userId: string) =>
    posts.filter((p) => canSee(p) && visibleTags(p).includes(userId)).sort((a, b) => b.createdAt - a.createdAt);

  /** Kişinin To-HERE listesi (gitmek istediği mekânlar). */
  const savedOf = (userId: string) => (world?.saved ?? []).filter((s) => s.user_id === toDb(userId)).map((s) => s.venue_id);

  /** Kişinin bu gece şu an bulunduğu mekân (yer bildirimi; görebildiğim kadarıyla). */
  const tonightVenueOf = (userId: string) => (userId === 'me' ? checkIn?.venueId : liveVenueOf.get(userId));

  /** Bu gece bu mekânda görebildiğim kişiler (ayarı izin vermeyen yalnızca sayıya dahil); takip ettiklerin önde. */
  const peopleAt = (venueId: string): User[] =>
    others
      .filter((u) => liveVenueOf.get(u.id) === venueId && canSeePresence(u.id))
      .sort((a, b) => Number(following.has(b.id)) - Number(following.has(a.id)));

  /** "Kimlerle?": bu gece aynı mekânda olan, karşılıklı takipleştiğin kişiler. */
  const taggableAt = (venueId: string) => peopleAt(venueId).filter((u) => isMutual(u.id));

  /**
   * Yer bildirimi yalnızca mekânın yakınında (30 m, açık alanlarda 100 m; 09.11.2026) ve telefonun gerçek
   * konumuyla yapılabilir; mekân sohbetine de yalnızca yer bildirerek girilir.
   */
  const canCheckIn = (venueId: string) => {
    const venue = venueById(venueId);
    return Boolean(venue && coords && venue.distanceM <= (venue.radiusM ?? 30));
  };

  // ── Sohbetler: mekân sohbeti 'c-<mekân>', birebir 'c-<kişi>' ──────────────

  const dbConversations = world?.conversations ?? [];
  const appConversationId = (c: (typeof dbConversations)[number]) =>
    c.kind === 'venue' ? `c-${c.venue_id}` : `c-${toApp(c.requester_id === myId ? c.recipient_id! : c.requester_id!)}`;
  const toConversation = (c: (typeof dbConversations)[number]): Conversation => {
    if (c.kind === 'venue') return { id: appConversationId(c), kind: 'venue', venueId: c.venue_id! };
    const mine = c.requester_id === myId;
    const other = toApp(mine ? c.recipient_id! : c.requester_id!);
    return { id: appConversationId(c), kind: 'direct', userId: other, status: c.accepted_at ? 'inbox' : mine ? 'sent' : 'request' };
  };
  // Mesajlar listesinde mekân sohbetlerinden yalnızca bu gece yer bildirdiklerin; diğerleri "Grup sohbetleri"nde.
  const conversations: Conversation[] = dbConversations
    .filter((c) => c.kind === 'direct' || visited.includes(c.venue_id!))
    .map(toConversation);
  const dbConversationOf = (appId: string) => dbConversations.find((c) => appConversationId(c) === appId);

  const plansById = new Map((world?.plans ?? []).map((p) => [p.id, p]));
  const participants = world?.participants ?? [];
  const joinedPlanIds = new Set(participants.filter((p) => p.user_id === myId).map((p) => p.plan_id));
  const messages: Message[] = (world?.messages ?? []).flatMap((m) => {
    const conversation = dbConversations.find((c) => c.id === m.conversation_id);
    if (!conversation) return [];
    const row = m.plan_id ? plansById.get(m.plan_id) : undefined;
    const joined = row ? joinedPlanIds.has(row.id) : false;
    const plan: Plan | undefined = row && {
      emoji: row.emoji,
      title: row.title,
      time: clockTime(new Date(row.starts_at)),
      place: row.place,
      going: participants.filter((p) => p.plan_id === row.id).length - (joined ? 1 : 0),
    };
    return [{ id: m.id, conversationId: appConversationId(conversation), senderId: toApp(m.sender_id), text: m.body, plan, createdAt: Date.parse(m.created_at) }];
  });
  const joinedPlans = new Set((world?.messages ?? []).filter((m) => m.plan_id && joinedPlanIds.has(m.plan_id)).map((m) => m.id));

  /** Sohbet ekranı: veritabanında olmasa da mekân sohbeti ve henüz yazılmamış birebir sohbet açılabilir. */
  const conversationById = (id: string): Conversation | undefined => {
    const existing = dbConversationOf(id);
    if (existing) return toConversation(existing);
    const target = id.slice(2);
    if (venueById(target)) return { id, kind: 'venue', venueId: target };
    if (others.some((u) => u.id === target)) return { id, kind: 'direct', userId: target, status: isMutual(target) ? 'inbox' : 'sent' };
    return undefined;
  };

  /** Son mesaj karşı taraftansa ve sohbet açılmadıysa okunmamış sayılır. */
  const isUnread = (conversationId: string) => {
    const last = messages.filter((m) => m.conversationId === conversationId).at(-1);
    return Boolean(last && last.senderId !== 'me' && !readConversations.has(`${conversationId}:${last.id}`));
  };

  const markRead = (conversationId: string) => {
    const last = messages.filter((m) => m.conversationId === conversationId).at(-1);
    if (!last) return;
    const key = `${conversationId}:${last.id}`;
    setReadConversations((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  };

  // ── Yazma işleri ───────────────────────────────────────────────────────────

  const setTrial = (patch: Partial<Trial>) => {
    const next = { ...trial, ...patch };
    setTrialState(next);
    AsyncStorage.setItem(TRIAL_KEY, JSON.stringify(next)).catch(() => {});
  };

  /** Ayarlar › Dil. Yardımcılar (zaman, mesafe, tarih) yeni dili yeniden çizimden önce görsün diye önce o. */
  const setLanguage = (language: LanguageSetting) => {
    setLang(resolveLang(language));
    setPrefs((s) => ({ ...s, language }));
    AsyncStorage.setItem(LANGUAGE_KEY, language).catch(() => {});
  };

  /**
   * Giriş (hoş geldin sayfası): her telefon kendi hesabıyla, şifresiz (09.11.2026). Hesap açılınca profil sayfası
   * (ad ve kullanıcı adı) gelir; ileride Apple girişi bu hesaba bağlanır.
   */
  const signIn = async (): Promise<boolean> => {
    // Telefonda bir oturum varsa (ör. açılışta bağlantı yoktu) o hesapla devam: yenisi eskisinin yerine geçer, eskiye dönülemez.
    const { data: saved, error: failed } = await supabase.auth.getSession();
    if (saved.session) {
      setSession(saved.session);
      return true;
    }
    if (failed && isAuthRetryableFetchError(failed)) {
      setLoadFailed(true);
      return false;
    }
    const { error } = await supabase.auth.signInAnonymously();
    if (error) {
      Alert.alert(strings().errors.title, strings().errors.signIn);
      return false;
    }
    return true;
  };

  /** İlk profil: ad ve kullanıcı adı. Açılınca sahte kişilerle takipleşmiş başlarsın (deneme dünyası). */
  const createProfile = (displayName: string, username: string) =>
    write(() => check(supabase.from('profiles').insert({ id: myId, username, display_name: displayName }).select(PROFILE_COLUMNS)));

  /** Ayarlar › Çıkış yap: hoş geldin sayfasına dönülür. Bu (şifresiz) hesaba bu telefondan yeniden girilemez. */
  const signOut = () => {
    cancelStillHere().catch(() => {});
    setMuted([]);
    supabase.auth.signOut().catch(() => {});
  };

  const setAppearance = (mode: AppearanceMode) => {
    applyAppearance(mode);
    setPrefs((s) => ({ ...s, appearance: mode }));
    AsyncStorage.setItem(APPEARANCE_KEY, mode).catch(() => {});
  };

  /** Profili düzenle › Kaydet. Yeni seçilen fotoğraflar depoya yüklenir. */
  const updateMe = (changes: ProfileEdit) =>
    write(async () => {
      const photoPath = async (uri: string | undefined, current: string | undefined, name: string) => {
        if (!uri) return null;
        if (uri === current) return world?.me?.[name === 'avatar' ? 'avatar_path' : 'cover_path'] ?? null;
        return uploadPhoto('profiles', myId, uri, name);
      };
      const [avatar, cover] = await Promise.all([
        photoPath(changes.avatarUri, me.avatarUri, 'avatar'),
        photoPath(changes.coverUri, me.coverUri, 'cover'),
      ]);
      await check(
        supabase
          .from('profiles')
          .update({ display_name: changes.displayName, username: changes.username, bio: changes.bio, interests: changes.interests, avatar_path: avatar, cover_path: cover })
          .eq('id', myId),
      );
    });

  /** Kullanıcı adı başkasında var mı (görebildiğim hesaplar; gerisini kaydederken veritabanı söyler). */
  const usernameTaken = (username: string) => others.some((u) => u.username.toLowerCase() === username.toLowerCase());

  const toggleSaved = (venueId: string) =>
    once(`save:${venueId}`, () =>
      savedOf('me').includes(venueId)
        ? check(supabase.from('saved_venues').delete().eq('user_id', myId).eq('venue_id', venueId))
        : insertOnce(supabase.from('saved_venues').insert({ user_id: myId, venue_id: venueId })),
    );

  /** Plan kartında "Ben de varım". */
  const togglePlan = (messageId: string) => {
    const planId = world?.messages.find((m) => m.id === messageId)?.plan_id;
    if (!planId) return;
    once(`plan:${planId}`, () =>
      joinedPlanIds.has(planId)
        ? check(supabase.from('plan_participants').delete().eq('plan_id', planId).eq('user_id', myId))
        : insertOnce(supabase.from('plan_participants').insert({ plan_id: planId })),
    );
  };

  // Beğeni hemen görünür; veritabanı sonra.
  const toggleLike = (postId: string) => {
    const key = `like:${postId}`;
    if (busy.current.has(key)) return;
    busy.current.add(key);
    const wasLiked = liked.has(postId);
    const set = (on: boolean) =>
      patchPosts((all) => all.map((p) => (p.id === postId && p.liked_by_me !== on ? { ...p, liked_by_me: on, like_count: p.like_count + (on ? 1 : -1) } : p)));
    set(!wasLiked);
    const work = wasLiked
      ? check(supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', myId))
      : insertOnce(supabase.from('post_likes').insert({ post_id: postId }));
    work
      .catch((error) => {
        set(wasLiked);
        showError(error);
      })
      .finally(() => busy.current.delete(key));
  };

  // Engellediğin kişi takip edilemez (veritabanında follows_insert). Gizli hesaba takip isteği gider.
  const toggleFollow = (userId: string) => {
    if (blocked.includes(userId)) return;
    once(`follow:${userId}`, () =>
      following.has(userId) || followRequests.has(userId)
        ? check(supabase.from('follows').delete().eq('follower_id', myId).eq('followee_id', toDb(userId)))
        : insertOnce(supabase.from('follows').insert({ follower_id: myId, followee_id: toDb(userId) })),
    );
  };
  const toggleFollowRequest = toggleFollow;

  /** Gizli hesabıma gelen takip isteği: kabul edilince takipçim olur; silinince karşı taraf bunu öğrenmez. */
  const answerFollow = (userId: string, accept: boolean) => {
    const mine = accept ? supabase.from('follows').update({ status: 'accepted' }) : supabase.from('follows').delete();
    once(`answer:${userId}`, () => check(mine.eq('follower_id', userId).eq('followee_id', myId).eq('status', 'pending')));
  };

  /** Yer bildirir: telefonun konumuyla, aynı anda tek mekân. Fotoğraf çektiysen paylaşım da olur. */
  const doCheckIn = async ({ venueId, text, imageUri, tagged }: CheckInInput): Promise<string | null> => {
    const venue = venueById(venueId);
    if (!venue) return null;
    const here = await currentPosition();
    if (!here) {
      Alert.alert(strings().errors.title, strings().errors.noLocation);
      return null;
    }
    let row: CheckInRow;
    try {
      row = (await check(supabase.rpc('check_in', { p_venue_id: venueId, p_lat: here.latitude, p_lng: here.longitude }))) as CheckInRow;
    } catch (error) {
      showError(error);
      return null;
    }
    // Buradan sonrası ne olursa olsun yer bildirimi yapıldı. 3 saat sonra bir kez "Hâlâ orada mısın?" (yerel bildirim);
    // önceki mekânın sorusunun yerini alır.
    scheduleStillHere(venue).catch(() => {});
    if (imageUri) await sharePhoto(row.id, imageUri, text, tagged);
    await reload();
    return `c-${venueId}`;
  };

  /** Yer bildiriminin fotoğrafını paylaşır; bağlantı koparsa yeniden denemek ister misin diye sorar. */
  const sharePhoto = async (checkInId: string, imageUri: string, text: string, tagged: string[]) => {
    for (;;) {
      try {
        const path = await uploadPhoto('posts', myId, imageUri, 'gece');
        const post = (await check(
          supabase.from('posts').insert({ check_in_id: checkInId, photo_path: path, caption: text.trim() }).select('id').single(),
        )) as { id: string };
        // Etiketlenen o arada ayrılmış olabilir: paylaşım etiketsiz kalır, fotoğraf yeniden yüklenmez.
        if (tagged.length)
          await check(supabase.from('post_tags').insert(tagged.map((user) => ({ post_id: post.id, user_id: toDb(user) })))).catch(showError);
        return;
      } catch {
        if (!(await askRetryPhoto())) return;
      }
    }
  };

  /** "Ayrıldım": artık hiçbir mekânda değilsin; sohbeti 04:00'e kadar okursun, yazamazsın. */
  const leaveVenue = () => {
    cancelStillHere().catch(() => {});
    write(() => check(supabase.rpc('leave_venue')));
  };

  /** "Evet, buradayım": canlı sayıda kalırsın. */
  const stillHere = () => {
    write(() => check(supabase.rpc('still_here')));
  };

  /** Kişi kendi paylaşımını ••• menüsünden siler. */
  const deletePost = async (postId: string) => {
    if (await write(() => check(supabase.from('posts').delete().eq('id', postId)))) patchPosts((all) => all.filter((p) => p.id !== postId));
  };

  /** Etiketlenen kişi etiketi kaldırabilir. */
  const removeMyTag = async (postId: string) => {
    if (await write(() => check(supabase.from('post_tags').delete().eq('post_id', postId).eq('user_id', myId))))
      patchPosts((all) => all.map((p) => (p.id === postId ? { ...p, post_tags: p.post_tags.filter((x) => x.user_id !== myId) } : p)));
  };

  /**
   * Mesaj ya da plan gönderir. Mekân sohbetine yalnızca o mekânda etkin yer bildirimi olan yazabilir (veritabanı
   * denetler). Henüz açılmamış birebir sohbette ilk mesaj sohbeti açar (karşılıklı değilse istek olarak gider).
   * Gidip gitmediğini söyler: gitmediyse yazı kutuda kalır.
   */
  const sendMessage = async (conversationId: string, text: string, plan?: Plan): Promise<boolean> => {
    const conversation = conversationById(conversationId);
    if (!conversation) return false;
    const existing = dbConversationOf(conversationId);
    return write(async () => {
      if (conversation.kind === 'direct' && !existing) {
        await check(supabase.rpc('start_direct', { p_recipient_id: toDb(conversation.userId), p_body: text }));
      } else if (!existing) {
        throw new Error('no_conversation');
      } else if (plan) {
        await check(
          supabase
            .from('plans')
            .insert({ conversation_id: existing.id, emoji: plan.emoji, title: plan.title, place: plan.place, starts_at: planStartsAt(plan.time, tonight) }),
        );
      } else {
        await check(supabase.from('messages').insert({ conversation_id: existing.id, body: text }));
      }
    });
  };

  /** Engelle: takip iki yönde biter; birbirinizin profilini, paylaşımlarını ve mesajlarını görmezsiniz. */
  const block = (userId: string) => {
    write(() => insertOnce(supabase.from('blocks').insert({ blocker_id: myId, blocked_id: toDb(userId) })));
  };

  const unblock = (userId: string) => {
    write(() => check(supabase.from('blocks').delete().eq('blocker_id', myId).eq('blocked_id', toDb(userId))));
  };

  /** Sessize al: paylaşımları akışta görünmez; haberi olmaz (telefonda kalır). */
  const toggleMute = (userId: string) => setMuted((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [userId, ...prev]));

  /** Ekibe bildirim (bildirilen kişi bunu öğrenmez); kanıtı veritabanı bildirim anında saklar. */
  const submitReport = (target: ReportTarget, reason: ReportReason, note: string) =>
    write(() =>
      check(
        supabase
          .from('reports')
          .insert(
            target.kind === 'other'
              ? { target_kind: 'other', reason, note: note.trim() }
              : { target_kind: target.kind, target_id: toDb(target.id), reason, note: note.trim() },
          ),
      ),
    );

  /** Birebir sohbet aç: ilk mesaj yazılınca veritabanında açılır (karşılıklı takipte gelen kutusu, değilse istek). */
  const openDirect = (userId: string) => `c-${userId}`;

  const acceptRequest = (conversationId: string) => {
    const existing = dbConversationOf(conversationId);
    if (existing) write(() => check(supabase.rpc('accept_request', { p_conversation_id: existing.id })));
  };

  const declineRequest = (conversationId: string) => {
    const existing = dbConversationOf(conversationId);
    if (existing) write(() => check(supabase.rpc('decline_request', { p_conversation_id: existing.id })));
  };

  /** Gizli hesap ve "Şu an burada kimler görsün" veritabanında; görünüm ve dil telefonda. */
  const updateSettings = async (patch: Partial<Pick<Settings, 'privateAccount' | 'presenceVisibility'>>) => {
    const before = world?.me;
    const changes: Partial<Pick<ProfileRow, 'is_private' | 'presence_visibility'>> = {};
    if (patch.privateAccount !== undefined) changes.is_private = patch.privateAccount;
    if (patch.presenceVisibility !== undefined) changes.presence_visibility = PRESENCE_TO_DB[patch.presenceVisibility];
    if (!before || !Object.keys(changes).length) return;
    // Anahtar hemen döner; kaydedilemezse eski hâline gelir.
    const show = (row: ProfileRow) => setWorld((w) => w && { ...w, me: row, profiles: w.profiles.map((p) => (p.id === row.id ? row : p)) });
    show({ ...before, ...changes });
    if (!(await write(() => check(supabase.from('profiles').update(changes).eq('id', myId))))) show(before);
  };

  return {
    me,
    updateMe,
    usernameTaken,
    users: others,
    venues,
    localVenues,
    posts,
    liked,
    following,
    conversations,
    messages,
    checkIn,
    visited,
    joinedPlans,
    settings,
    // Görünüm tercihleri okundu ve oturum (varsa verisiyle) hazır ya da bağlanılamadı: açılış ekranı kalkabilir.
    appearanceLoaded: prefsLoaded && (started || loadFailed),
    // Kayıtlı oturum var (ya da olabilir) ama veri yok: hoş geldin yerine "bağlanılamadı" sayfası.
    offline: loadFailed && !world && !signedOut,
    retry,
    trial,
    setTrial,
    userById,
    venueById,
    followsMe,
    follows,
    followersOf,
    followingOf,
    nightsOf,
    isOutTonight,
    canSeeProfile,
    canSeePresence,
    canSee,
    visibleTags,
    taggedPostsOf,
    savedOf,
    toggleSaved,
    isMutual,
    isUnread,
    markRead,
    tonightVenueOf,
    peopleAt,
    taggableAt,
    togglePlan,
    toggleLike,
    toggleFollow,
    followRequests,
    toggleFollowRequest,
    incomingFollows,
    answerFollow,
    loadHistory,
    blocked,
    blockedUsers,
    muted,
    block,
    unblock,
    toggleMute,
    submitReport,
    canCheckIn,
    // Telefonun konumu (izin yoksa null).
    location: coords,
    locationDenied,
    doCheckIn,
    leaveVenue,
    stillHere,
    deletePost,
    removeMyTag,
    sendMessage,
    conversationById,
    openDirect,
    acceptRequest,
    declineRequest,
    updateSettings,
    setAppearance,
    lang,
    setLanguage,
    signedIn,
    // Hesap açıldı ama profil (ad, kullanıcı adı) henüz yok.
    needsProfile: Boolean(session && world && !world.me),
    signIn,
    createProfile,
    signOut,
    refresh: reload,
  };
}

type AppState = ReturnType<typeof useAppState>;

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const state = useAppState();
  return <AppContext value={state}>{children}</AppContext>;
}

export function useApp(): AppState {
  const ctx = use(AppContext);
  if (!ctx) throw new Error('useApp, AppProvider içinde kullanılmalı');
  return ctx;
}

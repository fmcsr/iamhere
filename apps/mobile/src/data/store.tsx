import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { Alert, Appearance } from 'react-native';

import type { BackdropVariant } from '@/constants/theme';

import type { Conversation, Message, Plan, Post, PresenceVisibility, User, Venue } from './mock';
import { check, loadWorld, PROFILE_COLUMNS, uploadPhoto, type CheckInRow, type ProfileRow, type World } from './db';
import { resolveLang, setLang, strings, type Lang, type LanguageSetting } from '@/i18n';
import { metresBetween, useDeviceLocation } from '@/lib/location';
import { clockTime, nextReset } from '@/lib/night';
import { collectNights, dayNumber, nightKeyOf, tonightKey } from '@/lib/nights';
import { cancelStillHere, scheduleStillHere } from '@/lib/still-here';
import { profilePhotoUrl, supabase } from '@/lib/supabase';

export type { PresenceVisibility };

/** Görünüm: sistemi izle ya da her zaman açık / koyu. Cihazda saklanır. */
export type AppearanceMode = 'system' | 'light' | 'dark';

const APPEARANCE_KEY = 'here.appearance';

/** Ayarlar › Görünüm alanının üç tasarım seçeneği (T-19). */
export type AppearanceUI = 'onizleme' | 'ios' | 'menu';

/** Tasarım denemesi (prototip): kurucuyla karşılaştırıp karar vermek için; cihazda saklanır. */
export type Trial = { backdrop: BackdropVariant; appearanceUI: AppearanceUI };

const TRIAL_KEY = 'here.trial';
/** Uygulamanın dili (T-29); cihazda saklanır. */
const LANGUAGE_KEY = 'here.language';
const LANGUAGES: LanguageSetting[] = ['system', 'tr', 'en'];
type ProfileEdit = Pick<User, 'displayName' | 'username' | 'bio' | 'interests' | 'avatarUri' | 'coverUri'>;
const BACKDROPS: BackdropVariant[] = ['ust', 'kose', 'genis'];
const APPEARANCE_UIS: AppearanceUI[] = ['onizleme', 'ios', 'menu'];

type Settings = {
  privateAccount: boolean;
  presenceVisibility: PresenceVisibility;
  appearance: AppearanceMode;
  /** Ayarlar › Dil: Sistem / Türkçe / English (T-29). */
  language: LanguageSetting;
};

/** Seçimi tüm yerel arayüze uygular (sekme çubuğu, cam, haritalar, SwiftUI dahil). */
function applyAppearance(mode: AppearanceMode) {
  Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode);
}

/** `stillHereAt`: "Hâlâ orada mısın?" sorusuna "Evet, buradayım" (K-06). */
type CheckIn = { venueId: string; at: number; stillHereAt?: number };

/** Yer bildirimi; fotoğraf çektiysen paylaşım da olur: altına yazı ve "Kimlerle?" etiketi (S3). */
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

/** Canlı sayıdaki gibi (K-06): son 3 saatte gelen ya da "Hâlâ buradayım" diyen, ayrılmamış. */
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
  if (message.includes('profiles_username_key') || message.includes('duplicate key')) return t.usernameTaken;
  return t.generic;
}

function showError(error: unknown) {
  Alert.alert(strings().errors.title, explain(error));
}

/** Henüz yüklenmemiş ya da görünmeyen bir kişi (ör. seni engelleyen). */
const unknownUser = (id: string): User => ({ id, username: 'hesap', displayName: '—', bio: '', interests: [], avatarColor: '#868E96' });

function useAppState() {
  const [settings, setSettings] = useState<Settings>({
    privateAccount: false,
    presenceVisibility: 'karsilikli',
    appearance: 'system',
    language: 'system',
  });
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [trial, setTrialState] = useState<Trial>({ backdrop: 'ust', appearanceUI: 'onizleme' });
  // Oturum ve veritabanından okunan her şey.
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [world, setWorld] = useState<World | null>(null);
  // Telefonda kalanlar: okunan sohbetler ve sessize alınanlar (paylaşımları akışta görünmez).
  const [readConversations, setReadConversations] = useState<Set<string>>(() => new Set());
  const [muted, setMuted] = useState<string[]>([]);

  const myId = session?.user.id ?? '';
  const signedIn = Boolean(session && world?.me);
  const { coords } = useDeviceLocation(signedIn);

  const lang: Lang = resolveLang(settings.language);

  // Kayıtlı görünüm tercihini, tasarım denemesini ve dili açılışta uygula.
  useEffect(() => {
    Promise.all([AsyncStorage.getItem(APPEARANCE_KEY), AsyncStorage.getItem(TRIAL_KEY), AsyncStorage.getItem(LANGUAGE_KEY)])
      .then(([value, saved, language]) => {
        if (LANGUAGES.includes(language as LanguageSetting)) {
          const setting = language as LanguageSetting;
          setLang(resolveLang(setting));
          setSettings((s) => ({ ...s, language: setting }));
        }
        if (value === 'light' || value === 'dark' || value === 'system') {
          applyAppearance(value);
          setSettings((s) => ({ ...s, appearance: value }));
        }
        const parsed = saved ? (JSON.parse(saved) as Partial<Trial>) : {};
        setTrialState((t) => ({
          backdrop: BACKDROPS.includes(parsed.backdrop as BackdropVariant) ? (parsed.backdrop as BackdropVariant) : t.backdrop,
          appearanceUI: APPEARANCE_UIS.includes(parsed.appearanceUI as AppearanceUI) ? (parsed.appearanceUI as AppearanceUI) : t.appearanceUI,
        }));
      })
      .catch(() => {})
      .finally(() => setPrefsLoaded(true));
  }, []);

  // Oturum telefonda saklanır; açılışta geri gelir, çıkışta kapanır.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setAuthReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (!next) {
        setWorld(null);
        setAuthReady(true);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  /** Her şeyi veritabanından yeniden okur. */
  const reload = async () => {
    if (!myId) return;
    try {
      const next = await loadWorld(myId);
      setWorld(next);
      if (next.me) {
        setSettings((s) => ({ ...s, privateAccount: next.me!.is_private, presenceVisibility: PRESENCE_TO_APP[next.me!.presence_visibility] }));
      }
    } catch {
      // Bağlantı yoksa eldeki veriyle devam; bir sonraki yenilemede yine denenir.
    }
    setAuthReady(true);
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
      await reload();
      return false;
    }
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
  });

  const tonight = tonightKey();
  const me: User = world?.me ? toUser(world.me) : unknownUser('me');
  const others = (world?.profiles ?? []).filter((p) => p.id !== myId).map(toUser);
  const everyone = [me, ...others];
  const userById = (id: string): User => (id === 'me' ? me : (others.find((u) => u.id === id) ?? unknownUser(id)));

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

  const posts: Post[] = (world?.posts ?? []).map((p) => ({
    id: p.id,
    userId: toApp(p.user_id),
    venueId: p.venue_id,
    text: p.caption || undefined,
    imageUri: /^https?:\/\//.test(p.photo_path) ? p.photo_path : (world?.photoUrls[p.photo_path] ?? ''),
    createdAt: Date.parse(p.created_at),
    // Kartta "beğeni + benim beğenim" gösterilir: sayıdan benimki çıkarılır.
    likes: p.like_count - (p.liked_by_me ? 1 : 0),
    tagged: p.post_tags.length ? p.post_tags.map((t) => toApp(t.user_id)) : undefined,
  }));
  const liked = new Set((world?.posts ?? []).filter((p) => p.liked_by_me).map((p) => p.id));

  // Takipler: benimkiler canlı, diğerleri görebildiğim kadarıyla (veritabanı süzer).
  const allFollows = world?.follows ?? [];
  const following = new Set(allFollows.filter((f) => f.follower_id === myId && f.status === 'accepted').map((f) => toApp(f.followee_id)));
  const followRequests = new Set(allFollows.filter((f) => f.follower_id === myId && f.status === 'pending').map((f) => toApp(f.followee_id)));
  const followEdges = new Set(allFollows.filter((f) => f.status === 'accepted').map((f) => `${toApp(f.follower_id)}>${toApp(f.followee_id)}`));
  const follows = (a: string, b: string) => followEdges.has(`${a}>${b}`);
  const followsMe = (userId: string) => follows(userId, 'me');
  const isMutual = (userId: string) => following.has(userId) && followsMe(userId);
  const blocked = (world?.blocks ?? []).map(toApp);
  // Takip listelerinde engellediklerim görünmez.
  const followersOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(u.id, userId));
  const followingOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(userId, u.id));

  // Yer bildirimleri: benim bu gecekilerim (etkin olan ve ayrıldıklarım) ve görebildiğim kadarıyla diğerleri.
  const checkIns = world?.checkIns ?? [];
  const myTonight = checkIns.filter((c) => c.user_id === myId && c.cycle_date === tonight).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const active = myTonight.find((c) => !c.left_at);
  const checkIn: CheckIn | null = active
    ? { venueId: active.venue_id, at: Date.parse(active.created_at), stillHereAt: active.still_here_at ? Date.parse(active.still_here_at) : undefined }
    : null;
  // Bu gece yer bildirdiğin mekânlar: ayrıldıklarının sohbeti 04:00'e kadar okunur, yazılamaz (K-06).
  const visited = [...new Set(myTonight.map((c) => c.venue_id))];
  const liveVenueOf = new Map(checkIns.filter((c) => c.user_id !== myId && isLive(c, tonight)).map((c) => [toApp(c.user_id), c.venue_id]));

  /**
   * Profilini, paylaşımlarını ve geçmiş gecelerini görebilir miyim (S2, S4): açık hesap herkese, gizli hesap
   * yalnızca onaylı takipçilere.
   */
  const canSeeProfile = (userId: string) =>
    userId === 'me' || (!blocked.includes(userId) && (!userById(userId).isPrivate || following.has(userId)));

  /**
   * Bu geceki konumunu görebilir miyim (S4): kişinin "Şu an burada kimler görsün" ayarı. Burada listesi,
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

  /** Görebildiğim geceleri (profil takvimi): bu gece "şu an burada" ayarına, geçmiş geceler hesabın gizliliğine uyar (S4). */
  const nightsOf = (userId: string) => {
    if (!canSeeProfile(userId)) return [];
    const nights = allNightsOf(userId);
    return canSeePresence(userId) ? nights : nights.filter((n) => n.key !== tonight);
  };

  /** Profildeki fuşya halka: bu gece bir mekânda ve konumunu görebiliyorum (S4; hesabın gizliliğinden bağımsız). */
  const isOutTonight = (userId: string) => canSeePresence(userId) && allNightsOf(userId)[0]?.key === tonight;

  /** Profildeki "anı" sayısı: gizli hesapta da görünür ama dokunulamaz (S4). */
  const nightCountOf = (userId: string) => {
    const nights = allNightsOf(userId);
    return (canSeePresence(userId) ? nights : nights.filter((n) => n.key !== tonight)).length;
  };

  /** Paylaşımı görebilir miyim: hesabın gizliliği (S2); paylaşım başına kitle yok. */
  const canSee = (post: Post) => canSeeProfile(post.userId);

  /**
   * Paylaşımda görebildiğim "Kimlerle?" etiketleri: engellediklerim görünmez; bu geceki paylaşımda etiket o kişinin
   * de bu gece orada olduğunu söyler, o yüzden onun "Şu an burada kimler görsün" ayarına uyar (S4).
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

  /** Bu gece bu mekânda görebildiğim kişiler (S4: ayarı izin vermeyen yalnızca sayıya dahil); takip ettiklerin önde. */
  const peopleAt = (venueId: string): User[] =>
    others
      .filter((u) => liveVenueOf.get(u.id) === venueId && canSeePresence(u.id))
      .sort((a, b) => Number(following.has(b.id)) - Number(following.has(a.id)));

  /** "Kimlerle?" (S3): bu gece aynı mekânda olan, karşılıklı takipleştiğin kişiler. */
  const taggableAt = (venueId: string) => peopleAt(venueId).filter((u) => isMutual(u.id));

  /**
   * Yer bildirimi yalnızca mekânın yakınında (30 m, açık alanlarda 100 m; 09.11.2026) ve telefonun gerçek
   * konumuyla yapılabilir; mekân sohbetine de yalnızca yer bildirerek girilir (K-17).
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

  /** Ayarlar › Dil (T-29). Yardımcılar (zaman, mesafe, tarih) yeni dili yeniden çizimden önce görsün diye önce o. */
  const setLanguage = (language: LanguageSetting) => {
    setLang(resolveLang(language));
    setSettings((s) => ({ ...s, language }));
    AsyncStorage.setItem(LANGUAGE_KEY, language).catch(() => {});
  };

  /**
   * Giriş (hoş geldin sayfası): her telefon kendi hesabıyla, şifresiz (09.11.2026). Hesap açılınca profil sayfası
   * (ad ve kullanıcı adı) gelir; ileride Apple girişi bu hesaba bağlanır.
   */
  const signIn = async (): Promise<boolean> => {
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
    supabase.auth.signOut().catch(() => {});
  };

  const setAppearance = (mode: AppearanceMode) => {
    applyAppearance(mode);
    setSettings((s) => ({ ...s, appearance: mode }));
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
    write(() =>
      savedOf('me').includes(venueId)
        ? check(supabase.from('saved_venues').delete().eq('user_id', myId).eq('venue_id', venueId))
        : check(supabase.from('saved_venues').insert({ user_id: myId, venue_id: venueId })),
    );

  /** Plan kartında "Ben de varım". */
  const togglePlan = (messageId: string) => {
    const planId = world?.messages.find((m) => m.id === messageId)?.plan_id;
    if (!planId) return;
    write(() =>
      joinedPlanIds.has(planId)
        ? check(supabase.from('plan_participants').delete().eq('plan_id', planId).eq('user_id', myId))
        : check(supabase.from('plan_participants').insert({ plan_id: planId })),
    );
  };

  // Beğeni hemen görünür; veritabanı sonra.
  const toggleLike = (postId: string) => {
    const wasLiked = liked.has(postId);
    setWorld((w) =>
      w && {
        ...w,
        posts: w.posts.map((p) => (p.id === postId ? { ...p, liked_by_me: !wasLiked, like_count: p.like_count + (wasLiked ? -1 : 1) } : p)),
      },
    );
    const work = wasLiked
      ? check(supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', myId))
      : check(supabase.from('post_likes').insert({ post_id: postId }));
    work.catch((error) => {
      showError(error);
      reload();
    });
  };

  // Engellediğin kişi takip edilemez (veritabanında follows_insert). Gizli hesaba takip isteği gider.
  const toggleFollow = (userId: string) => {
    if (blocked.includes(userId)) return;
    write(() =>
      following.has(userId) || followRequests.has(userId)
        ? check(supabase.from('follows').delete().eq('follower_id', myId).eq('followee_id', toDb(userId)))
        : check(supabase.from('follows').insert({ follower_id: myId, followee_id: toDb(userId) })),
    );
  };
  const toggleFollowRequest = toggleFollow;

  /** Yer bildirir: telefonun konumuyla, aynı anda tek mekân (K-06). Fotoğraf çektiysen paylaşım da olur (S3). */
  const doCheckIn = async ({ venueId, text, imageUri, tagged }: CheckInInput): Promise<string | null> => {
    const venue = venueById(venueId);
    if (!venue) return null;
    if (!coords) {
      Alert.alert(strings().errors.title, strings().errors.noLocation);
      return null;
    }
    const ok = await write(async () => {
      const row = (await check(supabase.rpc('check_in', { p_venue_id: venueId, p_lat: coords.latitude, p_lng: coords.longitude }))) as CheckInRow;
      if (imageUri) {
        const path = await uploadPhoto('posts', myId, imageUri, 'gece');
        const post = (await check(
          supabase.from('posts').insert({ check_in_id: row.id, photo_path: path, caption: text.trim() }).select('id').single(),
        )) as { id: string };
        if (tagged.length) await check(supabase.from('post_tags').insert(tagged.map((user) => ({ post_id: post.id, user_id: toDb(user) }))));
      }
    });
    if (!ok) return null;
    // 3 saat sonra bir kez "Hâlâ orada mısın?" (yerel bildirim); önceki mekânın sorusunun yerini alır.
    scheduleStillHere(venue).catch(() => {});
    return `c-${venueId}`;
  };

  /** "Ayrıldım" (K-06): artık hiçbir mekânda değilsin; sohbeti 04:00'e kadar okursun, yazamazsın. */
  const leaveVenue = () => {
    cancelStillHere().catch(() => {});
    write(() => check(supabase.rpc('leave_venue')));
  };

  /** "Evet, buradayım": canlı sayıda kalırsın (K-06). */
  const stillHere = () => {
    write(() => check(supabase.rpc('still_here')));
  };

  /** Kişi kendi paylaşımını ••• menüsünden siler (S3). */
  const deletePost = (postId: string) => write(() => check(supabase.from('posts').delete().eq('id', postId)));

  /** Etiketlenen kişi etiketi kaldırabilir (S3). */
  const removeMyTag = (postId: string) => write(() => check(supabase.from('post_tags').delete().eq('post_id', postId).eq('user_id', myId)));

  /**
   * Mesaj ya da plan gönderir. Mekân sohbetine yalnızca o mekânda etkin yer bildirimi olan yazabilir (veritabanı
   * denetler). Henüz açılmamış birebir sohbette ilk mesaj sohbeti açar (karşılıklı değilse istek olarak gider).
   */
  const sendMessage = (conversationId: string, text: string, plan?: Plan) => {
    const conversation = conversationById(conversationId);
    if (!conversation) return;
    const existing = dbConversationOf(conversationId);
    write(async () => {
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
    write(() => check(supabase.from('blocks').insert({ blocker_id: myId, blocked_id: toDb(userId) })));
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
  const updateSettings = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    const changes: Record<string, unknown> = {};
    if (patch.privateAccount !== undefined) changes.is_private = patch.privateAccount;
    if (patch.presenceVisibility !== undefined) changes.presence_visibility = PRESENCE_TO_DB[patch.presenceVisibility];
    if (Object.keys(changes).length) write(() => check(supabase.from('profiles').update(changes).eq('id', myId)));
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
    // Görünüm tercihleri okundu ve oturum (varsa verisiyle) hazır: açılış ekranı kalkabilir.
    appearanceLoaded: prefsLoaded && authReady,
    trial,
    setTrial,
    userById,
    venueById,
    followsMe,
    follows,
    followersOf,
    followingOf,
    nightsOf,
    nightCountOf,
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
    blocked,
    muted,
    block,
    unblock,
    toggleMute,
    submitReport,
    canCheckIn,
    // Telefonun konumu (izin yoksa null).
    location: coords,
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { Appearance } from 'react-native';

import type { BackdropVariant } from '@/constants/theme';

import {
  CHECK_IN_RADIUS_M,
  CONVERSATIONS,
  FOLLOWS_ME,
  I_FOLLOW,
  ME,
  MESSAGES,
  MORE_USERS,
  NIGHT_HISTORY,
  POSTS,
  SAVED_VENUES,
  USERS,
  VENUES,
  type Conversation,
  type Message,
  type Plan,
  type Post,
  type PresenceVisibility,
  type User,
  type Venue,
  followsBetween,
} from './mock';
import { EN } from './mock.en';
import { resolveLang, setLang, type Lang, type LanguageSetting } from '@/i18n';
import { nextReset } from '@/lib/night';
import { collectNights, nightKeyOf, tonightKey } from '@/lib/nights';
import { loadedPhoto, storedPhoto } from '@/lib/profile';
import { cancelStillHere, scheduleStillHere } from '@/lib/still-here';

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
/** Profilde düzenlenen alanlar (Profili düzenle); cihazda saklanır. */
const PROFILE_KEY = 'here.profile';
/** Oturum: girişli mi (prototip; gerçek kimlik doğrulama yok). */
const SESSION_KEY = 'here.session';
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

/** Benden başka herkes: paylaşımı olan kişiler ve takip listelerini dolduran diğerleri. */
const OTHERS: User[] = [...USERS, ...MORE_USERS];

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

type Report = { target: ReportTarget; reason: ReportReason; note: string; at: number };

function useAppState() {
  const [rawMe, setMe] = useState<User>(ME);
  const [rawPosts, setPosts] = useState<Post[]>(POSTS);
  const [liked, setLiked] = useState<Set<string>>(() => new Set(['p2']));
  const [following, setFollowing] = useState<Set<string>>(() => new Set(I_FOLLOW));
  const [allConversations, setConversations] = useState<Conversation[]>(CONVERSATIONS);
  const [rawMessages, setMessages] = useState<Message[]>(MESSAGES);
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  // Bu gece yer bildirdiğin mekânlar: ayrıldıklarının sohbeti 04:00'e kadar okunur, yazılamaz (K-06).
  const [visited, setVisited] = useState<string[]>([]);
  // Gecenin bittiği an (04:00, K-10): yer bildirimi ve okunabilen sohbetler o an sıfırlanır.
  const [nightEndsAt, setNightEndsAt] = useState<number | null>(null);
  const [joinedPlans, setJoinedPlans] = useState<Set<string>>(() => new Set());
  const [readConversations, setReadConversations] = useState<Set<string>>(() => new Set());
  const [followRequests, setFollowRequests] = useState<Set<string>>(() => new Set());
  // Engellediklerim (iki yönlü: birbirimizi göremeyiz, yazamayız) ve sessize aldıklarım (paylaşımları akışta görünmez).
  const [blocked, setBlocked] = useState<string[]>([]);
  // Engellediğim için beni artık takip etmeyenler: takip iki yönde biter, engel kalkınca geri gelmez.
  const [droppedFollowers, setDroppedFollowers] = useState<Set<string>>(() => new Set());
  const [muted, setMuted] = useState<string[]>([]);
  // Prototip: bildirimler cihazda kalır; veritabanına bağlanınca ekibin gördüğü reports tablosuna yazılır.
  const [reports, setReports] = useState<Report[]>([]);
  // To-HERE listem: gitmek istediğim mekânlar, en son kaydedilen önde.
  const [saved, setSaved] = useState<string[]>(() => SAVED_VENUES.me ?? []);
  const [settings, setSettings] = useState<Settings>({
    privateAccount: false,
    presenceVisibility: 'karsilikli',
    appearance: 'system',
    language: 'system',
  });
  const [appearanceLoaded, setAppearanceLoaded] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [trial, setTrialState] = useState<Trial>({ backdrop: 'ust', appearanceUI: 'onizleme' });

  // İngilizcede prototip verisinin İngilizcesi gösterilir (mock.en.ts); kullanıcının kendi yazdıkları olduğu gibi kalır.
  // Durum (state) hep ham veriyi tutar; okuyan her şey aşağıdaki çevrilmiş hâlleri görür.
  const lang: Lang = resolveLang(settings.language);
  const en = lang === 'en';
  const localUser = (u: User): User => (en && EN.bios[u.id] ? { ...u, bio: EN.bios[u.id] } : u);
  const localPost = (p: Post): Post => (en ? { ...p, text: p.text && (EN.posts[p.id] ?? p.text) } : p);
  const localMessage = (m: Message): Message =>
    en
      ? {
          ...m,
          text: EN.messages[m.id] ?? m.text,
          plan: m.plan && EN.plans[m.id] ? { ...m.plan, ...EN.plans[m.id] } : m.plan,
        }
      : m;
  const localVenue = (v: Venue): Venue => (en && EN.events[v.id] ? { ...v, event: EN.events[v.id] } : v);
  // Kendi biyografin yalnızca prototipteki hâliyle duruyorsa çevrilir; yazdığın metin kalır.
  const me = en && rawMe.bio === ME.bio && EN.bios.me ? { ...rawMe, bio: EN.bios.me } : rawMe;
  const posts = en ? rawPosts.map(localPost) : rawPosts;
  // Engellediğin kişinin mesajları ve onunla birebir sohbetin hiçbir yerde görünmez: sohbet, önizleme, istek
  // rozeti, okunmamış noktası (veritabanında messages_select ve can_read_conversation).
  const messages = (en ? rawMessages.map(localMessage) : rawMessages).filter((m) => !blocked.includes(m.senderId));
  const conversations = allConversations.filter((c) => c.kind === 'venue' || !blocked.includes(c.userId));
  const venues = en ? VENUES.map(localVenue) : VENUES;
  const people = en ? USERS.map(localUser) : USERS;
  const others = en ? OTHERS.map(localUser) : OTHERS;

  // Kayıtlı görünüm tercihini, tasarım denemesini ve düzenlenen profili açılışta uygula.
  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(APPEARANCE_KEY),
      AsyncStorage.getItem(TRIAL_KEY),
      AsyncStorage.getItem(PROFILE_KEY),
      AsyncStorage.getItem(LANGUAGE_KEY),
      AsyncStorage.getItem(SESSION_KEY),
    ])
      .then(([value, saved, profile, language, session]) => {
        setSignedIn(session === 'in');
        if (LANGUAGES.includes(language as LanguageSetting)) {
          const setting = language as LanguageSetting;
          setLang(resolveLang(setting));
          setSettings((s) => ({ ...s, language: setting }));
        }
        if (profile) {
          try {
            const edit = JSON.parse(profile) as Partial<ProfileEdit>;
            setMe((m) => ({ ...m, ...edit, avatarUri: loadedPhoto(edit.avatarUri), coverUri: loadedPhoto(edit.coverUri) }));
          } catch {
            // Bozuk kayıt: varsayılan profille devam.
          }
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
      .finally(() => setAppearanceLoaded(true));
  }, []);

  // 04:00'te gece biter (K-10): yer bildirimi kapanır, ayrıldığın mekânların sohbeti de okunmaz olur, bekleyen
  // "Hâlâ orada mısın?" sorusu kalkar. Uygulama arka plandaysa açılınca hemen.
  useEffect(() => {
    if (nightEndsAt === null) return;
    const timer = setTimeout(() => {
      setCheckIn(null);
      setVisited([]);
      setNightEndsAt(null);
      cancelStillHere().catch(() => {});
    }, Math.max(0, nightEndsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [nightEndsAt]);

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

  /** Giriş (hoş geldin sayfası): prototipte her yol başarılı. */
  const signIn = () => {
    setSignedIn(true);
    AsyncStorage.setItem(SESSION_KEY, 'in').catch(() => {});
  };

  /** Ayarlar › Çıkış yap: hoş geldin sayfasına dönülür; profil ve ayarlar cihazda kalır. */
  const signOut = () => {
    setSignedIn(false);
    AsyncStorage.removeItem(SESSION_KEY).catch(() => {});
  };

  const setAppearance = (mode: AppearanceMode) => {
    applyAppearance(mode);
    setSettings((s) => ({ ...s, appearance: mode }));
    AsyncStorage.setItem(APPEARANCE_KEY, mode).catch(() => {});
  };

  /** Profili düzenle › Kaydet. Fotoğraflar önceden belgeler klasörüne kopyalanmış olmalı (keepPhoto). */
  const updateMe = (changes: ProfileEdit) => {
    // Çevrilmiş varsayılan biyografi değiştirilmeden kaydedilirse ham (Türkçe) hâli korunur.
    const edit = { ...changes, bio: changes.bio === me.bio && rawMe.bio === ME.bio ? ME.bio : changes.bio };
    setMe((m) => ({ ...m, ...edit }));
    const stored: ProfileEdit = { ...edit, avatarUri: storedPhoto(edit.avatarUri), coverUri: storedPhoto(edit.coverUri) };
    AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(stored)).catch(() => {});
  };

  /** Kullanıcı adı başkasında var mı (büyük/küçük harf fark etmez). */
  const usernameTaken = (username: string) => OTHERS.some((u) => u.username.toLowerCase() === username.toLowerCase());

  const everyone = [me, ...others];
  const userById = (id: string): User => (id === 'me' ? me : (others.find((u) => u.id === id) ?? me));
  const venueById = (id: string) => venues.find((v) => v.id === id);
  const followsMe = (userId: string) => FOLLOWS_ME.has(userId) && !droppedFollowers.has(userId);
  const isMutual = (userId: string) => following.has(userId) && followsMe(userId);

  /** a, b'yi takip ediyor mu? Benimle ilgili kenarlar canlı durumdan, diğerleri sabit sahte grafikten. */
  const follows = (a: string, b: string) =>
    a === 'me' ? following.has(b) : b === 'me' ? followsMe(a) : followsBetween(a, b);
  // Takip listelerinde engellediklerim görünmez.
  const followersOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(u.id, userId));
  const followingOf = (userId: string) => everyone.filter((u) => u.id !== userId && !blocked.includes(u.id) && follows(userId, u.id));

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

  /** Kişinin bütün geceleri: geçmiş yer bildirimleri, paylaşımları ve (benim için) bu geceki yer bildirimi. */
  const allNightsOf = (userId: string) =>
    collectNights({
      history: NIGHT_HISTORY[userId] ?? [],
      posts: posts.filter((p) => p.userId === userId),
      tonightVenueId: userId === 'me' ? (checkIn?.venueId ?? visited.at(-1)) : undefined,
    });

  /** Görebildiğim geceleri (profil takvimi): bu gece "şu an burada" ayarına, geçmiş geceler hesabın gizliliğine uyar (S4). */
  const nightsOf = (userId: string) => {
    if (!canSeeProfile(userId)) return [];
    const nights = allNightsOf(userId);
    return canSeePresence(userId) ? nights : nights.filter((n) => n.key !== tonightKey());
  };

  /** Profildeki fuşya halka: bu gece bir mekânda ve konumunu görebiliyorum (S4; hesabın gizliliğinden bağımsız). */
  const isOutTonight = (userId: string) => canSeePresence(userId) && allNightsOf(userId)[0]?.key === tonightKey();

  /** Profildeki "anı" sayısı: gizli hesapta da görünür ama dokunulamaz (S4). */
  const nightCountOf = (userId: string) => {
    const nights = allNightsOf(userId);
    return (canSeePresence(userId) ? nights : nights.filter((n) => n.key !== tonightKey())).length;
  };

  /** Paylaşımı görebilir miyim: hesabın gizliliği (S2); paylaşım başına kitle yok. */
  const canSee = (post: Post) => canSeeProfile(post.userId);

  /**
   * Paylaşımda görebildiğim "Kimlerle?" etiketleri: engellediklerim görünmez; bu geceki paylaşımda etiket o kişinin
   * de bu gece orada olduğunu söyler, o yüzden onun "Şu an burada kimler görsün" ayarına uyar (S4).
   */
  const visibleTags = (post: Post) => {
    const tonight = nightKeyOf(post.createdAt) === tonightKey();
    return (post.tagged ?? []).filter((id) => (tonight ? canSeePresence(id) : !blocked.includes(id)));
  };

  /** Kişinin etiketlendiği (görebildiğim) paylaşımlar; yeniden eskiye. */
  const taggedPostsOf = (userId: string) =>
    posts.filter((p) => canSee(p) && visibleTags(p).includes(userId)).sort((a, b) => b.createdAt - a.createdAt);

  /** Kişinin To-HERE listesi (gitmek istediği mekânlar). */
  const savedOf = (userId: string) => (userId === 'me' ? saved : (SAVED_VENUES[userId] ?? []));

  const toggleSaved = (venueId: string) =>
    setSaved((prev) => (prev.includes(venueId) ? prev.filter((id) => id !== venueId) : [venueId, ...prev]));

  /** Son mesaj karşı taraftansa ve sohbet açılmadıysa okunmamış sayılır. */
  const isUnread = (conversationId: string) => {
    const last = messages.filter((m) => m.conversationId === conversationId).at(-1);
    return Boolean(last && last.senderId !== 'me' && !readConversations.has(conversationId));
  };

  const markRead = (conversationId: string) =>
    setReadConversations((prev) => (prev.has(conversationId) ? prev : new Set(prev).add(conversationId)));

  /**
   * Kişinin bu geceki son paylaşımı; "şu an burada" bundan çıkar. Paylaşımlar kalıcı (K-16) ama önceki
   * gecelerinkiler kimseyi "şu an" bir mekânda göstermez.
   */
  const tonightPostOf = (userId: string) => {
    const tonight = tonightKey();
    return posts
      .filter((p) => p.userId === userId && nightKeyOf(p.createdAt) === tonight)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  };

  /** Bu gece bu mekânda görebildiğim kişiler (S4: ayarı izin vermeyen yalnızca sayıya dahil); takip ettiklerin önde. */
  const peopleAt = (venueId: string): User[] =>
    people
      .filter((u) => tonightPostOf(u.id)?.venueId === venueId && canSeePresence(u.id))
      .sort((a, b) => Number(following.has(b.id)) - Number(following.has(a.id)));

  /** "Kimlerle?" (S3): bu gece aynı mekânda olan, karşılıklı takipleştiğin kişiler. */
  const taggableAt = (venueId: string) => peopleAt(venueId).filter((u) => isMutual(u.id));

  /** Plan kartında "Ben de varım". */
  const togglePlan = (messageId: string) =>
    setJoinedPlans((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });

  const toggleLike = (postId: string) =>
    setLiked((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });

  // Engellediğin kişi takip edilemez (veritabanında follows_insert).
  const toggleFollow = (userId: string) => {
    if (blocked.includes(userId)) return;
    setFollowing((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  /**
   * Yer bildirimi yalnızca yakındaki mekânda (300 m içinde) yapılabilir; mekân sohbetine de yalnızca
   * yer bildirerek girilir (K-17). Evden "X mekânındayım" deyip sohbete katılmak yok.
   */
  const canCheckIn = (venueId: string) => {
    const venue = venueById(venueId);
    return Boolean(venue && venue.distanceM <= CHECK_IN_RADIUS_M);
  };

  /**
   * Yer bildirir: aynı anda tek mekân (K-06), öncekinin sohbeti salt okunur kalır. Fotoğraf çektiysen paylaşım
   * da olur (yalnızca yazıdan oluşan paylaşım yok, S3). Mekân uzaksa hiçbir şey yapmaz.
   */
  const doCheckIn = ({ venueId, text, imageUri, tagged }: CheckInInput): string | null => {
    const venue = venueById(venueId);
    if (!venue || !canCheckIn(venueId)) return null;
    setCheckIn({ venueId, at: Date.now() });
    setNightEndsAt((prev) => (prev && prev > Date.now() ? prev : nextReset(new Date()).getTime()));
    // 3 saat sonra bir kez "Hâlâ orada mısın?" (yerel bildirim); önceki mekânın sorusunun yerini alır.
    scheduleStillHere(venue).catch(() => {});
    setVisited((prev) => [...prev.filter((id) => id !== venueId), venueId]);
    if (imageUri) {
      const post: Post = {
        id: `p-${Date.now()}`,
        userId: 'me',
        venueId,
        text: text.trim() || undefined,
        imageUri,
        createdAt: Date.now(),
        likes: 0,
        tagged: tagged.length ? tagged : undefined,
      };
      setPosts((prev) => [post, ...prev]);
    }
    const convId = `c-${venueId}`;
    setConversations((prev) =>
      prev.some((c) => c.id === convId) ? prev : [{ id: convId, kind: 'venue', venueId }, ...prev],
    );
    return convId;
  };

  /** "Ayrıldım" (K-06): artık hiçbir mekânda değilsin; sohbeti 04:00'e kadar okursun, yazamazsın. */
  const leaveVenue = () => {
    setCheckIn(null);
    cancelStillHere().catch(() => {});
  };

  /** "Evet, buradayım": canlı sayıda kalırsın (K-06). */
  const stillHere = () => setCheckIn((current) => current && { ...current, stillHereAt: Date.now() });

  /** Kişi kendi paylaşımını ••• menüsünden siler (S3). */
  const deletePost = (postId: string) => setPosts((prev) => prev.filter((p) => !(p.id === postId && p.userId === 'me')));

  /** Etiketlenen kişi etiketi kaldırabilir (S3). */
  const removeMyTag = (postId: string) =>
    setPosts((prev) =>
      prev.map((p) => (p.id === postId && p.tagged?.includes('me') ? { ...p, tagged: p.tagged.filter((id) => id !== 'me') } : p)),
    );

  const sendMessage = (conversationId: string, text: string, plan?: Plan) => {
    // Engellediğin kişiyle sohbet bulunmaz; mekân sohbetine yalnızca o mekânda etkin yer bildirimi olan yazabilir.
    const conv = conversations.find((c) => c.id === conversationId);
    if (!conv || (conv.kind === 'venue' && checkIn?.venueId !== conv.venueId)) return;
    const id = `m-${Date.now()}`;
    setMessages((prev) => [...prev, { id, conversationId, senderId: 'me', text, plan, createdAt: Date.now() }]);
    // Kendi planına otomatik katılırsın.
    if (plan) setJoinedPlans((prev) => new Set(prev).add(id));
  };

  /** Engelle: takip iki yönde biter; birbirinizin profilini, paylaşımlarını ve mesajlarını görmezsiniz. */
  const block = (userId: string) => {
    setBlocked((prev) => (prev.includes(userId) ? prev : [userId, ...prev]));
    setFollowing((prev) => {
      const next = new Set(prev);
      next.delete(userId);
      return next;
    });
    setFollowRequests((prev) => {
      const next = new Set(prev);
      next.delete(userId);
      return next;
    });
    setDroppedFollowers((prev) => new Set(prev).add(userId));
  };

  const unblock = (userId: string) => setBlocked((prev) => prev.filter((id) => id !== userId));

  /** Sessize al: paylaşımları akışta görünmez; haberi olmaz. */
  const toggleMute = (userId: string) => setMuted((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [userId, ...prev]));

  /** Ekibe bildirim (bildirilen kişi bunu öğrenmez). */
  const submitReport = (target: ReportTarget, reason: ReportReason, note: string) =>
    setReports((prev) => [{ target, reason, note: note.trim(), at: Date.now() }, ...prev]);

  /** Gizli hesaba takip isteği gönder ya da geri çek (onay prototipte yok). */
  const toggleFollowRequest = (userId: string) => {
    if (blocked.includes(userId)) return;
    setFollowRequests((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  /** Sohbet ekranı engellenen kişiyle sohbeti de bulur: orada yalnızca "Engeli kaldır" görünür. */
  const conversationById = (id: string) => allConversations.find((c) => c.id === id);

  /** Birebir sohbet aç: karşılıklı takipte doğrudan gelen kutusu, değilse karşı tarafa istek. */
  const openDirect = (userId: string) => {
    const existing = allConversations.find((c) => c.kind === 'direct' && c.userId === userId);
    if (existing) return existing.id;
    const id = `c-${userId}`;
    const status = isMutual(userId) ? 'inbox' : 'sent';
    setConversations((prev) => [{ id, kind: 'direct', userId, status }, ...prev]);
    return id;
  };

  const acceptRequest = (conversationId: string) =>
    setConversations((prev) =>
      prev.map((c) => (c.id === conversationId && c.kind === 'direct' ? { ...c, status: 'inbox' } : c)),
    );

  const declineRequest = (conversationId: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    setMessages((prev) => prev.filter((m) => m.conversationId !== conversationId));
  };

  return {
    me,
    updateMe,
    usernameTaken,
    users: others,
    venues,
    posts,
    liked,
    following,
    conversations,
    messages,
    checkIn,
    visited,
    joinedPlans,
    settings,
    appearanceLoaded,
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
    tonightPostOf,
    peopleAt,
    taggableAt,
    togglePlan,
    toggleLike,
    toggleFollow,
    followRequests,
    toggleFollowRequest,
    blocked,
    muted,
    reports,
    block,
    unblock,
    toggleMute,
    submitReport,
    canCheckIn,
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
    updateSettings: (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })),
    setAppearance,
    lang,
    setLanguage,
    signedIn,
    signIn,
    signOut,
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

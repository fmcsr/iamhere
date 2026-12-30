import { supabase } from '@/lib/supabase';

import type { Category } from './mock';

/**
 * Veritabanından okunan ham satırlar. Uygulama ne görebileceğini kendisi süzmez: veritabanının kuralları (RLS)
 * engellenenleri, gizli hesapları ve "Şu an burada" ayarını zaten uygular.
 */
export type ProfileRow = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  interests: string[];
  avatar_path: string | null;
  cover_path: string | null;
  is_private: boolean;
  presence_visibility: 'everyone' | 'mutual' | 'nobody';
  /** Profil sayıları: gizli hesapta da görünür, bu yüzden veritabanı sayar. */
  follower_count: number;
  following_count: number;
  night_count: number;
};
/** Engellediğim hesap: profili bana da kapalı olduğu için yalnızca adı ve fotoğrafı gelir. */
export type BlockedRow = Pick<ProfileRow, 'id' | 'username' | 'display_name' | 'avatar_path'>;
export type VenueRow = {
  id: string;
  name: string;
  category: Category;
  area: string;
  city: string;
  event: string | null;
  lat: number;
  lng: number;
  radius_m: number;
  cover_url: string | null;
  here_count: number;
};
export type FollowRow = { follower_id: string; followee_id: string; status: 'pending' | 'accepted' };
export type CheckInRow = {
  id: string;
  user_id: string;
  venue_id: string;
  cycle_date: string;
  created_at: string;
  left_at: string | null;
  still_here_at: string | null;
};
export type PostRow = {
  id: string;
  user_id: string;
  venue_id: string;
  cycle_date: string;
  photo_path: string;
  caption: string;
  created_at: string;
  like_count: number;
  liked_by_me: boolean;
  post_tags: { user_id: string }[];
};
export type SavedRow = { user_id: string; venue_id: string };
export type ConversationRow = {
  id: string;
  kind: 'venue' | 'direct';
  venue_id: string | null;
  cycle_date: string;
  requester_id: string | null;
  recipient_id: string | null;
  accepted_at: string | null;
  declined_at: string | null;
};
export type MessageRow = { id: string; conversation_id: string; sender_id: string; body: string; plan_id: string | null; created_at: string };
export type PlanRow = { id: string; conversation_id: string; creator_id: string; emoji: string; title: string; place: string; starts_at: string };
export type ParticipantRow = { plan_id: string; user_id: string };

/** Uygulamanın gördüğü her şey; `me` boşsa hesap var ama profil henüz açılmamış. */
export type World = {
  myId: string;
  me: ProfileRow | null;
  profiles: ProfileRow[];
  venues: VenueRow[];
  follows: FollowRow[];
  blocks: BlockedRow[];
  checkIns: CheckInRow[];
  posts: PostRow[];
  saved: SavedRow[];
  conversations: ConversationRow[];
  messages: MessageRow[];
  plans: PlanRow[];
  participants: ParticipantRow[];
  /** Depodaki paylaşım fotoğraflarının süreli adresleri (yol → adres); dış bağlantılar burada yok. */
  photoUrls: Record<string, string>;
};

/** Bir kişinin bütün geçmişi: geceleri, paylaşımları ve etiketlendikleri (görebildiğim kadarıyla). */
export type PersonHistory = { checkIns: CheckInRow[]; posts: PostRow[]; photoUrls: Record<string, string> };

export const PROFILE_COLUMNS =
  'id, username, display_name, bio, interests, avatar_path, cover_path, is_private, presence_visibility, follower_count, following_count, night_count';
const CHECK_IN_COLUMNS = 'id, user_id, venue_id, cycle_date, created_at, left_at, still_here_at';
const POST_COLUMNS = 'id, user_id, venue_id, cycle_date, photo_path, caption, created_at, like_count, liked_by_me, post_tags(user_id)';
/** Akışta en yeni bu kadar paylaşım; bir kişinin eskileri profili açılınca okunur (`loadPerson`). */
const FEED_POSTS = 300;
/** Veritabanı tek istekte en çok bu kadar satır verir; sıra hep yeniden eskiye ki kesilirse eskiler kesilsin. */
const MAX_ROWS = 1000;

type Response = { data: unknown; error: { message: string; code?: string } | null };

async function rows<T>(query: PromiseLike<Response>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as T[] | null) ?? [];
}

/** Veritabanının bir hatası: `message` ör. 'too_far', 'link_in_request'; `code` ör. '23505' (kayıt zaten var). */
export class DbError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function check(query: PromiseLike<Response>): Promise<unknown> {
  const { data, error } = await query;
  if (error) throw new DbError(error.message, error.code);
  return data;
}

/** Ekleme; kayıt zaten varsa (ör. takip çoktan başlamış) istenen olmuş demektir, hata sayılmaz. */
export async function insertOnce(query: PromiseLike<Response>): Promise<void> {
  try {
    await check(query);
  } catch (error) {
    if (!(error instanceof DbError && error.code === '23505')) throw error;
  }
}

/** Depodaki paylaşım fotoğraflarının süreli adresleri. Adres süresi dolana kadar aynı kalır ki fotoğraf yeniden inmesin. */
const SIGNED_S = 3600;
const RENEW_BEFORE_MS = 10 * 60_000;
const signed = new Map<string, { url: string; until: number }>();

async function signedPhotos(posts: PostRow[]): Promise<Record<string, string>> {
  const paths = [...new Set(posts.map((p) => p.photo_path).filter((path) => !/^https?:\/\//.test(path)))];
  const now = Date.now();
  const missing = paths.filter((path) => (signed.get(path)?.until ?? 0) < now + RENEW_BEFORE_MS);
  if (missing.length) {
    const { data } = await supabase.storage.from('posts').createSignedUrls(missing, SIGNED_S);
    for (const item of data ?? []) if (item.path && item.signedUrl) signed.set(item.path, { url: item.signedUrl, until: now + SIGNED_S * 1000 });
  }
  return Object.fromEntries(paths.flatMap((path) => (signed.has(path) ? [[path, signed.get(path)!.url]] : [])));
}

/** Tekrarlanan satırları (aynı `id`) atar; ilk gelen kalır. */
export function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((x) => !seen.has(x.id) && seen.add(x.id));
}

/**
 * Bir kişinin bütün geceleri, paylaşımları ve etiketlendiği paylaşımlar. Profili, anıları ya da paylaşımları açılınca
 * okunur; akış yalnızca en yeni paylaşımları taşıdığı için eskiler buradan gelir.
 */
export async function loadPerson(userId: string): Promise<PersonHistory> {
  const newest = () => supabase.from('posts').select(POST_COLUMNS).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MAX_ROWS);
  const [checkIns, own, tagged] = await Promise.all([
    rows<CheckInRow>(
      supabase.from('check_ins').select(CHECK_IN_COLUMNS).eq('user_id', userId).order('created_at', { ascending: false }).limit(MAX_ROWS),
    ),
    rows<PostRow>(newest().eq('user_id', userId)),
    // `me_tag` yalnızca süzmek için; `post_tags` paylaşımdaki herkesi yine getirir.
    rows<PostRow>(
      supabase
        .from('posts')
        .select(`${POST_COLUMNS}, me_tag:post_tags!inner(user_id)`)
        .eq('me_tag.user_id', userId)
        .order('created_at', { ascending: false })
        .limit(MAX_ROWS),
    ),
  ]);
  const posts = uniqueById([...own, ...tagged]);
  return { checkIns, posts, photoUrls: await signedPhotos(posts) };
}

/** `tonight`: bu gecenin günü (YYYY-AA-GG). Başkalarının yalnızca bu geceki yer bildirimleri okunur; geçmişleri `loadPerson`. */
export async function loadWorld(myId: string, tonight: string): Promise<World> {
  const follows = () => supabase.from('follows').select('follower_id, followee_id, status').order('created_at', { ascending: false }).limit(MAX_ROWS);
  const [profiles, venues, myFollows, otherFollows, blocks, here, mine, feed, saved, conversations, messages, plans, participants] = await Promise.all([
    rows<ProfileRow>(supabase.from('profiles').select(PROFILE_COLUMNS)),
    rows<VenueRow>(
      supabase.from('venues').select('id, name, category, area, city, event, lat, lng, radius_m, cover_url, here_count').order('name').order('id'),
    ),
    rows<FollowRow>(follows().or(`follower_id.eq.${myId},followee_id.eq.${myId}`)),
    rows<FollowRow>(follows()),
    rows<BlockedRow>(supabase.rpc('blocked_accounts')),
    rows<CheckInRow>(
      supabase.from('check_ins').select(CHECK_IN_COLUMNS).gte('cycle_date', tonight).order('created_at', { ascending: false }).limit(MAX_ROWS),
    ),
    loadPerson(myId),
    rows<PostRow>(
      supabase
        .from('posts')
        .select(POST_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(FEED_POSTS),
    ),
    rows<SavedRow>(supabase.from('saved_venues').select('user_id, venue_id')),
    rows<ConversationRow>(supabase.from('conversations').select('id, kind, venue_id, cycle_date, requester_id, recipient_id, accepted_at, declined_at')),
    // Yeniden eskiye okunur (kesilirse eskiler kesilsin), aşağıda eskiden yeniye çevrilir. Aynı anda yazılanlar (deneme
    // dünyası bir turda birkaç mesaj atar) her yenilemede yer değiştirmesin diye ikinci sıra: id.
    rows<MessageRow>(
      supabase
        .from('messages')
        .select('id, conversation_id, sender_id, body, plan_id, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MAX_ROWS),
    ),
    rows<PlanRow>(supabase.from('plans').select('id, conversation_id, creator_id, emoji, title, place, starts_at')),
    rows<ParticipantRow>(supabase.from('plan_participants').select('plan_id, user_id')),
  ]);
  return {
    myId,
    me: profiles.find((p) => p.id === myId) ?? null,
    profiles,
    venues,
    follows: [...myFollows, ...otherFollows],
    blocks,
    checkIns: uniqueById([...here, ...mine.checkIns]),
    posts: uniqueById([...feed, ...mine.posts]),
    saved,
    conversations,
    messages: messages.reverse(),
    plans,
    participants,
    photoUrls: { ...mine.photoUrls, ...(await signedPhotos(feed)) },
  };
}

/** Telefondaki (ya da bağlantıdaki) fotoğrafı depoya yükler; depodaki yolu döner. */
export async function uploadPhoto(bucket: 'posts' | 'profiles', myId: string, uri: string, name: string): Promise<string> {
  const body = await (await fetch(uri)).arrayBuffer();
  const path = `${myId}/${name}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from(bucket).upload(path, body, { contentType: 'image/jpeg' });
  if (error) throw new Error(error.message);
  return path;
}

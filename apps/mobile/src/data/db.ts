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
};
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
  blocks: string[];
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

export const PROFILE_COLUMNS = 'id, username, display_name, bio, interests, avatar_path, cover_path, is_private, presence_visibility';
/** Profildeki anı takvimi için geriye ne kadar bakılır. */
const HISTORY_DAYS = 90;

type Response = { data: unknown; error: { message: string } | null };

async function rows<T>(query: PromiseLike<Response>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as T[] | null) ?? [];
}

/** Veritabanının bir hatası: kod ya da mesaj (ör. 'too_far', 'link_in_request'). */
export async function check(query: PromiseLike<Response>): Promise<unknown> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

export async function loadWorld(myId: string): Promise<World> {
  const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [profiles, venues, follows, blocks, checkIns, posts, saved, conversations, messages, plans, participants] = await Promise.all([
    rows<ProfileRow>(supabase.from('profiles').select(PROFILE_COLUMNS)),
    rows<VenueRow>(supabase.from('venues').select('id, name, category, area, city, event, lat, lng, radius_m, cover_url, here_count')),
    rows<FollowRow>(supabase.from('follows').select('follower_id, followee_id, status')),
    rows<{ blocked_id: string }>(supabase.from('blocks').select('blocked_id')),
    rows<CheckInRow>(
      supabase.from('check_ins').select('id, user_id, venue_id, cycle_date, created_at, left_at, still_here_at').gte('cycle_date', since),
    ),
    rows<PostRow>(
      supabase
        .from('posts')
        .select('id, user_id, venue_id, cycle_date, photo_path, caption, created_at, like_count, liked_by_me, post_tags(user_id)')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(300),
    ),
    rows<SavedRow>(supabase.from('saved_venues').select('user_id, venue_id')),
    rows<ConversationRow>(supabase.from('conversations').select('id, kind, venue_id, cycle_date, requester_id, recipient_id, accepted_at, declined_at')),
    // Aynı anda yazılanlar (deneme dünyası bir turda birkaç mesaj atar) her yenilemede yer değiştirmesin diye ikinci sıra: id.
    rows<MessageRow>(supabase.from('messages').select('id, conversation_id, sender_id, body, plan_id, created_at').order('created_at').order('id')),
    rows<PlanRow>(supabase.from('plans').select('id, conversation_id, creator_id, emoji, title, place, starts_at')),
    rows<ParticipantRow>(supabase.from('plan_participants').select('plan_id, user_id')),
  ]);
  // Paylaşım fotoğrafları gizli depoda: görebildiklerimiz için bir saatlik adres.
  const paths = posts.map((p) => p.photo_path).filter((path) => !/^https?:\/\//.test(path));
  const photoUrls: Record<string, string> = {};
  if (paths.length) {
    const { data } = await supabase.storage.from('posts').createSignedUrls(paths, 3600);
    for (const item of data ?? []) if (item.path && item.signedUrl) photoUrls[item.path] = item.signedUrl;
  }
  return {
    myId,
    me: profiles.find((p) => p.id === myId) ?? null,
    profiles,
    venues,
    follows,
    blocks: blocks.map((b) => b.blocked_id),
    checkIns,
    posts,
    saved,
    conversations,
    messages,
    plans,
    participants,
    photoUrls,
  };
}

/** Telefondaki (ya da bağlantıdaki) fotoğrafı depoya yükler; depodaki yolu döner. */
export async function uploadPhoto(bucket: 'posts' | 'profiles', myId: string, uri: string, name: string): Promise<string> {
  const body = await (await fetch(uri)).arrayBuffer();
  const path = `${myId}/${name}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from(bucket).upload(path, body, { contentType: 'image/jpeg', upsert: true });
  if (error) throw new Error(error.message);
  return path;
}

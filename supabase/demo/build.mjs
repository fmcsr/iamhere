// Deneme dünyasını (09) veritabanına yazan SQL'i üretir: mekânlar (beş şehir), sahte kişiler, takipler, geçmiş
// geceler, paylaşımlar, beğeniler, kaydedilenler, bu gecenin sohbetleri ve sahte kişilerin yazı havuzu.
// Kaynak: uygulamanın eski sahte verisi (apps/mobile/src/data/mock.ts) ve mekân listesi (venues.json).
//
//   node --experimental-strip-types supabase/demo/build.mjs > demo_world.sql
//
// Zamanlar şimdiye göre hesaplanır (ör. "12 dk önce"); üretilen SQL hemen çalıştırılmalı (run.sh).

import { existsSync, readFileSync } from 'node:fs';

import * as mock from '../../apps/mobile/src/data/mock.ts';

const venuesFile = new URL('./venues.json', import.meta.url);
/** Yerinde deneme için eklenen, depoya girmeyen mekânlar; sona eklenir ki öncekilerin kimlikleri değişmesin. */
const localVenuesFile = new URL('./venues.local.json', import.meta.url);
const NEW_VENUES = [venuesFile, localVenuesFile].filter((f) => existsSync(f)).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')));

const ISTANBUL_MS = 3 * 3_600_000;
const NOW = Date.now();
/** Gece 04:00'te (İstanbul) başlar: o anın gecesi. */
const cycleOf = (ms) => new Date(ms + ISTANBUL_MS - 4 * 3_600_000).toISOString().slice(0, 10);
const TONIGHT = cycleOf(NOW);
/** Bu gecenin başladığı an (04:00 İstanbul). */
const CYCLE_START = Date.parse(`${TONIGHT}T04:00:00+03:00`);

const q = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);
const ts = (ms) => q(new Date(ms).toISOString());
const arr = (items) => (items.length ? `ARRAY[${items.map(q).join(', ')}]::text[]` : `'{}'::text[]`);
const hash = (s) => {
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};

// ── Kimlikler ────────────────────────────────────────────────────────────────

const CITY_BLOCK = { istanbul: 0, newyork: 1, losangeles: 2, london: 3, barcelona: 4 };
const venueId = (city, n) => `00000000-0000-4000-a000-${String(CITY_BLOCK[city] * 100 + n).padStart(12, '0')}`;
const userId = (n) => `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`;
const postId = (n) => `00000000-0000-4000-c000-${String(n).padStart(12, '0')}`;

// ── Mekânlar ─────────────────────────────────────────────────────────────────

const counters = {};
const venues = NEW_VENUES.map((v) => {
  counters[v.city] = (counters[v.city] ?? 0) + 1;
  return { ...v, id: venueId(v.city, counters[v.city]) };
});

const KADIKOY = { lat: 40.9897, lng: 29.0236 };
const metres = (a, b) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6_371_000;
};

// Eski 12 Kadıköy mekânının içeriği (paylaşımlar, sohbetler, geceler) İstanbul'daki yeni mekânlara aynı kategoriyle
// taşınır: önce Kadıköy'e en yakın, henüz kullanılmamış olana; aynı kategoride yer kalmadıysa en yakınına yeniden.
// Adaylar Kadıköy'e 20 km'den yakın olanlar: uzaktaki deneme mekânları eski içerik almaz; yoksa
// yemek gibi az mekânlı kategoride eski paylaşımlar şehrin öbür ucuna taşınırdı.
const istanbul = venues.filter((v) => v.city === 'istanbul' && metres(KADIKOY, v) < 20_000);
const byDistance = [...istanbul].sort((a, b) => metres(KADIKOY, a) - metres(KADIKOY, b));
const venueMap = {};
const used = new Set();
for (const old of mock.VENUES) {
  const sameCategory = byDistance.filter((v) => v.category === old.category);
  const pick = sameCategory.find((v) => !used.has(v.id)) ?? sameCategory[0] ?? byDistance.find((v) => !used.has(v.id)) ?? byDistance[0];
  used.add(pick.id);
  venueMap[old.id] = { venue: pick, old };
}
const mapVenue = (oldId) => venueMap[oldId].venue.id;

// Fotoğraflar: mock.ts'teki IMG listesi. Kategori adın başından; İstanbul'a özgü olanlar (Kız Kulesi, köprü, ocakbaşı,
// meyhane) yalnızca İstanbul'da kullanılır.
const mockSource = readFileSync(new URL('../../apps/mobile/src/data/mock.ts', import.meta.url), 'utf8');
const PHOTOS = [...mockSource.matchAll(/^\s+(\w+): photo\('([^']+)'\),$/gm)].map(([, key, id]) => ({
  url: `https://images.unsplash.com/photo-${id}?w=1080&q=75&auto=format&fit=crop`,
  category: /^(konser|sahne)/.test(key) ? 'konser' : /^kafe/.test(key) ? 'kafe' : /^sahil/.test(key) ? 'acik' : /^bar/.test(key) ? 'bar' : 'yemek',
  lang: /^(ocak|meyhane|sahilKizKulesi|sahilKopru)/.test(key) ? 'tr' : 'any',
}));

// Kapak ve gece yazısı: İstanbul'da eski mekânınki, diğer şehirlerde kategoriye uyan genel bir fotoğraf.
for (const v of venues) {
  const old = Object.values(venueMap).find((m) => m.venue.id === v.id)?.old;
  const pool = PHOTOS.filter((ph) => ph.category === v.category && (ph.lang === 'any' || v.city === 'istanbul'));
  v.cover = old?.coverUri ?? pool[hash(v.id) % pool.length].url;
  v.event = v.event ?? (old && old.category === v.category ? (old.event ?? null) : null);
}

// ── Kişiler ──────────────────────────────────────────────────────────────────

const PRESENCE = { herkes: 'everyone', karsilikli: 'mutual', kimse: 'nobody' };
const turkish = [mock.ME, ...mock.USERS, ...mock.MORE_USERS];
const personId = {};
personId.me = userId(0);
mock.USERS.forEach((u, i) => (personId[u.id] = userId(i + 1)));
mock.MORE_USERS.forEach((u, i) => (personId[u.id] = userId(11 + i)));

const face = (portrait) => `https://randomuser.me/api/portraits/${portrait}.jpg`;
const INTERNATIONAL = [
  ['newyork', 'jake.miller', 'Jake Miller', 'men/41', 'Pizza by the slice, jazz after midnight.'],
  ['newyork', 'ava.chen', 'Ava Chen', 'women/31', 'Brooklyn bakeries and rooftop bars.'],
  ['newyork', 'leo.rossi', 'Leo Rossi', 'men/55', 'Live music in small rooms.'],
  ['newyork', 'nina.park', 'Nina Park', 'women/72', 'Coffee first, then everything else.'],
  ['losangeles', 'sam.rivera', 'Sam Rivera', 'men/18', 'Tacos, sunsets, small venues.'],
  ['losangeles', 'zoe.bennett', 'Zoe Bennett', 'women/40', 'Pier walks and late shows.'],
  ['london', 'oliver.hart', 'Oliver Hart', 'men/64', 'Pubs with history, gigs without.'],
  ['london', 'amelia.cole', 'Amelia Cole', 'women/15', 'Market lunches, jazz nights.'],
  ['barcelona', 'marc.puig', 'Marc Puig', 'men/77', 'Vermut a la una, conciertos a las once.'],
  ['barcelona', 'laia.ferrer', 'Laia Ferrer', 'women/60', 'Born, Gràcia, and the beach at night.'],
].map(([city, username, displayName, portrait, bio], i) => ({ id: userId(101 + i), city, username, displayName, avatar: face(portrait), bio }));

// Yeni hesap, eskiden Elif'in ("ben") takip ettikleri ve onu takip edenlerle başlar; Elif de artık sahte bir kişi.
const I_FOLLOW = new Set(mock.I_FOLLOW);
const STARTER_DM = {
  u3: 'Bu akşam sahilde misin?',
  u5: 'Selam! Kutu oyunu masasına gelir misin?',
};

// ── Paylaşımlar ve geceler ───────────────────────────────────────────────────

const RENAMES = [
  ['Kule Teras’ın yeni kokteyl menüsü', 'Terasın yeni kokteyl menüsü'],
  ['Çınar’da rakı-balık masası kurduk', 'Rakı-balık masası kurduk'],
  ['Çınar’da “Ben de varım” dediğim ilk plan', '“Ben de varım” dediğim ilk plan'],
  ['Flat white’ları hâlâ Kadıköy’ün en iyisi', 'Flat white’ları hâlâ semtin en iyisi'],
];
const caption = (text = '') => RENAMES.reduce((t, [a, b]) => t.replace(a, b), text);

const cycleStartOf = (cycle) => Date.parse(`${cycle}T04:00:00+03:00`);
const posts = mock.POSTS.map((p, i) => ({
  id: postId(i + 1),
  user: personId[p.userId],
  venue: mapVenue(p.venueId),
  // Son 4 saattekiler (eski verinin "bu gece"si) bu geceye düşer.
  at: NOW - p.createdAt < 4 * 3_600_000 ? Math.max(p.createdAt, CYCLE_START + 5 * 60_000) : p.createdAt,
  caption: caption(p.text),
  photo: p.imageUri,
  likes: p.likes,
  tagged: (p.tagged ?? []).map((t) => personId[t]),
}));

// Yer bildirimleri: geçmiş geceler (NIGHT_HISTORY) ve her paylaşımın gecesi. Bu gece: kişinin son mekânı açık kalır.
const checkIns = new Map();
const addCheckIn = (user, venue, at) => {
  const cycle = cycleOf(at);
  const key = `${user}|${venue}|${cycle}`;
  const prev = checkIns.get(key);
  if (!prev || at < prev.at) checkIns.set(key, { user, venue, cycle, at });
};
for (const [person, list] of Object.entries(mock.NIGHT_HISTORY)) {
  for (const { daysAgo, venueId: old } of list) {
    if (daysAgo === 0) continue;
    const day = new Date(Date.parse(`${TONIGHT}T00:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
    addCheckIn(personId[person], mapVenue(old), Date.parse(`${day}T22:00:00+03:00`) - (hash(person + daysAgo) % 90) * 60_000);
  }
}
for (const p of posts) addCheckIn(p.user, p.venue, Math.max(p.at - 15 * 60_000, cycleStartOf(cycleOf(p.at)) + 60_000));

// Aynı kişinin aynı gecedeki yer bildirimleri sırayla kapanır; bu gecenin sonuncusu açık kalır, geçmiş geceler kapalı.
const rows = [...checkIns.values()].sort((a, b) => a.at - b.at);
for (const row of rows) {
  const later = rows.find((r) => r.user === row.user && r.cycle === row.cycle && r.at > row.at);
  row.left = later ? later.at : row.cycle === TONIGHT ? null : row.at + 2 * 3_600_000;
}

// ── SQL ──────────────────────────────────────────────────────────────────────

const out = [];
const emit = (s) => out.push(s);

emit(`-- Deneme dünyası (09): supabase/demo/build.mjs üretti, ${new Date(NOW).toISOString()}. Elle düzenlemeyin.`);
emit(`-- Önce eski sahte kişiler ve her şeyleri silinir; mekânlar güncellenir. Yeni hesapların takipleri yeniden kurulmaz.`);
emit(`UPDATE private.config SET demo_world = false;`);
emit(`DELETE FROM auth.users WHERE id IN (SELECT user_id FROM private.demo_users);`);
emit(`DELETE FROM private.demo_pool;`);

emit(`\n-- Mekânlar: beş şehirde, gerçek mekânlara gönderme yapan adlarla, gerçek konumlarında.`);
emit(`DELETE FROM public.venues WHERE id NOT IN (${venues.map((v) => q(v.id)).join(', ')});`);
emit(`INSERT INTO public.venues (id, name, category, area, city, event, lat, lng, radius_m, cover_url) VALUES`);
emit(
  venues
    .map((v) => `  (${[q(v.id), q(v.name), q(v.category), q(v.area), q(v.city), q(v.event), v.lat, v.lng, v.radius_m, q(v.cover)].join(', ')})`)
    .join(',\n') +
    `\nON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, area = EXCLUDED.area, city = EXCLUDED.city,\n  event = EXCLUDED.event, lat = EXCLUDED.lat, lng = EXCLUDED.lng, radius_m = EXCLUDED.radius_m, cover_url = EXCLUDED.cover_url;`,
);

emit(`\n-- Sahte kişiler (giriş yapmazlar).`);
const people = [
  ...turkish.map((u) => ({
    id: personId[u.id],
    city: 'istanbul',
    username: u.username,
    displayName: u.displayName,
    bio: u.bio ?? '',
    interests: u.interests ?? [],
    avatar: u.avatarUri,
    isPrivate: Boolean(u.isPrivate),
    presence: PRESENCE[u.presence ?? 'karsilikli'],
    starterFollow: u.id === 'me' || I_FOLLOW.has(u.id),
    starterFollower: u.id === 'me' || mock.FOLLOWS_ME.has(u.id),
    starterDm: STARTER_DM[u.id] ?? null,
  })),
  ...INTERNATIONAL.map((u) => ({
    ...u,
    interests: [],
    isPrivate: false,
    presence: 'everyone',
    starterFollow: false,
    starterFollower: false,
    starterDm: null,
  })),
];
emit(`INSERT INTO auth.users (id, email) VALUES\n${people.map((p) => `  (${q(p.id)}, ${q(`${p.username}@demo.here.invalid`)})`).join(',\n')};`);
emit(`INSERT INTO public.profiles (id, username, display_name, bio, interests, avatar_path, is_private, presence_visibility) VALUES`);
emit(
  people
    .map((p) => `  (${[q(p.id), q(p.username), q(p.displayName), q(p.bio), arr(p.interests), q(p.avatar), p.isPrivate, q(p.presence)].join(', ')})`)
    .join(',\n') + ';',
);
emit(`INSERT INTO private.demo_users (user_id, city, starter_follow, starter_follower, starter_dm) VALUES`);
emit(people.map((p) => `  (${[q(p.id), q(p.city), p.starterFollow, p.starterFollower, q(p.starterDm)].join(', ')})`).join(',\n') + ';');

emit(`\n-- Takipler: İstanbul'dakiler eski sahte grafiğe göre (Elif = eski "ben"), diğer şehirlerde aynı şehirdekiler.`);
const follows = [];
for (const a of turkish) {
  for (const b of turkish) {
    if (a.id === b.id) continue;
    const yes = a.id === 'me' ? I_FOLLOW.has(b.id) : b.id === 'me' ? mock.FOLLOWS_ME.has(a.id) : mock.followsBetween(a.id, b.id);
    if (yes) follows.push([personId[a.id], personId[b.id]]);
  }
}
for (const a of INTERNATIONAL) for (const b of INTERNATIONAL) if (a.id !== b.id && a.city === b.city) follows.push([a.id, b.id]);
emit(`INSERT INTO public.follows (follower_id, followee_id) VALUES\n${follows.map(([a, b]) => `  (${q(a)}, ${q(b)})`).join(',\n')};`);

emit(`\n-- Yer bildirimleri (geçmiş geceler ve paylaşımların geceleri).`);
emit(`INSERT INTO public.check_ins (user_id, venue_id, cycle_date, created_at, left_at) VALUES`);
emit(rows.map((r) => `  (${[q(r.user), q(r.venue), q(r.cycle), ts(r.at), r.left ? ts(r.left) : 'NULL'].join(', ')})`).join(',\n') + ';');

emit(`\n-- Paylaşımlar (fotoğraflar Unsplash bağlantısı), etiketler, beğeniler.`);
emit(`INSERT INTO public.posts (id, user_id, check_in_id, venue_id, cycle_date, photo_path, caption, created_at)`);
emit(
  posts
    .map(
      (p) =>
        `SELECT ${q(p.id)}::uuid, ${q(p.user)}::uuid, c.id, ${q(p.venue)}::uuid, ${q(cycleOf(p.at))}::date, ${q(p.photo)}, ${q(p.caption)}, ${ts(p.at)}::timestamptz\n` +
        `FROM public.check_ins c WHERE c.user_id = ${q(p.user)} AND c.venue_id = ${q(p.venue)} AND c.cycle_date = ${q(cycleOf(p.at))}`,
    )
    .join('\nUNION ALL\n') + ';',
);
const tags = posts.flatMap((p) => p.tagged.map((t) => [p.id, t]));
emit(`INSERT INTO public.post_tags (post_id, user_id) VALUES\n${tags.map(([p, u]) => `  (${q(p)}, ${q(u)})`).join(',\n')};`);
const istanbulPeople = people.filter((p) => p.city === 'istanbul').map((p) => p.id);
const likes = posts.flatMap((p) => {
  const n = Math.max(1, Math.round(p.likes / 6));
  return istanbulPeople
    .filter((u) => u !== p.user)
    .sort((a, b) => hash(p.id + a) - hash(p.id + b))
    .slice(0, n)
    .map((u) => [p.id, u]);
});
emit(`INSERT INTO public.post_likes (post_id, user_id) VALUES\n${likes.map(([p, u]) => `  (${q(p)}, ${q(u)})`).join(',\n')};`);

emit(`\n-- Gitmek istenen mekânlar.`);
const saved = Object.entries(mock.SAVED_VENUES).flatMap(([person, list]) => [...new Set(list.map(mapVenue))].map((v) => [personId[person], v]));
emit(`INSERT INTO public.saved_venues (user_id, venue_id) VALUES\n${saved.map(([u, v]) => `  (${q(u)}, ${q(v)})`).join(',\n')};`);

emit(`\n-- Bu gecenin mekân sohbetleri (yer bildirimiyle açıldılar) ve bir plan.`);
const messages = mock.MESSAGES.filter((m) => m.conversationId.startsWith('c-v') && !m.plan);
emit(`INSERT INTO public.messages (conversation_id, sender_id, body, created_at)`);
emit(
  messages
    .map(
      (m) =>
        `SELECT conv.id, ${q(personId[m.senderId])}::uuid, ${q(m.text)}, ${ts(Math.max(m.createdAt, CYCLE_START + 2 * 60_000))}::timestamptz\n` +
        `FROM public.conversations conv WHERE conv.kind = 'venue' AND conv.venue_id = ${q(mapVenue(m.conversationId.slice(2)))} AND conv.cycle_date = ${q(TONIGHT)}`,
    )
    .join('\nUNION ALL\n') + ';',
);
const plan = mock.MESSAGES.find((m) => m.plan);
if (plan) {
  const [h, mnt] = plan.plan.time.split(':').map(Number);
  const startsAt = Date.parse(`${TONIGHT}T00:00:00+03:00`) + ((h < 4 ? 24 : 0) + h) * 3_600_000 + mnt * 60_000;
  emit(`INSERT INTO public.plans (conversation_id, creator_id, emoji, title, place, starts_at)`);
  emit(
    `SELECT conv.id, ${q(personId[plan.senderId])}::uuid, ${q(plan.plan.emoji)}, ${q(plan.plan.title)}, ${q(plan.plan.place)}, ${ts(startsAt)}::timestamptz\n` +
      `FROM public.conversations conv WHERE conv.kind = 'venue' AND conv.venue_id = ${q(mapVenue(plan.conversationId.slice(2)))} AND conv.cycle_date = ${q(TONIGHT)};`,
  );
  emit(`INSERT INTO public.plan_participants (plan_id, user_id)`);
  emit(
    `SELECT p.id, u.id FROM public.plans p JOIN public.conversations conv ON conv.id = p.conversation_id AND conv.cycle_date = ${q(TONIGHT)},\n` +
      `  unnest(${`ARRAY[${['u1', 'u5', 'u8', 'u2'].map((u) => q(personId[u])).join(', ')}]::uuid[]`}) AS u(id)\n` +
      `WHERE p.title = ${q(plan.plan.title)} ON CONFLICT DO NOTHING;`,
  );
}

emit(`\n-- Sahte kişilerin yazı havuzu: sohbet satırları, paylaşım yazıları, fotoğraflar, planlar.`);
const POOL = JSON.parse(readFileSync(new URL('./pool.json', import.meta.url), 'utf8'));
const poolRows = [];
for (const ph of PHOTOS) poolRows.push(['photo', ph.category, ph.lang, ph.url, null]);
for (const p of mock.POSTS) {
  const category = mock.VENUES.find((v) => v.id === p.venueId)?.category ?? '';
  if (!/Elif/.test(p.text ?? '')) poolRows.push(['caption', category, 'tr', caption(p.text), null]);
}
for (const m of mock.MESSAGES.filter((m) => m.conversationId.startsWith('c-v') && !m.plan)) {
  const category = mock.VENUES.find((v) => v.id === m.conversationId.slice(2))?.category ?? '';
  poolRows.push(['line', category, 'tr', m.text, null]);
}
for (const row of POOL) poolRows.push([row.kind, row.category ?? '', row.lang, row.body, row.extra ?? null]);
emit(`INSERT INTO private.demo_pool (kind, category, lang, body, extra) VALUES`);
emit(poolRows.map(([k, c, l, b, e]) => `  (${[q(k), q(c), q(l), q(b), e ? `${q(JSON.stringify(e))}::jsonb` : 'NULL'].join(', ')})`).join(',\n') + ';');

emit(`\n-- Deneme dünyası açılır; sahte kişiler bu güne kadar gelmiş olsun.`);
emit(`UPDATE private.config SET demo_world = true;`);
emit(`SELECT private.demo_tick();`);
emit(
  `SELECT (SELECT count(*) FROM public.venues) AS venues, (SELECT count(*) FROM private.demo_users) AS people,\n` +
    `  (SELECT count(*) FROM public.posts) AS posts, (SELECT count(*) FROM public.check_ins WHERE cycle_date = ${q(TONIGHT)}) AS tonight_check_ins,\n` +
    `  (SELECT count(*) FROM public.messages) AS messages;`,
);

process.stdout.write(out.join('\n') + '\n');

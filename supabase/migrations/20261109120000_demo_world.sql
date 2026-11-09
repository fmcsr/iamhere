-- ═════════════════════════════════════════════════════════════════════════════
-- 09 · 30 metre kuralı ve deneme dünyası (09.11.2026)
--
--   • Yer bildirme yarıçapı varsayılan 30 m; açık alanlar (sahil, park, büyük konser alanı) 100 m. Mekân başına
--     ayarlanır (radius_m). Mekânlar her mesafede listelenir ve aranır; uzaktan yalnızca yol tarifi.
--   • Mekânın şehri (city): istanbul, newyork, losangeles, london, barcelona.
--   • Deneme dünyası (private.config.demo_world açıkken): sahte kişiler (private.demo_users) her gün 10:00–23:30
--     arasında, kişiye ve güne göre sabit bir saatte kendi şehirlerinde bir mekâna gelir; sonra sohbete yazar,
--     fotoğraf paylaşır, beğenir, plan kurar (her 15 dakikada private.demo_tick). 04:00'te sohbetler yine silinir,
--     ertesi gün her şey yeniden başlar. Yazılar, fotoğraflar ve planlar private.demo_pool'dan seçilir.
--   • Yeni hesap bir grup sahte kişiyle takipleşmiş başlar; biri ona mesaj, biri mesaj isteği gönderir.
--   • Sahte kişilerin kayıtları olduğu gibi yazılır: fotoğraf dış bağlantı olabilir, saat elle verilebilir.
--   • Gece 04:00 İstanbul saatine göre: New York'ta bu akşam saatine denk gelir (deneme için yeterli).
-- ═════════════════════════════════════════════════════════════════════════════


-- ── Mekânlar ─────────────────────────────────────────────────────────────────

ALTER TABLE public.venues
  DROP CONSTRAINT venues_radius_m_check,
  ADD CONSTRAINT venues_radius_m_check CHECK (radius_m BETWEEN 20 AND 2000),
  ALTER COLUMN radius_m SET DEFAULT 30,
  ADD COLUMN city text NOT NULL DEFAULT '';
CREATE INDEX venues_city_idx ON public.venues (city);


-- ── Deneme dünyası ───────────────────────────────────────────────────────────

ALTER TABLE private.config ADD COLUMN demo_world boolean NOT NULL DEFAULT false;

-- Sahte kişiler ve yeni hesabın onlarla nasıl başladığı.
CREATE TABLE private.demo_users (
  user_id          uuid    PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  city             text    NOT NULL,
  starter_follow   boolean NOT NULL DEFAULT false,   -- yeni hesap onu takip eder
  starter_follower boolean NOT NULL DEFAULT false,   -- o yeni hesabı takip eder
  starter_dm       text    CHECK (char_length(starter_dm) BETWEEN 1 AND 300)   -- yeni hesaba ilk mesajı
);

-- Sahte kişilerin yazdıkları: sohbet satırları, paylaşım yazıları, fotoğraflar, planlar.
CREATE TABLE private.demo_pool (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind     text   NOT NULL CHECK (kind IN ('line', 'caption', 'photo', 'plan')),
  category text   NOT NULL DEFAULT '',                -- '' = her kategoride
  lang     text   NOT NULL DEFAULT 'tr' CHECK (lang IN ('tr', 'en', 'any')),
  body     text   NOT NULL,
  extra    jsonb                                       -- plan: {"emoji": "…", "place": "…"}
);

CREATE FUNCTION private.is_demo(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM private.demo_users d WHERE d.user_id = p_user)
$$;

-- Havuzdan rastgele bir kayıt: İstanbul'da Türkçe, diğer şehirlerde İngilizce.
CREATE FUNCTION private.demo_pick(p_kind text, p_category text, p_city text) RETURNS private.demo_pool
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.* FROM private.demo_pool p
  WHERE p.kind = p_kind AND p.category IN (p_category, '')
    AND p.lang IN (CASE WHEN p_city = 'istanbul' THEN 'tr' ELSE 'en' END, 'any')
  ORDER BY random()
  LIMIT 1
$$;

-- Gövde 04'teki gibi; sahte kişilerin paylaşımı olduğu gibi yazılır (geçmiş geceler, dış bağlantılı fotoğraf).
CREATE OR REPLACE FUNCTION private.posts_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_check_in public.check_ins;
BEGIN
  IF private.is_demo(NEW.user_id) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_check_in FROM public.check_ins WHERE id = NEW.check_in_id;
  IF NOT FOUND OR v_check_in.user_id IS DISTINCT FROM NEW.user_id
     OR v_check_in.cycle_date <> public.current_cycle() OR v_check_in.left_at IS NOT NULL THEN
    RAISE EXCEPTION 'check_in_not_active' USING ERRCODE = '42501';
  END IF;
  IF NEW.photo_path NOT LIKE NEW.user_id::text || '/%' THEN
    RAISE EXCEPTION 'photo_not_owned' USING ERRCODE = '42501';
  END IF;
  NEW.venue_id := v_check_in.venue_id;
  NEW.cycle_date := v_check_in.cycle_date;
  NEW.created_at := private.clock();
  RETURN NEW;
END $$;

-- Mesajın zamanı sunucudan gelir; sahte kişinin mesajına verilen saat korunur (gece kurulumunda önceki mesajlar).
CREATE OR REPLACE FUNCTION private.messages_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_demo(NEW.sender_id) THEN
    NEW.created_at := private.clock();
  END IF;
  RETURN NEW;
END $$;

-- Yeni hesap: sahte kişilerle takipleşmiş başlar; karşılıklı takipleştiği biri doğrudan mesaj, diğeri istek atar.
CREATE FUNCTION private.profiles_after_insert_demo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cycle date := public.current_cycle();
  v_start timestamptz := public.cycle_ends_at(v_cycle) - interval '1 day';
  v_conversation uuid;
  r record;
BEGIN
  IF NOT (SELECT c.demo_world FROM private.config c) OR private.is_demo(NEW.id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.follows (follower_id, followee_id)
  SELECT NEW.id, d.user_id FROM private.demo_users d WHERE d.starter_follow
  ON CONFLICT DO NOTHING;
  INSERT INTO public.follows (follower_id, followee_id)
  SELECT d.user_id, NEW.id FROM private.demo_users d WHERE d.starter_follower
  ON CONFLICT DO NOTHING;
  FOR r IN
    SELECT d.user_id, d.starter_dm, d.starter_follow AND d.starter_follower AS mutual
    FROM private.demo_users d WHERE d.starter_dm IS NOT NULL
  LOOP
    INSERT INTO public.conversations (kind, cycle_date, requester_id, recipient_id, accepted_at)
    VALUES ('direct', v_cycle, r.user_id, NEW.id, CASE WHEN r.mutual THEN private.clock() END)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_conversation;
    CONTINUE WHEN v_conversation IS NULL;
    INSERT INTO public.messages (conversation_id, sender_id, body, created_at)
    VALUES (v_conversation, r.user_id, r.starter_dm, greatest(private.clock() - interval '20 minutes', v_start));
  END LOOP;
  RETURN NULL;
END $$;

CREATE TRIGGER profiles_after_insert_demo AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.profiles_after_insert_demo();

-- Her 15 dakikada bir: sahte kişiler gelir, kalır ya da ayrılır, yazar, paylaşır, beğenir, plan kurar.
CREATE FUNCTION private.demo_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now     timestamptz := private.clock();
  v_cycle   date := public.cycle_of(v_now);
  v_end     timestamptz := public.cycle_ends_at(v_cycle);
  v_start   timestamptz := v_end - interval '1 day';
  v_minute  integer := floor(extract(epoch FROM v_now - v_start) / 60)::integer;
  -- İstanbul'daki sahte kişilerin çoğu Kadıköy'e gider (kurucu orada deniyor).
  v_kadikoy extensions.geography := extensions.st_setsrid(extensions.st_makepoint(29.0236, 40.9897), 4326)::extensions.geography;
  r         record;
BEGIN
  IF NOT coalesce((SELECT c.demo_world FROM private.config c), false) THEN
    RETURN;
  END IF;

  -- 1. Gelenler: 10:00–23:30 arasında kişiye ve güne göre sabit bir dakikada (04:00'ten sonra 360–1170. dakika).
  INSERT INTO public.check_ins (user_id, venue_id, cycle_date, created_at)
  SELECT d.user_id, pick.id, v_cycle, v_start + make_interval(mins => a.arrive)
  FROM private.demo_users d
  CROSS JOIN LATERAL (SELECT 360 + abs(hashtext(d.user_id::text || v_cycle::text)) % 810 AS arrive) a
  CROSS JOIN LATERAL (
    SELECT v.id FROM public.venues v
    WHERE v.city = d.city
    ORDER BY (d.city = 'istanbul' AND abs(hashtext(d.user_id::text || v_cycle::text || 'k')) % 3 > 0
              AND NOT extensions.st_dwithin(v.location, v_kadikoy, 2500)),
             hashtext(d.user_id::text || v_cycle::text || v.id::text)
    LIMIT 1) pick
  WHERE a.arrive <= v_minute
    AND NOT EXISTS (SELECT 1 FROM public.check_ins c WHERE c.user_id = d.user_id AND c.cycle_date = v_cycle);

  -- 2. Yarısı "Hâlâ buradayım" der (gece boyunca canlı sayıda kalır), yarısı 2–4 saat sonra ayrılır.
  UPDATE public.check_ins c SET still_here_at = c.created_at + interval '2 hours 50 minutes'
  WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND c.still_here_at IS NULL AND private.is_demo(c.user_id)
    AND abs(hashtext(c.id::text)) % 2 = 0 AND c.created_at + interval '2 hours 50 minutes' <= v_now;
  UPDATE public.check_ins c SET left_at = c.created_at + make_interval(mins => 120 + abs(hashtext(c.id::text || 'l')) % 120)
  WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND private.is_demo(c.user_id)
    AND abs(hashtext(c.id::text)) % 2 = 1
    AND c.created_at + make_interval(mins => 120 + abs(hashtext(c.id::text || 'l')) % 120) <= v_now;

  -- 3. Sohbet: mekânda olan her sahte kişi her turda %10 olasılıkla yazar.
  INSERT INTO public.messages (conversation_id, sender_id, body)
  SELECT conv.id, c.user_id, line.body
  FROM public.check_ins c
  JOIN public.venues v ON v.id = c.venue_id
  JOIN public.conversations conv ON conv.kind = 'venue' AND conv.venue_id = c.venue_id AND conv.cycle_date = v_cycle
  CROSS JOIN LATERAL private.demo_pick('line', v.category, v.city) line
  WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND private.is_demo(c.user_id)
    AND line.body IS NOT NULL AND random() < 0.10;

  -- 4. Paylaşım: gecede en çok bir fotoğraf, turda %6.
  INSERT INTO public.posts (user_id, check_in_id, venue_id, cycle_date, photo_path, caption, created_at)
  SELECT c.user_id, c.id, c.venue_id, v_cycle, photo.body, coalesce(caption.body, ''), v_now
  FROM public.check_ins c
  JOIN public.venues v ON v.id = c.venue_id
  CROSS JOIN LATERAL private.demo_pick('photo', v.category, v.city) photo
  CROSS JOIN LATERAL private.demo_pick('caption', v.category, v.city) caption
  WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND private.is_demo(c.user_id)
    AND photo.body IS NOT NULL AND random() < 0.06
    AND NOT EXISTS (SELECT 1 FROM public.posts x WHERE x.user_id = c.user_id AND x.cycle_date = v_cycle);

  -- 5. Beğeni: aynı şehirde bu geceki bir paylaşımı, turda %15.
  INSERT INTO public.post_likes (post_id, user_id)
  SELECT liked.id, c.user_id
  FROM public.check_ins c
  JOIN public.venues v ON v.id = c.venue_id
  CROSS JOIN LATERAL (
    SELECT x.id FROM public.posts x JOIN public.venues xv ON xv.id = x.venue_id
    WHERE x.cycle_date = v_cycle AND xv.city = v.city AND x.user_id <> c.user_id
    ORDER BY random() LIMIT 1) liked
  WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND private.is_demo(c.user_id) AND random() < 0.15
  ON CONFLICT DO NOTHING;

  -- 6. Plan: en az iki sahte kişinin olduğu mekânda gecede bir plan, turda %4; başlangıç bir sonraki tam saat.
  FOR r IN
    SELECT conv.id AS conversation_id, v.category, v.city, (array_agg(c.user_id ORDER BY random()))[1] AS creator
    FROM public.check_ins c
    JOIN public.venues v ON v.id = c.venue_id
    JOIN public.conversations conv ON conv.kind = 'venue' AND conv.venue_id = c.venue_id AND conv.cycle_date = v_cycle
    WHERE c.cycle_date = v_cycle AND c.left_at IS NULL AND private.is_demo(c.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.plans p WHERE p.conversation_id = conv.id)
    GROUP BY conv.id, v.category, v.city
    HAVING count(*) >= 2
  LOOP
    CONTINUE WHEN random() >= 0.04 OR v_now > v_end - interval '1 hour';
    INSERT INTO public.plans (conversation_id, creator_id, emoji, title, place, starts_at)
    SELECT r.conversation_id, r.creator, coalesce(p.extra->>'emoji', '📍'), p.body, coalesce(p.extra->>'place', ''),
           least(date_trunc('hour', v_now) + interval '1 hour', v_end - interval '30 minutes')
    FROM private.demo_pick('plan', r.category, r.city) p
    WHERE p.body IS NOT NULL;
  END LOOP;

  -- 7. Plana katılım: o mekândaki diğer sahte kişiler, turda %20.
  INSERT INTO public.plan_participants (plan_id, user_id)
  SELECT p.id, c.user_id
  FROM public.plans p
  JOIN public.conversations conv ON conv.id = p.conversation_id AND conv.cycle_date = v_cycle
  JOIN public.check_ins c ON c.venue_id = conv.venue_id AND c.cycle_date = v_cycle AND c.left_at IS NULL
  WHERE private.is_demo(c.user_id) AND random() < 0.20
  ON CONFLICT DO NOTHING;
END $$;

SELECT cron.schedule('here-deneme-dunyasi', '*/15 * * * *', 'SELECT private.demo_tick()');


-- ── Yetkiler ─────────────────────────────────────────────────────────────────

REVOKE ALL ON private.demo_users, private.demo_pool FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

-- ═════════════════════════════════════════════════════════════════════════════
-- 08 · İnceleme düzeltmeleri (29.10.2026)
--
--   • Yer bildirimi konumsuz gelirse reddedilir: konum boşken 300 m kontrolü atlanıyordu (K-17).
--   • "Şu an burada kimler görsün" (S4) anı sayısında, etiketlemede ve etiketin görünmesinde de geçerli: bu gece
--     dışarıda olduğun, ayarın izin vermeyene ne sayıdan ne de bir etiketten anlaşılır.
--   • Engel: engellenenle birebir sohbet (istek dahil) iki taraftan da görünmez; planı ve plana katılımı da;
--     aradaki etiketler kalkar; etiketlenen, paylaşımı göremese de kendi etiketini kaldırabilir.
--   • Mesaj isteği (K-08): "https://" olmadan yazılan bağlantı da yakalanır; gecelik sınır yalnızca istekleri
--     sayar; sana gelen isteğe (silmiş olsan da) kendin yazarsan istek kabul edilmiş olur.
--   • Bildirim: bildiren hesabını silse de kalır; mesajın kanıtı 04:00 dönümünde ve engelden sonra da alınır;
--     incelemesi süren paylaşımın fotoğrafı sahibince silinemez.
--   • Boş ya da yalnızca boşluk ve satır sonundan oluşan metin kabul edilmez; uzunluk sınırı metnin kendisine.
--   • Depo: kendi profil fotoğrafının üzerine yazmak okuma izni de ister; paylaşım fotoğrafı denetimine dizin.
-- ═════════════════════════════════════════════════════════════════════════════


-- ── Yer bildirimi ────────────────────────────────────────────────────────────

-- Gövde 03'teki gibi; yalnızca konum denetimi değişti (NULL karşılaştırması "uzak değil" sayılıyordu).
CREATE OR REPLACE FUNCTION public.check_in(p_venue_id uuid, p_lat double precision, p_lng double precision)
RETURNS public.check_ins
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_now    timestamptz := private.clock();
  v_cycle  date := public.cycle_of(v_now);
  v_venue  public.venues;
  v_active public.check_ins;
  v_row    public.check_ins;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL THEN
    RAISE EXCEPTION 'location_required' USING ERRCODE = '22004';
  END IF;
  SELECT * INTO v_venue FROM public.venues WHERE id = p_venue_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'venue_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT coalesce(extensions.st_dwithin(
       v_venue.location,
       extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
       v_venue.radius_m), false) THEN
    RAISE EXCEPTION 'too_far' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_active FROM public.check_ins
  WHERE user_id = v_uid AND cycle_date = v_cycle AND left_at IS NULL
  FOR UPDATE;
  IF FOUND THEN
    IF v_active.venue_id = p_venue_id THEN
      RETURN v_active;
    END IF;
    UPDATE public.check_ins SET left_at = v_now WHERE id = v_active.id;
  END IF;

  INSERT INTO public.check_ins (user_id, venue_id, cycle_date, created_at)
  VALUES (v_uid, p_venue_id, v_cycle, v_now)
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;


-- ── "Şu an burada" ayarı (S4) ────────────────────────────────────────────────

-- Anı sayısı: bu gece, ayarı izin vermeyene sayılmaz (yoksa sayının artmasından dışarıda olduğun anlaşılırdı).
CREATE OR REPLACE FUNCTION public.night_count(p public.profiles) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(DISTINCT c.cycle_date)::integer FROM public.check_ins c
  WHERE c.user_id = p.id AND (c.cycle_date <> public.current_cycle() OR private.can_see_presence(p.id))
$$;

-- Etiket: paylaşım benim ve bu gecenin; etiketlenen o gece aynı mekânda yer bildirmiş, karşılıklı takipleşiyoruz
-- ve "şu an burada" ayarı bana konumunu gösteriyor (uygulamadaki "Kimlerle?" listesiyle aynı).
CREATE OR REPLACE FUNCTION private.can_tag(p_post_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = p_post_id AND p.user_id = auth.uid() AND p_user_id <> auth.uid()
      AND p.cycle_date = public.current_cycle()
      AND private.is_mutual(p_user_id)
      AND NOT private.is_blocked(p_user_id)
      AND private.can_see_presence(p_user_id)
      AND EXISTS (SELECT 1 FROM public.check_ins c
                  WHERE c.user_id = p_user_id AND c.venue_id = p.venue_id AND c.cycle_date = p.cycle_date))
$$;

-- Etiketi kim görür: etiketlenen her zaman (kaldırabilsin diye). Başkası: paylaşımı görebiliyorsa, etiketlenenle
-- arasında engel yoksa ve paylaşım bu geceyse etiketlenenin "şu an burada" ayarı izin veriyorsa.
CREATE FUNCTION private.can_see_tag(p_post_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = p_post_id AND private.can_see_profile(p.user_id)
      AND NOT private.is_blocked(p_user_id)
      AND (p.cycle_date <> public.current_cycle() OR private.can_see_presence(p_user_id)))
$$;

DROP POLICY post_tags_select ON public.post_tags;
CREATE POLICY post_tags_select ON public.post_tags FOR SELECT TO authenticated
  USING (private.can_see_tag(post_id, user_id));


-- ── Engel ────────────────────────────────────────────────────────────────────

-- Engellenenle birebir sohbet (bekleyen istek dahil) iki taraftan da görünmez.
CREATE OR REPLACE FUNCTION private.can_read_conversation(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = p_id AND c.cycle_date = public.current_cycle()
      AND CASE c.kind
            WHEN 'venue' THEN EXISTS (
              SELECT 1 FROM public.check_ins ci
              WHERE ci.user_id = auth.uid() AND ci.venue_id = c.venue_id AND ci.cycle_date = c.cycle_date)
            ELSE (c.requester_id = auth.uid() OR (c.recipient_id = auth.uid() AND c.declined_at IS NULL))
                 AND NOT private.is_blocked(
                   CASE WHEN c.requester_id = auth.uid() THEN c.recipient_id ELSE c.requester_id END)
          END)
$$;

-- Engellediğin (ya da seni engelleyen) kişinin planı ve plana katılımı da görünmez, planına katılınmaz (mesajlarda
-- olduğu gibi; Realtime da bu kurala uyar).
CREATE OR REPLACE FUNCTION private.can_read_plan(p_plan_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.plans p
    WHERE p.id = p_plan_id AND private.can_read_conversation(p.conversation_id) AND NOT private.is_blocked(p.creator_id))
$$;

CREATE OR REPLACE FUNCTION private.can_write_plan(p_plan_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.plans p
    WHERE p.id = p_plan_id AND private.can_write_conversation(p.conversation_id) AND NOT private.is_blocked(p.creator_id))
$$;

DROP POLICY plans_select ON public.plans;
CREATE POLICY plans_select ON public.plans FOR SELECT TO authenticated
  USING (private.can_read_conversation(conversation_id) AND NOT private.is_blocked(creator_id));
DROP POLICY plan_participants_select ON public.plan_participants;
CREATE POLICY plan_participants_select ON public.plan_participants FOR SELECT TO authenticated
  USING (private.can_read_plan(plan_id) AND NOT private.is_blocked(user_id));

-- Engel takibi iki yönde bitirir; birbirlerinin paylaşımlarındaki etiketler de kalkar.
CREATE OR REPLACE FUNCTION private.blocks_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.follows
  WHERE (follower_id = NEW.blocker_id AND followee_id = NEW.blocked_id)
     OR (follower_id = NEW.blocked_id AND followee_id = NEW.blocker_id);
  DELETE FROM public.post_tags t
  USING public.posts p
  WHERE p.id = t.post_id
    AND ((p.user_id = NEW.blocker_id AND t.user_id = NEW.blocked_id)
      OR (p.user_id = NEW.blocked_id AND t.user_id = NEW.blocker_id));
  RETURN NULL;
END $$;


-- ── Mesaj isteği (K-08) ──────────────────────────────────────────────────────

-- Gövde 05'teki gibi, üç farkla: bağlantı kuralı yalnızca istekte (karşılıklı takip yokken) ve şemasız adresleri de
-- yakalar; gecelik sınır yalnızca istekleri sayar (karşılıklı takipleştiklerine yazdıkların değil); sana gelen
-- isteğe (silmiş olsan da) kendin yazarsan istek kabul edilmiş olur ve mesajın gider.
CREATE OR REPLACE FUNCTION public.start_direct(p_recipient_id uuid, p_body text) RETURNS public.conversations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_cycle date := public.current_cycle();
  v_row   public.conversations;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_recipient_id = v_uid OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_recipient_id)
     OR private.is_blocked(p_recipient_id) THEN
    RAISE EXCEPTION 'recipient_unavailable' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_row FROM public.conversations c
  WHERE c.kind = 'direct' AND c.cycle_date = v_cycle
    AND least(c.requester_id, c.recipient_id) = least(v_uid, p_recipient_id)
    AND greatest(c.requester_id, c.recipient_id) = greatest(v_uid, p_recipient_id);
  IF FOUND THEN
    IF v_row.recipient_id = v_uid AND v_row.accepted_at IS NULL THEN
      UPDATE public.conversations SET accepted_at = private.clock(), declined_at = NULL
      WHERE id = v_row.id
      RETURNING * INTO v_row;
    END IF;
    -- Kabul edilmiş sohbette mesaj olağan mesaj gibi eklenir; bekleyen istekte ikinci mesaj yok (K-08).
    IF v_row.accepted_at IS NOT NULL AND v_row.declined_at IS NULL THEN
      INSERT INTO public.messages (conversation_id, sender_id, body) VALUES (v_row.id, v_uid, p_body);
    END IF;
    RETURN v_row;
  END IF;

  -- Uygulamadaki kuralla aynı (lib/links.ts): http(s)://, www. ya da bilinen uzantıyla biten adres.
  IF NOT private.is_mutual(p_recipient_id) AND p_body ~* (
       '(https?://|www\.|\m[a-z0-9-]+\.(com|net|org|tr|me|io|ly|co|gg|gl|app|link|to|sh|xyz|info|biz)\M)') THEN
    RAISE EXCEPTION 'link_in_request' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_mutual(p_recipient_id) AND (
       SELECT count(*) FROM public.conversations c
       WHERE c.kind = 'direct' AND c.cycle_date = v_cycle AND c.requester_id = v_uid
         AND NOT private.is_mutual(c.recipient_id)
     ) >= (SELECT cfg.daily_requests FROM private.config cfg) THEN
    RAISE EXCEPTION 'request_limit' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.conversations (kind, cycle_date, requester_id, recipient_id, accepted_at)
  VALUES ('direct', v_cycle, v_uid, p_recipient_id,
          CASE WHEN private.is_mutual(p_recipient_id) THEN private.clock() END)
  RETURNING * INTO v_row;
  INSERT INTO public.messages (conversation_id, sender_id, body) VALUES (v_row.id, v_uid, p_body);
  RETURN v_row;
END $$;


-- ── Metin kuralları ──────────────────────────────────────────────────────────
-- btrim yalnızca boşluğu kırpıyordu: tek bir satır sonu "dolu" sayılıyor, sonuna boşluk eklenen uzun metin de
-- sınırı aşabiliyordu. Artık en az bir görünür karakter gerekir, sınır metnin kendi uzunluğuna uygulanır.

ALTER TABLE public.messages DROP CONSTRAINT messages_body_check,
  ADD CONSTRAINT messages_body_check CHECK (char_length(body) <= 1000 AND body ~ '[^[:space:]]');
ALTER TABLE public.plans DROP CONSTRAINT plans_title_check,
  ADD CONSTRAINT plans_title_check CHECK (char_length(title) <= 60 AND title ~ '[^[:space:]]');
ALTER TABLE public.profiles DROP CONSTRAINT profiles_display_name_check,
  ADD CONSTRAINT profiles_display_name_check CHECK (char_length(display_name) <= 30 AND display_name ~ '[^[:space:]]');
ALTER TABLE public.reports DROP CONSTRAINT reports_reason_check,
  ADD CONSTRAINT reports_reason_check CHECK (char_length(reason) <= 40 AND reason ~ '[^[:space:]]');


-- ── Bildirimler ve kanıt ──────────────────────────────────────────────────────

-- Bildiren hesabını silse de bildirim ekipte kalır; yalnızca kimin bildirdiği silinir.
ALTER TABLE public.reports ALTER COLUMN reporter_id DROP NOT NULL,
  DROP CONSTRAINT reports_reporter_id_fkey,
  ADD CONSTRAINT reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles (id) ON DELETE SET NULL;

-- Bildiren o sohbette bulundu mu (gecenin bitip bitmediğine ve engele bakmadan): 04:00'e saniyeler kala açılan
-- bildirim formu ya da önce engelleyip sonra bildiren de mesajın kanıtını bırakabilsin.
CREATE FUNCTION private.was_in_conversation(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = p_id
      AND CASE c.kind
            WHEN 'venue' THEN EXISTS (
              SELECT 1 FROM public.check_ins ci
              WHERE ci.user_id = auth.uid() AND ci.venue_id = c.venue_id AND ci.cycle_date = c.cycle_date)
            ELSE auth.uid() IN (c.requester_id, c.recipient_id)
          END)
$$;

-- Gövde 07'deki gibi; mesaj kanıtı was_in_conversation ile alınır.
CREATE OR REPLACE FUNCTION private.reports_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.evidence := CASE NEW.target_kind
    WHEN 'message' THEN (
      SELECT jsonb_build_object('body', m.body, 'sender_id', m.sender_id, 'conversation_kind', c.kind,
                                'venue_id', c.venue_id, 'sent_at', m.created_at)
      FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.id = NEW.target_id AND private.was_in_conversation(m.conversation_id))
    WHEN 'post' THEN (
      SELECT jsonb_build_object('user_id', p.user_id, 'photo_path', p.photo_path, 'caption', p.caption,
                                'venue_id', p.venue_id)
      FROM public.posts p WHERE p.id = NEW.target_id AND private.can_see_profile(p.user_id))
    WHEN 'user' THEN (
      SELECT jsonb_build_object('username', p.username, 'display_name', p.display_name, 'bio', p.bio,
                                'avatar_path', p.avatar_path)
      FROM public.profiles p WHERE p.id = NEW.target_id)
    WHEN 'other' THEN (
      SELECT jsonb_build_object('user_id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio)
      FROM public.profiles p WHERE p.username = lower(ltrim(btrim(NEW.reported_username), '@')))
  END;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- İncelemesi süren bir bildirimdeki paylaşım fotoğrafı sahibince silinemez: paylaşım silinse de kanıt kalır
-- (ekip bildirimi kapatınca silinebilir).
CREATE FUNCTION private.photo_under_review(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.reports r
    WHERE r.target_kind = 'post' AND r.status <> 'closed' AND r.evidence->>'photo_path' = p_path)
$$;


-- ── Depo ─────────────────────────────────────────────────────────────────────

-- Profil fotoğrafının üzerine yazmak (upsert) ve silmek, kendi dosyasını okuma izni de ister; yoksa hesap
-- silinirken fotoğraflar sessizce kalırdı.
CREATE POLICY "profiles: kendi dosyasını okur" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'profiles' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

DROP POLICY "posts: kendi dosyasını siler" ON storage.objects;
CREATE POLICY "posts: kendi dosyasını siler" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'posts' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
         AND NOT private.photo_under_review(name));

-- Paylaşım fotoğrafının izin denetimi (can_see_post_photo) dosya yoluyla arar; dizinsiz bütün tabloyu tarardı.
CREATE INDEX posts_photo_path_idx ON public.posts (photo_path);


-- ── Yetkiler ─────────────────────────────────────────────────────────────────

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_see_tag(uuid, uuid), private.photo_under_review(text) TO authenticated;

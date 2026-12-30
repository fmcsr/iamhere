-- ── 70 · Deneme dünyası (09): sahte kişiler gelir, paylaşır; yeni hesap takipleşmiş başlar ─────

RESET ROLE;
INSERT INTO t.ids (name, id) VALUES
  ('sahte', '00000000-0000-4000-8000-0000000000d1'),
  ('yeni',  '00000000-0000-4000-8000-0000000000d2');
INSERT INTO auth.users (id, email) VALUES (t.id('sahte'), 'sahte@test.invalid'), (t.id('yeni'), 'yeni@test.invalid');
INSERT INTO public.profiles (id, username, display_name) VALUES (t.id('sahte'), 'test.sahte', 'Sahte');
INSERT INTO private.demo_users (user_id, city, starter_follow, starter_follower, starter_dm)
VALUES (t.id('sahte'), 'testsehir', true, true, 'Bu akşam neredesin?');
UPDATE public.venues SET city = 'testsehir' WHERE id IN (t.id('rihtim'), t.id('sahne'), t.id('moda'));
UPDATE private.config SET demo_world = true;

-- Sahte kişi gün içinde (10:00–23:30) kendi şehrinde bir mekâna gelir, gecede bir kez
SELECT t.at('2026-10-26 23:45+03');
SELECT private.demo_tick();
SELECT t.eq((SELECT count(*) FROM public.check_ins c JOIN public.venues v ON v.id = c.venue_id
             WHERE c.user_id = t.id('sahte') AND c.cycle_date = '2026-10-26' AND v.city = 'testsehir')::integer, 1,
            'sahte kişi gün içinde kendi şehrinde bir mekâna gelir');
SELECT private.demo_tick();
SELECT t.eq((SELECT count(*) FROM public.check_ins WHERE user_id = t.id('sahte') AND cycle_date = '2026-10-26')::integer, 1,
            'sahte kişi gecede bir kez gelir');

-- Sahte kişinin paylaşımı olduğu gibi yazılır (geçmiş gece, dış bağlantılı fotoğraf)
INSERT INTO public.posts (user_id, check_in_id, venue_id, cycle_date, photo_path, caption, created_at)
SELECT t.id('sahte'), c.id, c.venue_id, '2026-10-20', 'https://example.com/foto.jpg', 'Geçen haftadan', '2026-10-20 22:00+03'
FROM public.check_ins c WHERE c.user_id = t.id('sahte') AND c.cycle_date = '2026-10-26';
SELECT t.eq((SELECT cycle_date FROM public.posts WHERE user_id = t.id('sahte') AND caption = 'Geçen haftadan'), date '2026-10-20',
            'sahte kişinin paylaşımı olduğu gibi yazılır');

-- Yeni hesap sahte kişilerle takipleşmiş başlar; karşılıklı takipleştiği sahte kişiden ilk mesaj gelir
INSERT INTO public.profiles (id, username, display_name) VALUES (t.id('yeni'), 'test.yeni', 'Yeni');
SELECT t.ok(EXISTS (SELECT 1 FROM public.follows WHERE follower_id = t.id('yeni') AND followee_id = t.id('sahte') AND status = 'accepted'),
            'yeni hesap sahte kişiyi takip eder');
SELECT t.ok(EXISTS (SELECT 1 FROM public.follows WHERE follower_id = t.id('sahte') AND followee_id = t.id('yeni') AND status = 'accepted'),
            'sahte kişi yeni hesabı takip eder');
SELECT t.login(t.id('yeni'));
SELECT t.eq((SELECT m.body FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
             WHERE c.kind = 'direct' AND c.requester_id = t.id('sahte')), 'Bu akşam neredesin?',
            'karşılıklı takipleştiği sahte kişiden ilk mesaj gelir');

-- Deneme dünyası kapalıyken hiçbir şey olmaz
RESET ROLE;
UPDATE private.config SET demo_world = false;
SELECT t.at('2026-10-27 23:45+03');
SELECT private.demo_tick();
SELECT t.eq((SELECT count(*) FROM public.check_ins WHERE user_id = t.id('sahte') AND cycle_date = '2026-10-27')::integer, 0,
            'deneme dünyası kapalıyken sahte kişiler gelmez');

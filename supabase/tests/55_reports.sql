-- ── 55 · Ekibe bildir: genel bildirim, kanıt, takip durumu ──────────────────

RESET ROLE;
SELECT t.login(t.id('ayse'));
-- Engellediği biri başka bir hesaptan yazmaya devam ediyor: hedefsiz bildirim, ilgili kişinin adıyla.
INSERT INTO public.reports (target_kind, reason, note, reported_username)
VALUES ('other', 'taciz', 'Engelledim ama başka bir hesaptan yazmaya devam ediyor.', ' @Test.Burak ');
SELECT t.throws($$INSERT INTO public.reports (target_kind, reason) VALUES ('message', 'spam')$$, '23514', 'mesaj bildiriminde hedef zorunlu');
SELECT t.throws($$INSERT INTO public.reports (target_kind, target_id, reason) VALUES ('other', t.id('burak'), 'taciz')$$, '23514', 'genel bildirimin hedefi olmaz');
SELECT t.throws($$INSERT INTO public.reports (target_kind, reason, status) VALUES ('other', 'taciz', 'closed')$$, '42501', 'bildirimin durumunu uygulama seçemez');
SELECT t.throws($$SELECT * FROM public.reports$$, '42501', 'bildirimleri yalnızca ekip okur');
RESET ROLE;
SELECT t.eq((SELECT evidence->>'username' FROM public.reports WHERE target_kind = 'other' AND reporter_id = t.id('ayse')), 'test.burak',
            'adı verilen hesabın o anki profili kanıt olarak saklanır');
SELECT t.eq((SELECT status FROM public.reports WHERE target_kind = 'other' AND reporter_id = t.id('ayse')), 'new', 'bildirim "yeni" durumunda başlar');

-- Bildiren hesabını silse de bildirim ekipte kalır; yalnızca kimin bildirdiği silinir
INSERT INTO t.ids (name, id) VALUES ('eren', '00000000-0000-4000-8000-00000000000e');
INSERT INTO auth.users (id, email) VALUES (t.id('eren'), 'eren@test.invalid');
INSERT INTO public.profiles (id, username, display_name) VALUES (t.id('eren'), 'test.eren', 'Eren');
SELECT t.login(t.id('eren'));
INSERT INTO public.reports (target_kind, target_id, reason) VALUES ('user', t.id('burak'), 'taciz');
SELECT public.delete_account();
RESET ROLE;
SELECT t.eq((SELECT count(*) FROM public.reports WHERE target_kind = 'user' AND target_id = t.id('burak') AND reporter_id IS NULL)::integer, 1,
            'bildiren hesabını silse de bildirim kalır');

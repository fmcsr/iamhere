-- 10 · Engellenenler listesi (22.12.2026)
-- Engellenen kişinin profili iki yönde de gizli (profiles_select); bu yüzden Ayarlar › Engellenenler kimi
-- engellediğini gösteremiyordu. Bu fonksiyon yalnızca çağıranın kendi engellediklerinin adını, kullanıcı adını ve
-- fotoğrafını verir; onu engelleyenler burada görünmez.

CREATE FUNCTION public.blocked_accounts()
RETURNS TABLE (id uuid, username text, display_name text, avatar_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.username::text, p.display_name, p.avatar_path
  FROM public.blocks b
  JOIN public.profiles p ON p.id = b.blocked_id
  WHERE b.blocker_id = auth.uid()
  ORDER BY b.created_at DESC, p.id
$$;

REVOKE EXECUTE ON FUNCTION public.blocked_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.blocked_accounts() TO authenticated;

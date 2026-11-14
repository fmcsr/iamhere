# HERE — Mimari ve Teknoloji Yığını

> Ürün adı **HERE** (K-13). Veritabanı, rol ve servis adlarında hâlâ eski çalışma adı (`anlik_*`) geçiyor; Faz 2'deki şema güncellemesinde `here_*` olarak değiştirilecek.

Konum bazlı, grup aktivitelerine odaklı bir sosyal medya uygulaması. Kullanıcı bulunduğu mekânda (konser alanı, restoran, park…) **yer bildirir** ve isterse fotoğraf ya da yorum paylaşır. Paylaşım ana sayfada görünür, kullanıcı da o mekânda yer bildirmiş kişilerle **mekânın grup sohbetine** katılır. **Gece 04:00'te yalnızca sohbetler sıfırlanır** ([ROTA.md K-16](ROTA.md)): mekân sohbetleri, birebir mesajlar, mesaj istekleri ve sohbetteki planlar kalıcı olarak silinir. Paylaşımlar ve yer bildirimleri kalır. (Ürün modelindeki bu değişikliklerin şemaya etkisi: §14.)

---

## 1. Ürün ilkelerinden teknik kararlara

| İlke | Teknik karşılığı |
|---|---|
| **Gece biter, sohbet biter** (04:00 → 04:00) | Sohbet verisi (mesajlar, üyelikler, istekler, planlar) "gece" (cycle) başına bölümlenir; 04:00'te RLS ile anında görünmez olur, ≤1 dk içinde `DROP` ile diskten silinir. Paylaşımlar ve yer bildirimleri kalıcıdır (K-16, §14) |
| **Sohbet iz bırakmaz, ham konum saklanmaz** | Ham GPS asla saklanmaz · Valkey kalıcılığı kapalı · log ve push'ta içerik yok · cihazdaki sohbet önbelleği de 04:00'te silinir. Yer bildirimleri kalıcı olduğu için (K-16) kimin hangi gece hangi mekânda olduğu saklanır; saklama süresi KVKK için ayrıca belirlenecek |
| **Yakındakini keşfet ama yerini ele verme** | Izgara maskeleme (~250 m / ~1 km) · mesafe yalnızca kova ("< 500 m") · "görmek için görünür ol" |
| **Gerçekten orada olanlar konuşur** | Mekân sohbeti yalnızca o mekânda yer bildirenlere açık; yer bildirimi için mekâna ~300 m yakınlık sunucuda doğrulanır |
| **Anlık kalabilme** | Kalıcı profil; anonim persona yok (ROTA K-04, 24.10.2026): sohbette herkes @kullanıcı adıyla görünür |
| **Güvenli sosyalleşme** | Kalıcı engelleme · şikâyette sınırlı süreli delil kopyası · DM istek/onay akışı · 18+ |
| **Pil ve veri dostu** | Konum yalnızca uygulama açıkken, hareket eşiğiyle · tek WebSocket · istemcide kümeleme |

---

## 2. Önerilen teknoloji yığını

| Katman | Seçim | Neden |
|---|---|---|
| **Mobil** | React Native + **Expo** (TypeScript), expo-router | Tek kod tabanıyla iOS ve Android. `expo-location`, `expo-notifications` ve `expo-secure-store` hazır geliyor. EAS ile derleme ve OTA güncelleme. |
| Harita | `react-native-maps` (Google sağlayıcısı) | Mekân verisi Google Places'tan geldiği için Google kuralı gereği harita da Google olmalı ([ROTA.md K-05](ROTA.md)). Pin kümeleme için `supercluster`. |
| Mekân verisi | Google Places API (New), sunucu üzerinden | Yakındaki mekânlar ve mekân araması; sunucuda hücre bazlı önbellek |
| İstemci durumu | TanStack Query (sunucu verisi) + Zustand (yerel durum) | Önbellek ve yeniden deneme hazır; gereksiz yeniden çizimi önler. |
| Gerçek zamanlı | Socket.IO istemcisi | Otomatik yeniden bağlanma ve oda kavramı hazır. |
| **Backend** | Node.js 22 LTS + **NestJS** (Fastify adaptörü), modüler monolit | Mobil ile aynı dil, paylaşılan tipler. Modül/DI yapısı ekip büyüdüğünde düzeni korur. |
| WebSocket | NestJS Gateway + Socket.IO + Redis adaptörü | API kopyaları arasında mesaj yayını için. |
| Veri erişimi | **Kysely** (tip güvenli SQL) + `kysely-codegen` | PostGIS, RLS ve SQL fonksiyonlarıyla rahat çalışır. Prisma ve Drizzle bölümleme ile PostGIS'te zorlanır. |
| Sözleşmeler | **Zod** şemaları (`packages/contracts`) | Mobil ve API aynı doğrulamayı kullanır. |
| Arka plan işleri | **BullMQ** worker | Medya temizliği, push bildirimi; pg_cron yoksa bakım turu. |
| **Veritabanı** | **PostgreSQL 18 + PostGIS 3.6 + pg_cron** | Coğrafi indeks (GiST) ve KNN, bölümleme, RLS, yerleşik `uuidv7()`. |
| Önbellek / pub-sub | **Valkey 8** (Redis uyumlu), *kalıcılık kapalı* | Fan-out, hız sınırı, kuyruklar. Geçici veri diske yazılmaz. |
| Medya | S3 uyumlu depolama (Cloudflare R2 / AWS S3), ön imzalı URL | Sohbet medyası `c/<gece>/…` öneki sayesinde gece sonunda tek seferde silinir; paylaşım fotoğrafları kalıcıdır (K-16). |
| Push | Expo Push → APNs / FCM | **İçeriksiz** bildirim ("Yeni mesajın var"). |
| Migration | **dbmate** (saf SQL, up/down) | Bölümleme, RLS ve fonksiyonlar en iyi düz SQL'le ifade edilir. |
| Monorepo | pnpm workspaces + Turborepo | Paylaşılan paketler, önbellekli derleme. |
| Gözlemlenebilirlik | OpenTelemetry + Sentry (PII temizleme açık) | Loglarda mesaj içeriği ve koordinat yer almaz. |

**Neden başka bir yol değil?**
- **Firebase/Firestore:** TTL silmesi kesin değil; belgelere göre "genellikle 24 saat içinde" yapılır. 04:00 garantisi verilemez. Coğrafi sorgu desteği zayıf, ayrıca veri yerelliği (KVKK) sorunu var.
- **Supabase:** Şemamız düz PostgreSQL olduğu için Supabase'de de çalışır (PostGIS ve pg_cron mevcut). Fakat maskeleme, sahte konum tespiti, hız sınırı ve moderasyon gibi iş kuralları istemcide ya da RLS'de değil, API katmanında olmalı.
  - **Karar (ROTA K-18, 28.10.2026):** beta Supabase üzerinde kurulur (Postgres + PostGIS + pg_cron, Auth, Storage, Realtime). İş kuralları (yakınlık doğrulama, hız sınırı, moderasyon) SQL fonksiyonlarında ve Edge Functions'ta. NestJS gerekirse sonra; şema düz SQL olduğu için taşınabilir.
  - Şema değişiklikleri depodaki `supabase/migrations` klasöründe sırayla tutulur ve Supabase komut satırı aracıyla (Homebrew ile kurulu) projeye gönderilir; testler `supabase/tests` altında.
- **Flutter:** Güçlü bir alternatif. React Native'i seçme nedenimiz tek dil (TypeScript) ve mobil ile API arasında paylaşılan sözleşmeler.
- **Elixir/Phoenix:** Gerçek zamanlı iletişimde çok güçlü. Ölçek sınırına gelinirse yalnızca realtime katmanı ayrıştırılabilir.

---

## 3. Sistem mimarisi

```mermaid
flowchart LR
  M["📱 Mobil<br/>Expo / React Native"]
  API["API · NestJS<br/>REST + WebSocket gateway<br/>(yatay ölçeklenir, durumsuz)"]
  W["Worker · BullMQ<br/>medya temizliği · push"]
  PG[("PostgreSQL 18<br/>PostGIS · pg_cron<br/>core + ephemeral")]
  VK[("Valkey<br/>pub/sub · hız sınırı · kuyruk<br/>kalıcılık KAPALI")]
  S3[("Object storage<br/>c/&lt;gece&gt;/…")]
  PUSH["APNs / FCM"]

  M -- "HTTPS (REST)" --> API
  M <-- "WebSocket" --> API
  M -- "ön imzalı yükleme" --> S3
  API --> PG
  API <--> VK
  VK <--> W
  W --> PG
  W --> S3
  W --> PUSH
  PG -- "pg_cron: dakikada bir<br/>CALL ephemeral.run_maintenance()" --> PG
```

**Zamanın tek doğruluk kaynağı veritabanıdır.** "Şu an hangi gece?" ve "bu sohbet ne zaman silinecek?" sorularının cevabı her zaman PostgreSQL'den gelir (`current_cycle()`, `cycle_expires_at()`). API sunucularındaki saat kayması 04:00 sınırında tutarsızlık yaratamaz. İstemci geri sayımı, sunucunun döndürdüğü `expires_at` değerine göre yapar.

---

## 4. Klasör yapısı

```
anlik/
├── apps/
│   ├── mobile/                 # Expo (React Native)                          → Adım 5
│   │   ├── app/                #   expo-router: (auth)/, (tabs)/map, (tabs)/chats, chat/[id], profile/
│   │   └── src/
│   │       ├── features/       #   discovery · chat · profile · onboarding · safety
│   │       ├── lib/            #   api · socket · location (pil dostu) · ephemeral-store (04:00 silme)
│   │       └── ui/             #   tasarım sistemi bileşenleri
│   ├── api/                    # NestJS (REST + WS gateway)                   → Adım 2–4
│   │   └── src/
│   │       ├── modules/        #   auth · profiles · discovery · chat · safety · media · cycle
│   │       ├── realtime/       #   socket.io gateway + Redis adaptörü
│   │       └── infra/          #   db (kysely) · valkey · storage · push · logging (PII redaksiyonu)
│   └── worker/                 # BullMQ: medya temizliği, push, (yedek) bakım turu → Adım 6
├── packages/
│   ├── contracts/              # Zod şemaları + tipler (mobil ↔ api ortak)
│   ├── db-types/               # kysely-codegen ile veritabanından üretilen tipler
│   └── config/                 # tsconfig · eslint · prettier
├── db/                         # ✅ Adım 1 (bu teslim)
│   ├── migrations/             #   dbmate SQL migration'ları (şemanın tek kaynağı)
│   └── tests/                  #   zaman yolculuklu SQL testleri + run.sh
├── infra/docker/postgres/      # ✅ PostGIS + pg_cron imajı, rol oluşturma betiği
├── docs/ARCHITECTURE.md        # ✅ bu belge  (ileride: docs/adr/ karar kayıtları)
├── docker-compose.yml          # ✅ yerel PostgreSQL + Valkey
├── package.json · pnpm-workspace.yaml · turbo.json                        → Adım 2
└── README.md                   # ✅
```

---

## 5. Veri modeli

### 5.0 Beta şeması (Supabase, 28.10.2026)

Güncel şema `supabase/migrations` klasöründe ve bugüne kadarki bütün kararları (K-03…K-18, S1–S6) uygular. Uygulama tablolara Supabase API'si üzerinden, oturum açmış kullanıcı olarak erişir; bu yüzden **kim neyi görür ve yazar sorusunun cevabı RLS politikalarındadır**, ayrı bir API sunucusu yok.

| Dosya | Tablolar | Özet |
|---|---|---|
| 01 foundation | `private.config` | Gece hesabı (`current_cycle`, `cycle_ends_at`, `night()`), testler için zaman yolculuğu |
| 02 people | `profiles`, `follows`, `blocks` | Kullanıcı adı kuralları, gizli hesapta takip isteği, iki yönlü engelleme; görünürlük fonksiyonları (`can_see_profile`, `can_see_presence`) |
| 03 venues | `venues`, `venue_accounts`, `saved_venues`, `check_ins` | 300 m doğrulaması (PostGIS), aynı anda tek mekân, canlı sayı (`here_count`), Burada listesi (`venue_people`), yakındaki mekânlar |
| 04 posts | `posts`, `post_tags`, `post_likes` | Yalnızca etkin yer bildirimiyle paylaşım, "Kimlerle?" etiketi kuralı, beğeni |
| 05 chat | `conversations`, `messages`, `plans`, `plan_participants` | Mekân sohbeti (okuma/yazma hakkı yer bildiriminden), istek modeliyle birebir mesaj, planlar, gerçek zamanlı yayın, 04:00 silme |
| 06 safety_storage | `reports` | Kanıtlı şikâyet, fotoğraf depoları (`profiles`, `posts`), hesap silme |
| 07 reports_general | `reports` | "Ekibe bildir": hedefsiz genel bildirim (ör. engellenen kişi başka hesaptan rahatsız ediyor), adı verilen hesabın kanıtı (uygulama 30.10.2026'dan beri ad göndermiyor: ad yazının içinde geçer, ekip kontrol eder; alan kalır); ekip takip durumu (yeni → inceleniyor → kapandı) |
| 08 review_fixes | — | İnceleme düzeltmeleri: konumsuz yer bildirimi reddedilir; "Şu an burada" ayarı anı sayısında, etiketlemede ve etiketin görünmesinde de geçerli; engellenenle birebir sohbet (istek dahil) iki taraftan görünmez, aradaki etiketler kalkar; istekte şemasız bağlantı da yakalanır, sınır yalnızca istekleri sayar; engellenenin planı görünmez; bildirim, bildiren hesabını silse de kalır, incelenen paylaşımın fotoğrafı silinemez; boşluktan ibaret metin kabul edilmez |
| 09 demo_world | `venues.city`, `private.demo_users`, `private.demo_pool` | Yer bildirme yarıçapı varsayılan 30 m (açık alanlar 100 m, mekân başına); mekânın şehri; deneme dünyası: sahte kişiler her gün 10:00–23:30 arasında kendi şehirlerinde bir mekâna gelir, yazar, paylaşır, beğenir, plan kurar (her 15 dakikada `private.demo_tick`); yeni hesap sahte kişilerle takipleşmiş başlar. Veriyi `supabase/demo/run.sh` yazar (beş şehirde 44 parodi mekân, 38 sahte kişi) |

- **Yer bildirimi, mesaj isteği ve hesap silme** yalnızca fonksiyonla yapılır (`check_in`, `start_direct`, `delete_account`…); bu tablolara uygulama doğrudan yazamaz.
- **04:00:** RLS eski geceyi saat 04:00:00'te anında gizler; `pg_cron` her dakika süresi dolan sohbetleri `DELETE` ile siler (mesajlar ve planlar onlarla gider). Beta hacminde bölümlemeye (§6.2) gerek yok; trafik büyüyünce aynı tablolara bölümleme eklenebilir, uygulama değişmez.
- **Testler:** `supabase/tests/run.sh` bütün kuralları bağlı projede tek bir işlemde dener ve sonunda geri alır; projede test verisi kalmaz. `--migrations` ile şema yüklenmeden önce de denenir.
- **Supabase denetimi** (`supabase db advisors`): "giriş yapan kullanıcı bu yetkili fonksiyonu çağırabilir" uyarıları bilinçlidir. Yer bildirimi, mesaj isteği, sayılar ve hesap silme bu fonksiyonlarla yapılır; her biri işlemi yapanı `auth.uid()` ile kendisi doğrular. `venue_accounts` tablosunun politikasız olması da bilinçlidir (K-12).
- `db/` klasöründeki ilk model ve testleri başvuru için duruyor; aşağıdaki §5 ve §6 o modeli anlatır.

### 5.0.1 Uygulamanın bağlantısı (09.11.2026)

- **Giriş:** her telefon kendi hesabıyla, şifresiz (Supabase anonim giriş; 09.11.2026'da açıldı). Hesap açılınca `welcome/profile` ad ve kullanıcı adını sorar; profil açılınca deneme dünyasındaki sahte kişilerle takipleşmiş başlanır. Apple ve telefon doğrulaması ileride aynı hesaba bağlanır. Çıkış yapan bu hesaba bir daha giremez.
- **Okuma:** `src/data/db.ts` her şeyi tek seferde okur (profiller, mekânlar, takipler, engeller, son 90 günün yer bildirimleri, son 300 paylaşım, kaydedilenler, bu gecenin sohbetleri, mesajlar, planlar). Neyin görüneceğini veritabanının kuralları (RLS) süzer; uygulama yalnızca gösterir. Dakikada bir, gece 04:00'te ve her yazmadan sonra yeniden okunur; mesaj, plan ve katılımlar Realtime ile anında gelir.
- **Kimlikler:** veritabanında UUID; uygulamada kendi hesabın her yerde `me`. Sohbetler `c-<mekân>` ve `c-<kişi>`; birebir sohbet ilk mesajla (`start_direct`) açılır.
- **Konum:** telefonun gerçek konumu (expo-location, uygulama açıkken); yer bildirme mekânın yarıçapı içinde (30 m, açık alanlarda 100 m). Konum yoksa mekânlar yine listelenir ve aranır, yer bildirilemez; "Şu an canlı", "Bu gece" ve grup sohbetleri İstanbul'u gösterir.
- **Fotoğraflar:** paylaşım fotoğrafı `posts` deposuna (`<kişi>/…`), profil fotoğrafı `profiles` deposuna yüklenir; gizli depodaki fotoğraflar bir saatlik adresle gösterilir. Sahte kişilerin fotoğrafları dış bağlantı (Unsplash, randomuser).
- **Telefonda kalanlar:** görünüm, dil, tasarım denemesi, okunan sohbetler, sessize alınanlar.
- **Ayarlar:** `apps/mobile/.env` (depoya girmez; örnek `.env.example`): proje adresi ve herkese açık anahtar.
- **Canlı projenin ayarları:** repodaki `supabase/config.toml` yerel geliştirme değerleri taşır (ör. site adresi 127.0.0.1, e-posta onayı kapalı), canlıya gönderilmez. Tek bir ayar değişecekse yalnızca o anahtarı içeren ayrı bir `config.toml` ile önce `supabase config diff --workdir <klasör>`, sonra `config push --workdir <klasör>`; yazılmayan ayarlara dokunulmaz.

### 5.1 İlk model (`db/`)

İki şema var ve sınırı nettir: **`core` asla sohbet içeriği veya konum tutmaz; `ephemeral` asla 04:00'ü geçmez.** Aşağıdaki tablo ilk ürün modeline göre yazılan şemayı anlatır; K-16 gereği paylaşımlar ve yer bildirimleri `ephemeral`'a değil kalıcı tablolara eklenecek (§14).

| Şema | Tablo | İçerik | Yaşam süresi |
|---|---|---|---|
| `core` | `users` | hesap, durum, son aktiflik (**gün** hassasiyetinde) | kalıcı |
| | `auth_identities` | telefon (**HMAC**, düz metin değil) / Apple / Google kimliği | kalıcı |
| | `devices` | push token, refresh token **hash**'i | kalıcı |
| | `profiles` | ad, biyografi, doğum tarihi, cinsiyet, fotoğraflar, ilgi alanları, diller + gizlilik ayarları (`discoverable`, `default_anonymous`, `location_precision`, `show_age`) | kalıcı |
| | `blocks` | engellemeler (gece bitince taciz geri dönmesin) | kalıcı |
| | `reports` | şikâyet meta verisi | kalıcı |
| | `report_evidence` | şikâyet anında kopyalanan mesaj + bağlam | **90 gün** |
| `ephemeral` | `personas` | gecelik anonim kimlik ("Uykusuz Baykuş 42") | **gece sonu** |
| | `presence` | **maskeli** konum pini + durum metni | gece sonu; 30 dk güncellenmezse daha önce |
| | `conversations` | oda (maskeli pin + yarıçap) veya DM (istek → kabul) | gece sonu |
| | `conversation_members` | üyelik, okundu imleci, anonim mi | gece sonu |
| | `messages` | metin, görsel, konum, sistem mesajları | gece sonu |
| | `config`, `cycle_tables`, `purge_log` | 04:00 motorunun ayarı, kaydı ve silme denetim günlüğü (içeriksiz) | — |

Şemaya gömülü bütünlük kuralları (testlerle doğrulanır):
- Geçici tablolardaki tüm anahtarlar ve FK'ler `cycle_date` içerir. Bu sayede **bir mesaj yalnızca aynı gecenin sohbetine yazılabilir**; 04:00'ten sonra eski sohbete yazma isteği FK tarafından reddedilir.
- `messages → conversation_members` FK'si: **yalnızca üyeler yazabilir.**
- `(cycle_date, persona_id, user_id)` FK'si: **kimse başkasının anonim kimliğiyle görünemez.**
- `(cycle_date, dm_low, dm_high)` benzersiz: aynı gece aynı iki kişi arasında tek DM olabilir.
- `client_msg_id` benzersiz: istemci aynı mesajı tekrar gönderirse çift kayıt oluşmaz.
- Kimlikler `uuidv7()`: zamana göre sıralıdır, imleçli sayfalama doğrudan `id` ile yapılır.

---

## 6. 04:00 silme mantığı (TTL)

### 6.1 Döngü ("gece") tanımı
`cycle_of(t) = (t'nin yerel saati − 04:00) tarihi`. Örnekler: 17 Ekim 03:59 → `2026-10-16` gecesi; 17 Ekim 04:00 → `2026-10-17` gecesi. Saat dilimi ve başlangıç saati `ephemeral.config` tablosunda tutulur (varsayılan `Europe/Istanbul`, `04:00`). Hesap yerel duvar saatiyle yapıldığından yaz saati uygulayan bölgelerde gece 23 veya 25 saat sürebilir; sınır yine yerel 04:00 olur. Bu davranış testlerde Berlin için doğrulanmıştır.

### 6.2 Neden satır bazlı TTL değil de bölümleme?
Bu üründe bir gecenin **bütün** sohbet verisi **aynı anda** ölür (paylaşımlar ve yer bildirimleri K-16'dan beri kalıcı, §14). Saat 04:00'te milyonlarca satırı `DELETE` ile silmek dakikalar sürer, büyük WAL yükü üretir, tablo şişer ve VACUUM baskısı oluşur. Silinen satırlar da bir süre veri sayfalarında kalır. Bunun yerine her tablo `cycle_date` ile **gece başına bir bölüme** ayrılır ve silme işlemi `DETACH` + `DROP` olur. Bu milisaniyeler sürer, bloat oluşmaz ve tablo dosyası diskten kalkar.

### 6.3 Katmanlar

```
   16 Eki 04:00                             17 Eki 04:00:00              ~04:01
   ├──────────── gece "2026-10-16" ──────────────┤
   │ okuma/yazma → *_c20261016                    │ ① RLS: eski gece anında   │ ② run_maintenance():
   │ önceden açık: c20261017 · c20261018 · …19    │    görünmez + yazılamaz    │    DETACH + DROP
   │                                              │    yeni yazmalar → …1017   │    purge_log'a kayıt
```

1. **Görünürlük (anında):** Beş geçici tablonun hepsinde RLS politikası `cycle_date = (SELECT current_cycle())` koşulunu uygular. Saat 04:00:00 olduğunda eski gece, fiziksel silme beklenmeden uygulama rolü için **görünmez ve yazılamaz** hale gelir. `(SELECT …)` sarmalı fonksiyonun sorgu başına bir kez çalışmasını sağlar ve çalışma zamanında bölüm budamayı etkinleştirir. Testler yalnızca bu gecenin bölümünün tarandığını doğrular.
2. **Fiziksel silme (≤ 1 dk):** pg_cron her dakika `CALL ephemeral.run_maintenance()` çalıştırır. Bu tur:
   - bu gecenin ve sonraki **3 gecenin** bölümlerini önceden açar; böylece 04:00'teki ilk yazma asla "bölüm yok" hatası almaz,
   - süresi dolan bölümleri önce çocuk, sonra ebeveyn sırasıyla `DETACH` + `DROP` eder (FK ile referans verilen bölüm doğrudan DROP edilemez; bu test edildi),
   - 30 dakikadır güncellenmeyen konum pinlerini siler,
   - süresi dolan şikâyet delillerini siler.

   Her adım ayrı transaction'da ve 2 sn `lock_timeout` ile çalışır. Uzun bir sorgu kilidi tutuyorsa tur trafiği bekletmez; bir sonraki dakikada yeniden dener.
   Zamanlama "her gün 04:00'te çalış" değil, "**her dakika, süresi dolanı temizle**" mantığındadır. Saat dilimi hatasına açık değildir; kaçan turları (ör. birkaç günlük kesinti) ilk turda telafi eder. Bu da test edildi.
3. **Diğer depolar** (sonraki adımlarda uygulanacak):
   | Nerede | Nasıl silinir |
   |---|---|
   | Valkey | Gece verisi taşıyan her anahtar `EXPIREAT = cycle_expires_at` ile yazılır; kalıcılık (RDB/AOF) kapalı |
   | Medya | Anahtarlar `c/<gece>/<sohbet>/<uuid>`. Worker bitmiş gecelerin önekini toplu siler. Yedek olarak 2 günlük bucket yaşam döngüsü kuralı tanımlanır. |
   | Cihaz | Mesaj önbelleği yalnızca bellekte veya şifreli MMKV'de tutulur. `expires_at` geldiğinde ya da uygulama öne geldiğinde süre dolmuşsa silinir. |
   | Push | Bildirimde içerik taşınmaz; içerik uygulama açılınca API'den çekilir |
   | Loglar | Mesaj içeriği ve koordinat loglanmaz; sorgular her zaman **parametreli** yapılır (`log_statement = none`, `log_parameter_max_length_on_error = 0`). SQL fonksiyonlarının hata mesajlarında da koordinat yoktur. |
   | Yedekler | PITR/WAL yedekleri silinen veriyi saklama süresi boyunca tutar → geçici veriyi taşıyan kümede saklama ≤ 48 saat olmalı, ya da *kripto-imha* kullanılmalı (bkz. §11) |

### 6.4 Bilinçli istisnalar (gizlilik politikasında yazılmalı)
- **Şikâyet delili:** Şikâyet edilen mesaj ve öncesindeki 20 mesaj, şikâyet anında `core.report_evidence` tablosuna kopyalanır ve **90 gün** sonra silinir. Görsel mesajların dosyaları worker tarafından moderasyon kovasına kopyalanmalıdır. App Store ve Google Play, kullanıcı içerikli uygulamalarda şikâyet ve engelleme mekanizması şart koşar.
- **`purge_log`:** "Hangi gece, hangi tablo, yaklaşık kaç satır ve kaç bayt silindi" bilgisini tutar. İçerik veya kullanıcı bilgisi yoktur ve silmenin yapıldığını kanıtlar.
- **Yasal trafik kaydı:** 5651 sayılı Kanun yer sağlayıcılara trafik bilgisi (IP, zaman damgası; içerik değil) saklama yükümlülüğü getirir. Bu yükümlülük "iz bırakmama" vaadiyle gerilim yaratır. **Kapsamı hukuk danışmanıyla netleştirilmelidir.**

---

## 7. Konum gizliliği

- **Izgara maskeleme:** Sunucu ham koordinatı alır, `snap_to_cell()` ile ~250 m (`near`) veya ~1 km (`area`) hücrenin **merkezine** yuvarlar ve **yalnızca merkezi** saklar. Rastgele gürültü (jitter) kullanılmaz: aynı kişiyi tekrar tekrar sorgulayan biri gürültünün ortalamasını alarak gerçek konuma yaklaşabilir. Izgarada aynı hücredeki herkes aynı noktaya düşer.
- **Tek yazma kapısı:** Uygulama rolünün `presence` tablosuna INSERT veya UPDATE yetkisi yoktur; konum yalnızca `upsert_presence()` ile yazılır. Oda pinleri için de durum aynıdır (`create_room()`). Bir API hatası ham konumu diske yazamaz.
- **Mesafe kovaları:** İstemciye "< 500 m / < 1 km / < 2 km / < 5 km" döner, asla ham metre dönmez. Ham mesafe döndüren uygulamalarda saldırgan kendi konumunu üç noktaya taşıyıp ölçerek (*trilateration*) hedefi metre hassasiyetinde bulabilmiştir. Kova, iki tarafın hücresinden daha hassas olamaz. Aynı kova içindeki sıralama da gece boyunca sabit, sözde-rastgele bir düzendir; böylece sıra gerçek mesafeyi sızdırmaz.
- **Karşılıklılık:** Konum pini olmayan kullanıcı kimseyi göremez ("görmek için görünür ol"). Bu kural görünmez gözetlemeyi engeller.
- **Anonim persona:** Gece başına bir takma ad ve avatar tohumu. Keşif sonuçlarında anonim kişinin `user_id`, isim, yaş ve fotoğraf bilgisi **dönmez**. Eşleme yalnızca sunucuda tutulur (engelleme ve moderasyon için) ve gece sonunda silinir. Böylece günler arasında bağ kurulamaz.
- **API katmanında yapılacaklar (Adım 3):** hız kontrolü (önceki pine göre fiziksel olarak imkânsız hareket, ör. > 300 km/sa, reddedilir ve işaretlenir) · konum güncelleme sıklığı sınırı (probing'i yavaşlatır) · iOS'ta yalnızca "Uygulamayı Kullanırken" izni, **arka plan konumu yok**.

## 8. Pil ve ağ optimizasyonu

- Konum yalnızca uygulama ön plandayken ve keşif/harita ekranı açıkken alınır. Uygulama arka plana geçince izleme durur, WebSocket kapanır, bildirimler push ile gelir.
- `watchPositionAsync({ accuracy: Balanced, distanceInterval: ~150 m, timeInterval: ~60 sn })`. Hücre zaten ~250 m olduğu için GPS hassasiyetine gerek yoktur; Wi-Fi ve baz istasyonu verisi yeterlidir, GPS çipi daha az uyanır.
- Sunucuya istek **yalnızca hücre değiştiğinde** ya da 5 dakikada bir canlılık sinyali olarak gönderilir. Aynı hücrede kalan güncellemeler veritabanında ucuz HOT update olur.
- Tek WebSocket bağlantısı kullanılır. Sonuçlar en fazla 100 kayıtla sınırlıdır ve kümeleme istemcide yapılır. Görseller istemcide sıkıştırılıp (~1280 px) doğrudan S3'e yüklenir.

## 9. Gerçek zamanlı mesaj akışı

```mermaid
sequenceDiagram
  participant A as Mobil (gönderen)
  participant G as API · WS gateway
  participant P as PostgreSQL
  participant V as Valkey
  participant B as Mobil (alıcılar)
  A->>G: message:send {conversationId, clientMsgId, body}
  G->>G: yetki (üye mi? engel? DM kabul edildi mi?) · hız sınırı · içerik filtresi
  G->>P: INSERT … ON CONFLICT DO NOTHING (idempotent)
  G->>V: PUBLISH conv:<id>
  V-->>G: (tüm API kopyalarına)
  G-->>B: message:new
  G-->>A: ack {id, expires_at}
  Note over G,B: Çevrimdışı üyeler → BullMQ → içeriksiz push<br/>Yeniden bağlanınca: GET /conversations/:id/messages?after=<uuidv7>
```

## 10. Güvenlik, uyum ve moderasyon

- **Veritabanı:** API, tabloların sahibi olmayan `anlik_app` grubundaki bir rolle bağlanır; RLS bu nedenle API'ye de uygulanır. Bölümlere doğrudan yetki yoktur. `SECURITY DEFINER` fonksiyonların `search_path` değeri sabittir. Core ve ephemeral şemalarındaki hiçbir fonksiyon PUBLIC'e açık değildir. Bu kuralların tamamı testlerle korunur.
- **Kimlik:** Telefon numarası HMAC-SHA256 (pepper) ile, refresh token ise hash olarak saklanır. Access token kısa ömürlüdür, refresh token döndürülerek yenilenir.
- **Platform kuralları:** 18+ (yaş beyanı ve mağaza derecelendirmesi). Kullanıcı içerikli uygulamalarda şikâyet, engelleme, filtre ve hızlı müdahale zorunludur. DM **istek → kabul** akışıyla açılır (`pending → active`).
- **KVKK:** Konum kişisel veridir. Açık rıza ve aydınlatma metni gerekir, veri minimizasyonu uygulanır (ham GPS yok, gün hassasiyetinde aktiflik). Sunucu bölgesi seçiminde yurt dışına aktarım kuralları dikkate alınmalıdır. **Hukuk danışmanıyla doğrulanmalı.**

## 11. Ölçeklenme yolu

| İhtiyaç doğunca | Hamle |
|---|---|
| Konum yazma yükü artarsa | Sıcak konum verisi Valkey GEO'ya taşınır (`GEOSEARCH`); PostgreSQL kaynak olarak kalır |
| Keşif okumaları artarsa | Okuma replikaları; keşif fonksiyonları replikada çalışır |
| Yurt dışı / çoklu saat dilimi | Bölge başına ayrı veritabanı "hücresi" (her biri kendi `cycle_tz` değeriyle). Veri yerelliği için de doğru tercih. |
| Bölüm düşürmede kilit beklemesi | Worker'dan `DETACH PARTITION … CONCURRENTLY` |
| Yedeklerde bile okunamazlık | **Kripto-imha:** mesaj gövdeleri gecelik anahtarla şifrelenir, gece sonunda anahtar yok edilir |
| DM gizliliği | Uçtan uca şifreleme değerlendirilebilir; moderasyonla dengesi ayrıca ele alınmalı |

## 12. Yol haritası

1. ✅ **Veritabanı şeması + 04:00 TTL motoru + testler**
2. 🔄 **Ürün kararları ve arayüz:** ürün rotası ve açık kararlar [ROTA.md](ROTA.md) dosyasında; arayüz Mobbin referanslarıyla yeniden tasarlanacak
3. ✅ **Şemayı yeni ürün modeline uyarlama** (§5.0, §14): Supabase'te kurulu (28.10.2026)
4. Monorepo iskeleti + API (NestJS) + kimlik doğrulama (telefon OTP / Apple / Google) + profil
5. Yer bildirimi ve keşif uç noktaları (yakınlık doğrulama, hız kontrolü)
6. Mekân sohbeti: WS gateway, Valkey pub/sub, planlar, medya yükleme
7. Mobil (Expo): seçilen tasarımın uygulanması, 04:00 geri sayımı ve cihazda silme
8. Worker (medya temizliği, push) + moderasyon paneli + gözlemlenebilirlik
9. Yük testi, güvenlik incelemesi, mağaza hazırlığı

## 13. Netleştirilmesi gereken ürün kararları

> Bu liste ilk taslaktan kaldı; ürün kararları artık [ROTA.md](ROTA.md) §6 ve §13'te. Her maddenin sonunda güncel durumu var.

- **Saat dilimi:** Lansmanın Türkiye'de (`Europe/Istanbul`, tek dilim) yapılacağı varsayıldı. → ✅ Karar (ROTA K-10, 28.10.2026): tek dilim, `Europe/Istanbul`.
- **Gece sonu sınırı:** 03:59'da başlayan bir sohbet 1 dakika sonra silinir. Bu, "04:00'te sohbetler sıfırlanır" kuralının (ROTA K-16) doğal sonucudur; paylaşımlar ve yer bildirimleri bundan etkilenmez. Uygulama 03:30'dan sonra bir uyarı gösterebilir. → ✅ Karar (ROTA K-10, 28.10.2026): 04:00 sabit; 03:30'dan sonra sohbette "30 dk sonra sıfırlanıyor" uyarısı.
- **Anonimlik kapsamı:** Şu an gece başına tek persona var. Sohbet başına ayrı persona daha anonimdir ama gece içinde tutarlılık kaybolur. → ✅ Karar (ROTA K-04, 24.10.2026): anonim mod yok, sohbette @kullanıcı adı. Gecelik persona ve üyelik/mesajdaki `persona_id` Faz 2'de kaldırılır.
- **Yaş sınırı:** 18+ varsayıldı. → MVP için geçici karar: 18+ (ROTA K-01).
- **Ana sayfa yaklaşımı:** akış, harita veya mekân kartları (bkz. [ROTA.md §7](ROTA.md)). → Karar: mekân odaklı bölümler, altında iki sekmeli paylaşım akışı (ROTA K-14, TASARIM T-20).
- **"Burada" süresi:** Yer bildirimi ne kadar süre "burada" sayılır? Örneğin 3 saat ya da başka bir yerde bildirene kadar. "342 kişi burada" sayacı buna dayanır. → ✅ Karar (ROTA K-06, 28.10.2026): başka yerde yer bildirene kadar (en geç 04:00) orada sayılırsın; canlı sayı yalnızca son 3 saatte yer bildirenleri ve "Hâlâ buradayım" diyenleri sayar.
- **Yer bildirimi yarıçapı:** 300 m varsayıldı. → Karar: 300 m (ROTA K-17).
- **Sosyal bağ:** Arkadaş veya takip sistemi olacak mı? → Karar: tek yönlü takip (ROTA K-03).
- **Birebir mesajlaşma:** DM kalacak mı, yoksa yalnızca grup sohbeti mi olacak? → Karar: istek modeliyle mesajlaşma var (ROTA K-08).

## 14. Ürün güncellemesi: yer bildirimi ve mekân sohbeti

Ürünün odağı tanışmadan **grup aktivitelerine** kaydı. Ardından K-16 (17.10.2026) ile 04:00'te yalnızca sohbetlerin sıfırlanmasına karar verildi; paylaşımlar ve yer bildirimleri kalıcı. Arayüz taslağı bu modele göre çizildi; şemadaki karşılıkları backend adımında (Faz 2) eklenecek:

| Yeni kavram | Şemadaki karşılığı (planlanan) | Yaşam süresi |
|---|---|---|
| Mekân (konser alanı, restoran, park…) | `core.venues`: ad, kategori, konum, yer bildirimi yarıçapı | kalıcı (herkese açık yer) |
| Yer bildirimi | `core.check_ins`: kullanıcı, mekân, gece (anonim yer bildirimi yok: ROTA K-04). Yakınlık (300 m, K-17) sunucuda doğrulanır, ham konum saklanmaz. Profildeki "anı" sayısı ve anı takvimi buradan gelir (T-22). | **kalıcı** (K-16) |
| Paylaşım (fotoğraf + kısa yazı) | `core.posts` (yazı en fazla 150 harf) + `post_tags` (yalnızca o gece aynı mekânda yer bildirmiş karşılıklı takipleşenler; etiketlenen kaldırabilir) + `post_reactions` (beğeni). `post_comments` betadan sonra: yalnızca takipçiler yazar, paylaşan kapatabilir (ROTA §14 S3). Kişi kendi paylaşımını siler. Kimin göreceği hesabın gizliliğinden gelir (paylaşım başına kitle yok, ROTA §14 S2) | **kalıcı** (K-16) |
| Mekân sohbeti | `conversations.kind = 'venue'` (mekân başına gecede tek). Üyelik yer bildirimiyle açılır. Kalabalık mekânlar ileride alt sohbetlere bölünebilsin diye `section` alanı baştan var; betada her mekânın tek bölümü olur (ROTA K-07). | gece sonu |
| Mekân hesabı | `core.venue_accounts`: bir işletmenin kendi mekân sayfasını yönettiği hesap. Şemada baştan var, betada kullanılmaz ve arayüzü yok (ROTA K-12). | kalıcı |
| Plan (grup aktivitesi) | `ephemeral.plans` + `plan_participants`. Başlangıç saati 04:00'ü geçemez. | gece sonu |

- Mevcut maskeleme, RLS ve 04:00 bölüm düşürme mekanizması yeni gecelik tablolara (sohbet, plan) aynen uygulanır: her tablo `cycle_tables`'a kaydedilir ve RLS politikası alır. Kalıcı tablolar (yer bildirimi, paylaşım) bu motora girmez; paylaşımlar için saklama süresi (KVKK) ayrıca belirlenecek (ROTA K-16).
- K-16'dan sonra kalıcı tablolar kişinin hangi gece hangi mekânda yer bildirdiğini de tutar (ham konum yine yok); §5'teki "`core` konum tutmaz" sınırı yeni şemada "ham konum tutmaz" olur. Kimin göreceği (ROTA §14 S4, 24.10.2026): geçmiş geceler profili görebilene (hesabın gizliliği), bu gecenin yer bildirimi kişinin "Şu an burada kimler görsün" ayarına göre; ikisi tek bir görünürlük fonksiyonunda.
- Mekânlar herkese açık yerler olduğu için mekân konumu tam gösterilir. **Kişilerin** konumu ise yine gösterilmez: bir kişinin nerede olduğu yalnızca kendi yer bildirimiyle görünür. Anonim yer bildirimi yok (ROTA K-04, 24.10.2026); sohbette herkes @kullanıcı adıyla görünür.
- **Tek etkin yer bildirimi (ROTA K-06, 24.10.2026):** kişinin bir gecede aynı anda tek etkin yer bildirimi olur; yenisi öncekini kapatır (kayıt kalıcı kalır, K-16). Önceki mekânın sohbet üyeliği 04:00'e kadar salt okunur olur; 300 m içinde yeniden yer bildirince yazma hakkı geri gelir. Sohbete yazma hakkı fiziksel yakınlığa değil, o gecenin etkin yer bildirimine bağlıdır.
- "Yakındaki kişiler" listesi yok (K-02); keşif kişiler yerine mekânlar üzerinden yapılır. Birebir mesajlaşma istek modeliyle var (K-08); mesajlar da 04:00'te sıfırlanır.

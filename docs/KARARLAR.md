# Mimari ve kapsam kararları

PRD v1.0 ana referanstır. Aşağıdakiler PRD'den bilinçli sapmalardır ve ilk kodlama oturumunda alınmıştır.

## KARAR-001: Teknoloji
- **TypeScript** (backend + web). Go/Rust değerlendirildi: Go dağıtım açısından cazip, ancak geliştirme
  ortamında doğrulanabilirlik ve tek dil avantajı nedeniyle TypeScript seçildi. Rust önerilmedi.
- **Fastify** (NestJS yerine): tek kişilik/küçük ürün için daha az şablon kod. Modül sınırları klasör + servis katmanıyla korunur.
- **Düz SQL migration + `pg`** (Prisma yerine): çakışma kısıtı zaten elle SQL gerektiriyor; ek motor/araç bağımlılığı yok.
- **PostgreSQL** zorunlu: çakışma koruması `EXCLUDE USING gist` ile veritabanı seviyesinde.

## KARAR-002: Kapsam sadeleştirmeleri
- `Role`/`UserRole` yerine `users.role` (`admin | user`).
- `Floor` tablosu yok; kat bilgisi `rooms.floor_label`.
- Aylık takvim görünümü MVP dışı (günlük + haftalık).
- Çalışma saatleri / kapalı günler MVP dışı; oda aktif/pasif ve `room_closures` (bakım) kalır.
- Kapı ekranı canlı güncellemesi: önce periyodik yoklama (polling), gerekirse SSE. WebSocket gateway yok.
- Maksimum rezervasyon süresi: `organizations.max_booking_minutes` (NULL = sınırsız); arayüzü sonra.

## KARAR-003: PRD'ye eklenenler
- Kapı ekranı için oda bazlı panel anahtarı (token) — panel adresi herkese açık olmamalı.
- Devam eden toplantıyı "erken bitir" (geçmişe rezervasyon yasağı nedeniyle yalnızca bitiş saati değiştirilebilir).
- "Şimdi boş odalar" / saat aralığına göre oda arama.
- İlk açılışta `.env` ile tanımlanan yönetici hesabı; parola sıfırlamayı yönetici yapar.
- Çerez tabanlı (httpOnly) oturum.
- Arayüzde saatler 24 saatlik alanla serbest girilir (çeyrek saat önerileri); ızgarada sürükleme 15 dakikaya yuvarlanır.

## KARAR-004: Güvenlik ve kimlik doğrulama (Aşama 2)
- **Oturum:** rastgele 256 bit belirteç; httpOnly + SameSite=Lax çerez (`COOKIE_SECURE=true` ile HTTPS'e kilitlenir).
  Veritabanında yalnızca SHA-256 özeti tutulur. Süre sabittir (varsayılan 7 gün, `SESSION_TTL_HOURS`); kayan süre yok.
  Parola değişince diğer oturumlar, kullanıcı pasifleşince/sıfırlanınca tüm oturumları kapanır.
- **Parola:** Node yerleşik `scrypt` (N=2^15, r=8, p=3; OWASP önerisi), parametreler özetin içinde saklanır. Ek bağımlılık yok.
  Asgari 8 karakter. Yönetici sıfırlaması geçici parola üretir ve ilk girişte değişim zorunludur (`must_change_password`).
- **Giriş denemesi sınırı (bellek içi, tek süreç):** 15 dk içinde aynı IP+hesap 5, aynı hesap (IP'den bağımsız) 20,
  aynı IP 50 başarısız deneme. Hesap bazlı sınır, sahte `X-Forwarded-For` ile atlatmayı engeller; bedeli saldırganın
  bir hesabı geçici (≤15 dk) kilitleyebilmesidir. Kullanıcı yok / yanlış parola / pasif hesap aynı yanıtı ve benzer süreyi verir.
- **CSRF:** SameSite=Lax + durum değiştiren isteklerde `Origin` ana makineyle eşleşmeli + yalnızca `application/json`
  kabul (form ve `text/plain` 415). Gövde sınırı 64 KiB.
- **Yetki:** her uçta backend kontrolü (`guards.auth` / `guards.admin`); arayüz kontrolü güvence sayılmaz.
  Tüm sorgular kullanıcının kurumuyla sınırlıdır (başka kurum verisi 404). Sistemde her zaman en az bir etkin yönetici kalır
  (yönetici kendini pasifleştiremez; eş zamanlı karşılıklı düşürme kilitle engellenir).
- **İşlem kaydı:** yönetim işlemleri, girişler ve başarısız girişler (kayıtsız kullanıcı adları dahil) aynı transaction içinde
  yazılır; parola ve özetleri asla kayda girmez.
- **Ters vekil:** `TRUST_PROXY` güvenli biçimlerle yapılandırılır (KARAR-012): `false`, vekil sayısı ya da vekil IP/CIDR listesi. Vekil yokken açık bırakılmamalıdır; aksi halde istemci IP'si taklit edilebilir.

## KARAR-005: Türkçe metin davranışı
- Bina/oda adı tekilliği ve sıralama ICU harmanlamasıyla yapılır (`tr_ci`, `tr_sort`; migration 003):
  `I = ı`, `İ = i`, `i ≠ ı`; "Oda 2" "Oda 10"dan önce gelir. `lower()` Türkçe için yanlış sonuç verdiği için kullanılmaz.
  Kurulum gereksinimi: PostgreSQL ICU desteğiyle derlenmiş olmalı (resmi `postgres` imajları ve Ubuntu paketleri destekler).
- Kullanıcı adları ASCII ile sınırlıdır (harf, rakam, `.`, `_`, `-`) ve büyük/küçük harf duyarsız tekildir.

## KARAR-006: Oda kapatma ve rezervasyon ilişkisi
- Kapatma (bakım) aralığında aktif rezervasyon varsa kapatma 409 ile reddedilir ve çakışanlar listelenir; yönetici önce
  rezervasyonları iptal eder (iptal uçları Aşama 3'te). Süresiz kapatma için de aynı kural geçerlidir.
- **Aşama 3 için not:** rezervasyon oluştururken oda satırı `FOR SHARE` ile kilitlenmeli (kapatma `FOR UPDATE` kullanır);
  böylece "kapatma ile rezervasyon aynı anda" yarışı kapanır.

## KARAR-007: Rezervasyon kuralları (Aşama 3)
- **Çakışma koruması veritabanındadır** (`EXCLUDE USING gist`, yarı açık `[)` aralık: 10:00'da biten ile 10:00'da başlayan çakışmaz).
  Uygulama yalnızca ihlali anlaşılır bir 409'a çevirir (`ROOM_UNAVAILABLE`, çakışan kayıtların başlık/sahibiyle). Kontrol-sonra-yaz yok.
- **Kilit sırası:** rezervasyon yazan işlemler oda satırını `FOR SHARE`, oda kapatma `FOR UPDATE` ile kilitler; böylece
  "rezervasyon ile kapatma aynı anda" yarışı kapanır (20 tekrarlı testle doğrulandı).
- **Zaman:** tüm değerler UTC saklanır; girişte saniye/milisaniye atılır (dakika duyarlığı). Saat dilimi ofseti zorunludur.
- **Geçmiş: geçmişe rezervasyon yapılamaz.** Yeni/değişen başlangıç, içinde bulunulan dakikadan önce olamaz (10:07:23'te 10:07 seçilebilir, 10:06 seçilemez; tolerans yok). **2 yıldan** ileri tarih ve **7 günden** uzun süre
  teknik olarak reddedilir; kurum ayarı (`max_booking_minutes`) daha sıkı olabilir. Katılımcı sayısı oda kapasitesini aşamaz.
- **Durumlar:** `upcoming | ongoing | ended | cancelled` (sunucu hesaplar). İzinler (`canEdit/canCancel/canEnd`) yanıtta gelir.
  - Gelecek: düzenlenebilir (oda, saat, başlık…), iptal edilebilir.
  - Devam eden: yalnızca **bitiş**, başlık, açıklama, katılımcı sayısı değişir; başlangıç/oda sabit. İptal edilemez → **erken bitir**.
  - Bitmiş ve iptal edilmiş: **değişmez** (yönetici dahil; işlem kaydı bütünlüğü için).
- **Erken bitir:** bitiş, geçerli dakikaya (aşağı) yuvarlanır; oda o dakikadan itibaren yeniden alınabilir.
- **Yetki:** oluşturma herkes; düzenleme/iptal/bitirme sahibi veya yönetici. Yönetici adına rezervasyon oluşturamaz (MVP).
- **Gizlilik:** başlık ve sahip adı tüm giriş yapmış kullanıcılara görünür (takvim için); **açıklama yalnızca sahibine ve yöneticiye**.
  Açıklama metni işlem kaydına yazılmaz. Başkasının iptal ettiği/ettirdiği kayıtlar yalnızca sahibi ve yöneticiye görünür.
- **Listeleme:** `from`+`to` (en çok 62 gün) **ya da** `when=upcoming|past`; sayfalama yerine `limit` (varsayılan 100, en çok 500).
- **Müsait oda arama:** `GET /availability` — parametresiz çağrı "şu an 30 dk için boş odalar"; kapasite, özellik (Türkçe harf
  duyarsız) ve bina filtreleri; her odada `freeUntil` (aranan aralıktan sonraki ilk engel).

## KARAR-008: Gizlilik ayarları (başlık ve sahip adı)
- **Kurum ayarı (yönetici):** `showTitlesToEveryone` ve `showOwnersToEveryone` ayrı ayrı. Kapalıysa başkaları başlık yerine "Dolu" görür,
  sahip adı görünmez. Varsayılan: ikisi de açık. Sahibi ve yönetici her zaman görür.
- **Rezervasyon düzeyi (kullanıcı, yönetici istemeden eklenen):** `isPrivate` işaretli toplantının başlığı ve sahibi, kurum ayarından bağımsız
  olarak sahibi/yönetici dışındakilere gösterilmez. İşaretin kendisi de yalnızca sahibine/yöneticiye görünür. Gerekçe: kurum ayarı hep-ya-da-hiç;
  İK/yönetim toplantıları gibi tekil durumlar için ayrıntı kontrolü.
- **Maskeleme SQL'de yapılır** (gizli veri uygulama belleğine ve ağa hiç çıkmaz). Çakışma (409) ayrıntıları da aynı kurala uyar;
  sahip kimliği yerine `isOwn` bilgisi döner.
- **Kapı ekranı (Aşama 5) için kural:** `panelShowTitles` (kurum) + `rooms.panel_show_title` (oda geçersiz kılma); `isPrivate` toplantıların
  başlığı kapı ekranında **asla** gösterilmez.

## KARAR-009: Arayüz (Aşama 4)
- React 18 + Vite + TypeScript, `react-router-dom` 7, bileşen kütüphanesi yok; el yazımı CSS tasarım sistemi (`apps/web/src/styles.css`).
- Görünüm: soğuk gri zemin, kobalt ana renk (İznik çinisinden esinli), turkuaz = boş/uygun, mercan = "şimdi"/uyarı, amber = kapalı. Açık/koyu tema
  otomatik (`prefers-color-scheme`). Yazı tipleri (Bricolage Grotesque başlık, Hanken Grotesk arayüz) pakete gömülüdür; dış CDN yok.
- Yalnızca `application/json`, CSP: `default-src 'self'` (+ `font-src 'self'`, `img-src 'self' data:`); Vite `assetsInlineLimit: 0` (data: yazı tipi yok).
- Saat alanı: yerel `<input type="time">` yerine **24 saatlik `TimeField`** (12 saat/AM-PM sapmasını önler; "930", "9:30", "09.30" kabul eder).
- Takvim ızgarası: 1 dakika = 1 piksel; sürükleyerek (fare) veya dokunarak seçim; "şimdi" çizgisi; 30 sn yoklama; görünür saat aralığı 07-20
  (dışına taşan kayıt varsa genişler). Mobilde alt gezinme + yüzen "Rezervasyon yap" düğmesi.
- Türkçe ekler sayıya göre değiştiği için (09:00'a / 15:55'e) arayüz metinlerinde ek gerektiren dinamik ifadelerden kaçınılır.
- Son seçilen bina tarayıcıda hatırlanır (`localStorage: toplanti:bina`); varsayılan en çok odası olan bina.

## KARAR-010: Kapı ekranı (Aşama 5)
- **Oturumsuz, odaya özel anahtar:** `rooms.panel_token_hash` (migration 005). Anahtar 256 bit rastgele, veritabanında yalnızca SHA-256 özeti.
  Yönetici `POST /rooms/:id/panel-token` ile üretir/yeniler (eski anahtar anında geçersiz), `DELETE` ile iptal eder. Anahtar **yalnızca üretildiğinde** bir kez görünür;
  işlem kaydına anahtar yazılmaz (yalnızca create/rotate/revoke olayı).
- **Taşıma:** `Authorization: Bearer` başlığı. Sorgu dizesindeki anahtar **kabul edilmez** (günlüklere/geçmişe sızmasın). Tarayıcıda bağlantı `/panel#<anahtar>`;
  `#` parçası sunucuya gitmez, ekran açılınca adres çubuğundan silinir ve cihazda (`localStorage: toplanti:panel-token`) saklanır. QR kodu yönetimde üretilir (dosyaya gömülü `qrcode`, dış servis yok).
- **Uç:** `GET /api/panel/state` → yalnızca o odanın durumu: `free|busy|closed`, şimdiki/sonraki toplantı, `freeUntil` (kapatma dahil ilk engel), 24 saatlik gündem (en çok 8).
- **Gizlilik (panele hiç gönderilmez):** sahip adı/kimliği, açıklama, katılımcı sayısı. **Başlık** yalnızca `rooms.panel_show_title ?? organizations.panel_show_titles` doğruysa ve toplantı `isPrivate` değilse gönderilir
  (maskeleme sunucuda; gizli veri ağa çıkmaz).
- **Brute-force:** geçersiz anahtar denemeleri IP başına 15 dk'da 30 ile sınırlı (429); **geçerli yoklamalar sayılmaz** (aynı ofis ağındaki çok sayıda tablet engellenmez).
- **Arayüz:** `/panel` rotası kimlik doğrulamasından ve yönlendiriciden bağımsız ayrı bir uygulama kökü (oturum, bildirim yüklenmez). 15 sn yoklama, sunucu saatiyle
  saat farkı düzeltmesi, 45 sn yanıt yoksa "Bağlantı yok" uyarısı, sunucu sürümü değişirse kendini yeniler, Wake Lock (destekleyen tarayıcıda ekran açık kalır),
  yatay/dikey düzen, kontrast ≥4.5:1 renkler (boş=turkuaz-koyu, dolu=mercan, kapalı=amber-koyu).
- Tabletten rezervasyon (hızlı al) ve kapıda QR check-in **kapsam dışı** (MVP).

## KARAR-011: Dağıtım (Aşama 6)
- **Docker Compose**, iki hizmet: `db` (`postgres:16-bookworm`, **ICU şart**; alpine kullanılmaz) ve `app`. Veritabanı ana makineye açılmaz; uygulama varsayılan olarak yalnızca `127.0.0.1`'e bağlanır (ters vekil için).
- **İmaj:** çok aşamalı; çalışma imajında yalnızca API'nin üretim bağımlılıkları (`npm ci --omit=dev --workspace apps/api`) + `dist` + `migrations` + `web/dist`. Kök olmayan kullanıcı, `read_only`, `cap_drop: ALL`, `no-new-privileges`, `init: true`, günlük döndürme.
- **Yapılandırma:** compose `.env`'den değişken ikamesi yapar (`.env.production.example`); `POSTGRES_PASSWORD` zorunlu (boşsa compose hata verir) ve yalnızca harf/rakam (DATABASE_URL'e gömülür).
- **Yedek:** `pg_dump -Fc` (`scripts/backup.sh`, arşiv doğrulama, rotasyon `KEEP_DAYS`, `umask 077`); geri yükleme: DB'yi sil-yeniden oluştur + tek transaction `pg_restore --no-owner` + önce otomatik `pre-restore-*` güvenlik yedeği (`restore.sh`);
  **tatbikat** (`restore-test.sh`): geçici DB'ye açıp migration/kullanıcı sayıları, ICU harmanlamaları, EXCLUDE kısıtı ve `I=ı` denemesini sınar. Betikler `BACKUP_MODE=docker|direct` kipli (direct yalnızca deneme/geliştirme).
- **Zamanlama:** `install-cron.sh` → `/etc/cron.d/toplanti-yedek` (gece yedeği, pazar tatbikatı, logrotate); girdiler doğrulanır (komut enjeksiyonu, cron'da `%` yasak); cron servisi çalışmıyorsa uyarır. `restore.sh --latest`: dosya adı yazmadan en yeni yedek.
- **Güncelleme:** `update.sh` (yedek → `previous` etiketi → derle → healthy bekle). Migration'lar yalnızca ileri; geri alma = önceki imaj ve gerekirse yedekten geri yükleme.
- **Sertleştirme bulguları:** (1) `TRUST_PROXY=true` iken Fastify `X-Forwarded-For`'un **en solundaki** adresi istemci sayıyordu (doğrulandı) → **KARAR-012 ile kapatıldı.** (2) Günlük zaman damgası ISO yapıldı, `/api/health` günlüğe yazılmaz (`logLevel: 'warn'`).
- **Kurulum sonrası doğrulama:** `scripts/smoke-test.sh` — HTTP kontrolleri (sağlık, başlıklar, CSRF/Host, sahte `X-Forwarded-For` ile hız sınırı, çerez nitelikleri) her ortamda, `--docker` ile kapsayıcı kontrolleri. Başarısızlığı yakaladığı bilerek sınandı (eski açık, Host iletmeyen vekil).
- **Doğrulama sınırı:** Docker bu ortamda yoktu → `Dockerfile`/compose derlenip çalıştırılmadı; `hadolint`, `docker compose config`, imaj adımlarının elle taklidi ve betiklerin gerçek PostgreSQL'de denenmesi yapıldı.

## KARAR-012: `TRUST_PROXY` güvenli kipleri (Aşama 6 sertleştirmesi)
- **Sorun (doğrulandı):** `trustProxy: true` iken Fastify `X-Forwarded-For`'daki *en soldaki* adresi istemci sayar. Vekil başlığa ekleme yaparsa (nginx `$proxy_add_x_forwarded_for`)
  saldırgan her istekte başa sahte IP yazıp giriş (IP+hesap) ve kapı ekranı (geçersiz anahtar) hız sınırlarını atlatabiliyordu.
- **Çözüm:** "her şeye güven" kipi **kaldırıldı**. `TRUST_PROXY` üç biçim alır (`src/trust-proxy.ts`, açılışta doğrulanır; geçersiz değerde uygulama açılmaz):
  - `false` / `0` / boş: başlıklara güvenme (varsayılan).
  - **Sayı N** (1-10): bağlantıdan başlayarak **sağdan** N sıçrama güvenilir; istemci = onun bir ötesindeki adres. Vekil ekleme de ezme de yapsa sınır işler. Fastify'ın tür sözleşmesinde sayı olmadığı için işlev (`hop < N`) olarak verilir.
  - **IP/CIDR listesi** (`192.168.1.10`, `172.16.0.0/12,127.0.0.1`, `loopback`, `uniquelocal`…): yalnızca bu adreslerden gelen bağlantının başlığına güvenilir. Vekili atlayıp doğrudan bağlananın başlığı yok sayılır.
- **Geriye dönük uyum:** eski `true` ve `1` değerleri **1 sıçrama** olur (çoğu kurulum tek vekil). Vekil zinciri daha uzunsa (CDN + nginx) sayıyı artırın; aksi halde istemci olarak içteki vekil görünür (güvenli ama kaba).
- **Kalan sınır (bilinçli, testle belgelendi):** sayı kipi, vekili atlayıp uygulama portuna doğrudan bağlanan istemciye karşı koruma vermez (bağlantısını "vekil" sayar). Bu yüzden ya `BIND_ADDRESS=127.0.0.1` (vekil aynı makinede) ya da liste kipi + güvenlik duvarı kullanılır.
- **Doğrulama:** 14 test (ayrıştırma + sahte başlıkla uçtan uca hız sınırı). Mutasyon denemesi: eski `trustProxy: true` geri konunca 4 test başarısız olur, yani testler açığı gerçekten yakalar.

## KARAR-013: Kullanıcılar silinmez, pasifleştirilir; parola elle de belirlenebilir
- **Silme yok (bilinçli):** `reservations.created_by` (ve `cancelled_by`) kullanıcıya bağlıdır; geçmiş rezervasyonu olan birini silmek ya şema kısıtına çarpar ya da geçmişi bozar
  ("kim rezerve etmişti?" sorusu cevapsız kalır). Bunun yerine **Pasifleştir**: giriş kapanır, oturumlar biter, isteğe bağlı gelecek rezervasyonlar iptal edilir; kayıtlar korunur, **Etkinleştir** ile geri alınır.
  Kullanıcı adı pasifken de rezerve kalır (aynı ad yeniden kullanılamaz). Gerekirse sonradan "hiç rezervasyonu/işlemi olmayan kullanıcıyı kalıcı sil" eklenebilir (backlog).
- **Parola sıfırlama:** yönetici ya geçici parola ürettirir ya da kendisi bir parola yazar (≥ 8 karakter). İki durumda da kullanıcının oturumları kapanır ve ilk girişte parola değişimi zorunludur;
  parola işlem kaydına yazılmaz. (API baştan destekliyordu; arayüzde yalnızca kullanıcı *eklerken* vardı, v0.6.2'de sıfırlama penceresine eklendi.)

## KARAR-014: HTTP (güvenli olmayan bağlam) için pano geri dönüşü
- `navigator.clipboard` ve Wake Lock yalnızca HTTPS/localhost'ta vardır. LAN'da HTTP ile işletilen kurulumlarda "Kopyala" düğmeleri (geçici parola, kapı ekranı bağlantısı) sessizce hiçbir şey yapmıyordu.
- `lib/clipboard.ts`: önce gerçek pano, yoksa gizli textarea + `execCommand('copy')`, o da olmazsa pencere açıkça "elle kopyalayın" der; metin tek tıkla seçilir. Wake Lock için uygulama içinde çözüm yoktur: tablet ayarları/Fully Kiosk (docs/KAPI-EKRANI-KURULUM.md §0).

## KARAR-015: Kapı ekranı eşleştirme kodu ve çevrimdışı ekran takibi (🚧 API tamam, arayüz sürüyor)
- **Sorun:** oda sayısı müşteriden müşteriye çok değişir; her tablet için uzun gizli bağlantı yazmak/okutmak 30+ odada angarya. Oda adını URL'ye koymak (`/panel/bogaz`) ise adresi bilen herkesin programı görmesi demek: **reddedildi**. Tek ortak anahtar + ekranda oda seçimi de reddedildi (çalınan tek tablet tüm odaları açar).
- **Karar:** Chromecast/TV mantığı. Tablet herkes için aynı `/panel` adresini açar; ekranda **6 karakterlik kod** (31 harfli alfabe: 0/O, 1/I/L yok; `K7M-2Q9` biçiminde, 10 dk geçerli) görünür. Yönetici kodu yönetimden bir odaya bağlar.
- **Anahtar güvenliği:** 256 bit anahtarı **sunucu** üretir ve yalnızca eşleştirmeyi açan tablete döner; veritabanında yalnızca SHA-256 özeti tutulur. Bağlanınca özet odanın `panel_token_hash` alanına kopyalanır; anahtar ikinci kez dolaşmaz (ne yönetici ne günlük görür). Mevcut bağlantı/QR yöntemi yedek olarak kalır.
- **Kimliksiz uç koruması:** oluşturma IP başına 10 dk'da 60 ile sınırlı (ofiste çok tablet aynı IP'den kurulabilir), bekleyen istek tavanı 1000 (503), eski kayıtlar oluşturmada temizlenir. **Yoklama** bilinmeyen anahtarı hız sınırına saymaz (aynı ağdaki tabletler birbirini kilitlemesin) ve `expired` döner; tablet yeni kod açar.
- **Bağlama:** yalnızca yönetici; kurum yalıtımı (başka kurumun odası 404, istek tüketilmez); eşzamanlı iki bağlama için çift savunma (`FOR UPDATE` + `claimed_at IS NULL` koşullu güncelleme; ikisi de kaldırılınca 12 turluk yarış testi başarısız olur). Odada önceki ekran varsa yenisi onu anında geçersiz kılar (**bir odada tek aktif ekran**). İşlem kaydı `room.panel_pair` anahtar/özet içermez.
- **Çevrimdışı takibi:** geçerli her `/panel/state` yoklamasında `rooms.panel_last_seen_at/ip` güncellenir (en çok 30 sn'de bir). Ekran **90 sn** yanıt vermezse `offline` (tablet 15 sn'de bir yoklar: 6 kaçırılmış yoklama); `never` = eşleşti ama hiç yoklamadı; `none` = ekran yok. `GET /panel/screens` sorunluları üstte sıralar.
- **Henüz yapılmadı:** tablet ekranı, yönetim sekmesi/penceresi, E2E, doküman (bkz. `docs/YOL-HARITASI.md`). E-posta/anlık bildirim yoktur (backlog).

## Bilinen eksikler / sonraya bırakılanlar
- (ÇÖZÜLDÜ) Kullanıcı pasifleştirilirken gelecekteki rezervasyonlarını iptal etme / devam edeni bitirme seçeneği eklendi
  (`PATCH /users/:id { isActive:false, cancelFutureReservations:true }`; kullanıcı listesinde `upcomingReservations` sayısı).
- Oda pasifleştirilirken mevcut gelecek rezervasyonları korunur; yeni rezervasyon alınmaz.
- Bildirim (e-posta vb.), tekrarlayan rezervasyon, yönetici adına rezervasyon: kapsam dışı.

## Varsayılanlar (PRD bölüm 15)
Giriş: kullanıcı adı • Saat dilimi: `Europe/Istanbul` • Kapı ekranında başlık: varsayılan gizli (oda bazında açılabilir) • Katılımcı sayısı: isteğe bağlı.

## İş takibi
- [x] Aşama 1: iskelet, PostgreSQL şeması + ilk migration, health-check, testler
- [x] Aşama 2: kimlik doğrulama, kullanıcı/kurum/bina/oda/oda-kapatma yönetimi **API'leri** (111 test). Giriş ve yönetim ekranları Aşama 4'te
- [x] Aşama 3: rezervasyon motoru: oluşturma/düzenleme/iptal/erken bitirme/listeleme/müsait oda arama (179 test, eş zamanlılık dahil)
- [x] Aşama 4: web arayüzü **tamam** (giriş, takvim gün/hafta, rezervasyon formu, boş odalar, rezervasyonlarım, yönetim: kullanıcı/oda/kapatma/ayarlar/gizlilik/işlem kaydı). Kalan: bkz. HANDOFF.md
- [x] Aşama 5: kapı ekranı (token'lı oda paneli, QR ile eşleştirme, 22 API + 7 birim testi, tarayıcı senaryosu)
- [x] Aşama 6: Docker Compose, yedekleme/geri yükleme/tatbikat, kurulum + kapı ekranı dokümanları (**Docker'da denenmedi**, bkz. KARAR-011)

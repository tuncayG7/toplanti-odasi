# DEVİR NOTU: Toplantı odası rezervasyon sistemi

> Bu dosya, çalışmayı **yeni bir sohbette** kaldığı yerden sürdürmek içindir. Yeni sohbete bu klasörün zip'ini yükleyin ve şunu yazın:
> *"Ekteki projede HANDOFF.md ve docs/KARARLAR.md dosyalarını oku, ortamı kur, testleri çalıştır, sonra 'Sıradaki işler' bölümünden devam edelim."*

Son güncelleme: 15 Kasım 2026 · Sürüm 0.6.4 · Dil: Türkçe (arayüz, hata mesajları, dokümanlar)

---

## 1. Ürün özeti
Tek kurumlu, yerel sunucuda çalışacak **basit toplantı odası rezervasyon uygulaması**. Kullanıcılar takvimden / "boş odalar"dan rezervasyon yapar;
yönetici kullanıcı, bina, oda, kapatma (bakım), gizlilik ve ayarları yönetir. İleride oda kapısındaki tablet için **kapı ekranı** gelecek.
Kullanıcının kapsam yönergeleri: *basit ve hızlı, sade ama şık görünüm; geçmişe rezervasyon yapılamaz; başlık ve sahip adı gizlilik ayarları yapılabilsin.*
Başlangıç belgesi ChatGPT ile yazılmış PRD'ydi (bu pakette yok); bilinçli sapmalar `docs/KARARLAR.md` içinde (KARAR-001…011).

## 2. Durum
| Aşama | Durum | Not |
|---|---|---|
| 1. İskelet, şema, health | ✅ | |
| 2. Kimlik doğrulama + kullanıcı/kurum/bina/oda/kapatma API'leri | ✅ | |
| 3. Rezervasyon motoru | ✅ | çakışma korumasını veritabanı yapar |
| 4. Web arayüzü | ✅ | web birim testleri + axe taraması 0 ihlal |
| 5. Kapı ekranı | ✅ | token'lı panel, QR eşleştirme, `/panel` |
| 6. Docker Compose, yedek, kurulum dokümanı | ✅ yazıldı · ⚠️ **Docker'da denenmedi** | `docs/KURULUM.md`, `docs/KAPI-EKRANI-KURULUM.md`, `scripts/`, `deploy/` |
| 7. Kapı ekranı **eşleştirme kodu** + çevrimdışı ekran listesi | 🚧 **API ✅ (31 test) · arayüz ⏳** | KARAR-015, `docs/YOL-HARITASI.md`; migration 006 |

Doğrulama (son çalıştırma, 14 Kasım 2026): `npm run typecheck` temiz · **275 API testi** (17 dosya) + **55 web birim testi** (4 dosya) geçiyor · `npm audit`: **0 açık** · 4 Playwright E2E senaryosu 14 Kasım'da Aşama 6 sonrası yeniden çalıştırıldı: hatasız (axe-core 0 ihlal).
Aşama 6 sertleştirmesi: `TRUST_PROXY` açığı kapatıldı (KARAR-012); 14 yeni test, mutasyon denemesiyle (eski davranış geri konunca 4 test başarısız olur) doğrulandı.
Aşama 6'da: `hadolint` temiz · `docker compose config` geçerli · çalışma imajı adımları elle taklit edilip üretim kipinde gerçek PostgreSQL'e karşı çalıştırıldı · yedek→tatbikat→geri yükleme→çakışma kısıtı (409) gerçek PostgreSQL 16 ile denendi.
`scripts/smoke-test.sh` (HTTP kısmı) 3 senaryoyla sınandı: doğru kurulum geçer; eski `TRUST_PROXY` açığı ve `Host` iletmeyen vekil yakalanır.
**Gerçek ortamda doğrulananlar (kullanıcı, Proxmox VM, Linux, Docker, 14 Kasım):** `docker compose up -d --build` (imaj derlendi), `app` ve `db` **healthy**, `restart: unless-stopped`, uygulama kök olmayan kullanıcıyla (uid 1000) ve **salt-okunur** dosya sistemiyle çalışıyor (`read_only`/`cap_drop` sorun çıkarmadı), PostgreSQL ana makineye açık değil, v0.6.2 sağlık ucu 200, `smoke-test.sh` HTTP denetimleri (CSP, nosniff, CSRF/Origin, 415, sahte `X-Forwarded-For` ile hız sınırı) LAN'da HTTP + `TRUST_PROXY=false` ile geçti.
Bu denemede **iki betik hatası** bulundu ve düzeltildi: `docker compose port` yayımlanmamış portta `invalid IP:0` basıp yanlış alarm veriyordu (artık `docker inspect` JSON'u); giriş denetimi 401'de belirsiz mesaj veriyordu (artık yer tutucu parola ipucu).
Gerçek ortamda ayrıca (Docker kipi): `backup.sh`, `restore-test.sh` (TATBİKAT BAŞARILI) ve `restore.sh` (güvenlik yedeği + yeniden kurma + uygulama yeniden başlar, sonra healthy) çalıştı. Kullanıcı "yedekten sonra eklenen kayıt kayboluyor mu" doğrulamasını bilerek atladı.
**Sonradan eklenip yalnızca sandbox'ta denenenler:** `restore.sh --latest`, `install-cron.sh` (geçici dizinlere kuruldu; cron satırının komutu temiz ortamda çalıştırıldı; gerçek `/etc/cron.d` ve cron servisi sandbox'ta yok).
**Hâlâ denenmeyenler:** `smoke-test.sh` giriş/çerez bölümü (gerçek parolayla), `install-cron.sh` gerçek sunucuda ve ertesi gün günlük/yedek dosyası, `update.sh` + geri alma, nginx/Caddy + TLS düzeni, `TRUST_PROXY=1` ile gerçek vekil, tablet kiosk adımları.

## 3. Teknoloji
- **Node 22**, TypeScript (strict), npm workspaces: `apps/api`, `apps/web`.
- **API:** Fastify 5, `pg` (düz SQL, ORM yok), zod 4, `@fastify/cookie`, `@fastify/static` 10. **PostgreSQL 16, ICU gerekli** (`btree_gist` + ICU harmanlamaları).
- **Web:** React 18, Vite 8, `react-router-dom` 7, `@fontsource-variable/*`, `qrcode`. Birim testleri: vitest (saf mantık: saat dilimi, saat ayrıştırma, API istemcisi, kapı ekranı metinleri); bileşen/E2E testleri Playwright betikleriyle.
- Migration'lar `apps/api/migrations/*.sql` (001 şema, 002 oturum/auth, 003 Türkçe harmanlama, 004 gizlilik, 005 kapı ekranı anahtarı). Açılışta otomatik uygulanır.
- Neden Prisma/NestJS/Docker-önce değil: bkz. KARAR-001 (Prisma motor indirmesi sandbox'ta engellenebilir; çakışma kısıtı zaten elle SQL).

## 4. Çalıştırma
```bash
cp .env.example .env              # BOOTSTRAP_ADMIN_USERNAME/PASSWORD'ü doldurun (yalnızca hiç kullanıcı yokken yönetici açar)
# PostgreSQL 16: kullanıcı rooms (parola rooms_dev), veritabanları rooms_dev ve (testler kendisi oluşturur) rooms_test
npm install
npm run dev:api                   # http://localhost:3000/api/health
npm run dev:web                   # http://localhost:5173 (Vite, /api proxy)
npm test                          # API testleri (rooms_test'i her seferinde sıfırdan kurar)
npm run build && node apps/api/dist/main.js   # üretim benzeri: API + arayüz tek adreste
```
`.env` zip'te yoktur. `TEST_DATABASE_URL`, `TEST_ADMIN_URL` ile test veritabanı değiştirilebilir. Ayrıntılar: `README.md`.

## 5. Dosya haritası
```
apps/api/src/
  server.ts            Fastify kurulumu, CSRF (Origin) kontrolü, yalnızca application/json, CSP/statik arayüz, hata biçimi
  config.ts, db.ts, migrate.ts, bootstrap.ts, audit.ts, sql.ts, validation.ts (Türkçe zod mesajları), errors.ts
  modules/auth/        password (scrypt), sessions (hash'li belirteç), rate-limit, guards (auth/admin), routes
  modules/users|organization|buildings|rooms|audit/   (rooms: odalar + kapatmalar + GET /closures)
  modules/reservations/  rules.ts (saf kurallar), service.ts (tüm iş mantığı), routes.ts
  modules/panel/       kapı ekranı: anahtar üret/iptal (admin) + GET /panel/state (oda anahtarıyla)
apps/api/test/         15 dosya, 230 test (support/ altında yardımcılar; gerçek PostgreSQL)
apps/web/src/
  lib/ (api.ts tipli istemci, tz.ts saat dilimi, hooks.ts, format.ts), state/ (Auth, Toast), ui/ (Icon, Modal, controls)
  calendar/ (TimeGrid, ReservationForm, ReservationDetail, CalendarPage), pages/ (Login, ChangePassword, Available, Mine), pages/admin/
  panel/ (PanelApp, describe.ts saf mantık, panel.css): /panel rotası oturumsuz ayrı kök (main.tsx'te ayrılır)
apps/web/test/         vitest birim testleri
  styles.css           tasarım sistemi (token'lar, açık/koyu tema)
docs/KARARLAR.md       TÜM mimari/iş kararları (KARAR-001…011). docs/screenshots/ örnek ekranlar
e2e/                   Playwright betikleri + README (el yapımı, CI'a bağlı değil)
Dockerfile, docker-compose.yml, .dockerignore, .env.production.example   Aşama 6 (üretim kurulumu)
scripts/               backup.sh, restore.sh (--latest), install-cron.sh, restore-test.sh (tatbikat), update.sh, smoke-test.sh (kurulum sonrası doğrulama), _common.sh (BACKUP_MODE=docker|direct)
deploy/                Caddyfile.example, nginx.conf.example (X-Forwarded-For'u EZEN örnekler)
docs/KURULUM.md, docs/KAPI-EKRANI-KURULUM.md
```

## 4b. Önemli iş kuralları (özet; ayrıntı KARARLAR.md)
- Çakışma: `EXCLUDE USING gist` (yarı açık `[)` aralık). Oda satırı: rezervasyon `FOR SHARE`, kapatma `FOR UPDATE`.
- **Geçmişe rezervasyon yok** (içinde bulunulan dakika serbest, tolerans yok). Dakika duyarlığı; UTC saklanır; kurum saat dilimi `Europe/Istanbul` (ayarlanabilir).
- Teknik sınırlar: en çok 7 gün süre, 2 yıl ileri; kurum ayarı daha sıkı olabilir. Katılımcı ≤ oda kapasitesi.
- Durumlar `upcoming|ongoing|ended|cancelled`. Devam eden toplantıda yalnızca bitiş/başlık/açıklama değişir; iptal yerine **erken bitir**. Bitmiş/iptal değişmez (yönetici dahil).
- Yetki: oluşturma herkes; düzenle/iptal/bitir sahibi veya yönetici. Yönetici adına rezervasyon **yok**.
- **Gizlilik:** kurum ayarları (başlık / sahip adı ayrı ayrı) + rezervasyon başına `isPrivate`. Maskeleme SQL'de. Açıklama yalnızca sahip+yönetici, işlem kaydına yazılmaz.
- Kapı ekranı: odaya özel 256 bit anahtar (özet saklanır), Bearer başlığı, `#` parçası, geçersiz deneme sınırı; panele sahip adı/açıklama asla gitmez, başlık yalnızca ayarlar izin verir ve `isPrivate` değilse.
- Güvenlik: httpOnly+SameSite=Lax çerez, hash'li oturum belirteci, scrypt, giriş hız sınırı (bellek içi), Origin kontrolü, 64 KiB gövde sınırı, her uçta backend yetki kontrolü, kurum yalıtımı (diğer kurum = 404), her zaman ≥1 etkin yönetici.
- Kullanıcı pasifleştirme: isteğe bağlı olarak gelecek rezervasyonları iptal, devam edeni bitirir.

## 6. Ekranlar (web)
Giriş · Zorunlu parola değişimi · **Kapı ekranı (`/panel`)** · **Takvim** (gün: odalar sütun; hafta: seçili oda × 7 gün; bina seçimi; sürükle/dokun-seç; ayrıntı penceresi) · **Boş odalar** (Şimdi / belirli zaman; süre, kişi, olanak, bina filtresi; "Sonraki dolu saat") · **Rezervasyonlarım** (Yaklaşan/Geçmiş) ·
**Yönetim:** Kullanıcılar (ekle/düzenle/parola sıfırla/pasifleştir) · Binalar ve odalar (+ Kapatmalar) · Ayarlar (genel + gizlilik + kapı ekranı başlığı) · İşlem kaydı.
Örnek görüntüler: `docs/screenshots/`.

## 7. Ortam (Claude sandbox) notları: yeni sohbette işinize yarar
- PostgreSQL araya girip **kapanıyor**; her komut öncesi `e2e/ensure_pg.sh` (veya `pg_ctlcluster 16 main start`). `apt-get install postgresql postgresql-contrib` ile kurulur.
- **Arka plan süreçleri komutlar arasında yaşamaz**; sunucuyu ve testi aynı komutta çalıştırın. `pkill -f` kendi kabuğunu da öldürebilir (PID dosyası kullanın).
- Kabuk `sh`: `mkdir -p a/{b,c}` süslü parantez açılımı **çalışmaz**; process substitution `<( )` çalışmaz.
- Ağ yalnızca npm/PyPI/GitHub/apt; Docker yok. GitHub'dan `docker compose` ve `hadolint` ikilileri indirilip **statik** doğrulama yapılabilir (`compose config`, `hadolint Dockerfile`); `shellcheck` pip ile (`shellcheck-py`) kurulur. Playwright + Chromium kurulu.
- PostgreSQL rolünü `CREATE ROLE rooms LOGIN PASSWORD 'rooms_dev' SUPERUSER` ile açın (test betikleri veritabanı oluşturur, `btree_gist` için yetki gerekir). Betikleri sınarken: `BACKUP_MODE=direct PGHOST=127.0.0.1 PGPASSWORD=rooms_dev DB_NAME=rooms_e2e BACKUP_DIR=/tmp/bk ./scripts/backup.sh`.
- Çıktı zip'leri `/mnt/user-data/outputs` altına konup `present_files` ile sunuldu.

## 8. SIRADAKİ İŞLER (öncelik sırasıyla)

### 🚧 ÖNCELİK 1: Eşleştirme kodu arayüzü (API hazır; ayrıntılı tablo `docs/YOL-HARITASI.md`)
Yapıldı ve testli (`apps/api/src/modules/panel/pairing.ts`, `apps/api/test/panel-pairing.test.ts`, migration `006_panel_pairing.sql`):
`POST /api/panel/pairings` (kimliksiz; kod + anahtar), `GET /api/panel/pairing` (tablet yoklaması: pending/paired/expired), `GET /api/panel/pairings/lookup?code=` ve `POST /api/panel/pairings/claim {code, roomId}` (yönetici), `GET /api/panel/screens` (ekran listesi: online/offline/never/none, özet, 90 sn sınırı), `/panel/state` son görülmeyi yazar.
**Yapılacak (web):** (1) `apps/web/src/panel/PanelApp.tsx`: anahtar yokken `Pairing` bileşeni kod isteği açsın, kodu büyük göstersin, `GET /panel/pairing`'i 3 sn'de bir yoklasın; `paired` olunca aynı anahtarı `toplanti:panel-token`'a yazıp normal akışa geçsin; `expired`'da yeni kod; mevcut "bağlantıyı yapıştır" formu yedek olarak kalsın; geçersiz anahtarda (401) otomatik yeni kod. (2) Yönetim → yeni sekme **"Kapı ekranları"** (`AdminLayout` + `App.tsx` rotası `/yonetim/ekranlar`): `GET /panel/screens` tablosu, özet, 30 sn'de bir sessiz yenileme (`useLoad().reload(true)`). (3) **"Ekranı eşleştir" penceresi** (kod → lookup → oda seç → claim; odada ekran varsa uyarı); oda düzenleme penceresine kısayol. (4) `api.ts` istemci çağrıları + tipler, saf mantık (`describe.ts`'ye benzer) + vitest, E2E (`e2e_ekran_eslestirme.py`: tablet bağlamı kodu görür → yönetici bağlar → tablet odaya döner; çevrimdışı için `UPDATE rooms SET panel_last_seen_at = now() - interval '5 minutes'`), axe, `docs/KAPI-EKRANI-KURULUM.md` yeniden düzenlenmesi (kod yöntemi birincil). Sunucu tarafı mutasyon testleriyle doğrulandı; arayüzü de aynı titizlikle sınayın.

Aşama 1-6 yazıldı. Planlı kalan iş **Aşama 6'nın gerçek ortamda doğrulanması** (Docker'lı bir makinede, sandbox dışında):
1. ✅ `docker compose up -d --build`, healthy, sertleştirme: gerçek ortamda doğrulandı (bkz. yukarı).
2. `./scripts/smoke-test.sh --url http://<adres> --docker` **gerçek parolayla** (örnekteki `GERÇEK-PAROLANIZI-YAZIN` bir yer tutucudur, gerçek parolayla değiştirin): giriş/çerez bölümü ve düzeltilmiş port denetimi doğrulanmalı.
3. ✅ `backup.sh`/`restore-test.sh`/`restore.sh` docker kipinde gerçek ortamda doğrulandı. Sıradaki: `sudo ./scripts/install-cron.sh` ve ertesi gün günlük + yedek dosyası kontrolü; sunucu dışı kopya düzeni.
4. `./scripts/update.sh` ve geri alma (`APP_TAG=previous`) akışı. 5. nginx/Caddy + TLS ile `TRUST_PROXY=1`. 6. KURULUM.md §10 doğrulama listesi. Bulunan düzeltmeleri KURULUM.md/KARARLAR'a işleyin.
### Küçük cila / sertleştirme adayları (isteğe bağlı)
- (ÇÖZÜLDÜ, KARAR-012) `TRUST_PROXY` artık `false` | sayı | IP/CIDR listesi; eski `true` = 1 sıçrama.
- Başlangıç mesajları düz metin (`console.log`), diğer günlükler JSON; istenirse birleştirilir.
- Toast birikmesi (en çok 3 var), tarih alanı yerel biçimde, takvim sütunlarında çok sayıda oda için genişlik ayarı.
- Kapı ekranı: ekran yakma (burn-in) önlemi yok; dokunmatik "şimdi bitir"/hızlı rezervasyon kapsam dışı.
### Backlog (kapsam dışı, sorulmadıkça yapmayın)
Kullanıcıyı kalıcı silme (KARAR-013: şimdilik yalnızca pasifleştirme; geçmişi olmayanlar için eklenebilir), Tekrarlayan rezervasyon (`series_id` hazır), e-posta bildirimi, yönetici adına rezervasyon, takvim entegrasyonları, kalıcı hız sınırı/oturum listesi, işlem kaydı saklama süresi.

## 9. Bilinen sınırlar / dikkat
- **CI shellcheck 0.9.0 kullanır** (Ubuntu 24.04), yerel/yeni sürümler (0.11) daha gevşektir. Betik değiştirince `cd scripts && shellcheck -x *.sh`; kasıtlı kalıplar `scripts/.shellcheckrc`'de belgelidir (özellikle `cat dosya | pgrun`: docker stdin borusunu taklit eder, "düzeltmeyin"). Eski sürümle denemek için shellcheck 0.9.0 ikilisi GitHub releases'tan indirilebilir.
- **E2E betikleri takvim gününe duyarlıydı** (düzeltildi, 14 Kasım): seed'in "yarından sonraki gün" rezervasyonu hafta görünümünde, yarın pazar ise bir sonraki haftaya düşüyordu; betikler artık o günün haftasını açar. Ayrıca `.row-main h3` seçicisi eskimişti (başlıklar `h2`) ve **sessizce boş liste basıyordu**; yeni sayfa eklerken betiklerdeki yazdırma satırlarının dolu çıktığını gözle kontrol edin.
- Hız sınırlayıcı bellek içi, tek süreç. Oturum süresi sabit (7 gün), kayan değil. Hesap bazlı sınır, bir hesabı ≤15 dk kilitleyebilir (bilinçli ödünleşim).
- Oda pasifleştirilince mevcut rezervasyonlar korunur (yeni alınmaz).
- `GET /reservations`: aralık ≤ 62 gün ya da `when=upcoming|past`; sayfalama yerine `limit` (≤500).
- Takvim yoklaması 30 sn; anlık (push) güncelleme yok.
- PostgreSQL ICU yoksa migration 003 hata verir.
- E2E betikleri her çalıştırmadan önce `fresh_e2e.sh` ister **ve derlenmiş çıktıyı çalıştırır** (`npm run build` unutulursa yeni uçlar 404 verir).
- Kapı ekranı anahtarı kaybolursa kurtarılamaz (yalnızca özet saklanır); yönetimden yenilenir. Tabletin ağ erişimi kesilirse son durum gösterilir ve 45 sn sonra "Bağlantı yok" uyarısı çıkar.

## 10. Kullanıcıyla verilmiş kararlar (değiştirmeyin; sorulmadan sapmayın)
1. Dil/teknoloji: **TypeScript** (Go/Rust değerlendirildi, elendi). "Hangisinde daha iyiysen onunla ilerle" denmişti.
2. **Geçmişe rezervasyon yapılamaz.** 3. **Başlık ve sahip adı için gizlilik ayarları** olmalı (kurum düzeyi; rezervasyon düzeyi `isPrivate` bizim ekimiz: kullanıcı itiraz ederse kaldırılabilir).
4. Görünüm: **sade, hızlı, şık** (şimdilik özel kurumsal kimlik yok).
5. Önceki sapmalar: Fastify (NestJS değil), düz SQL (Prisma değil), aylık takvim yok, çalışma saatleri/kapalı günler MVP dışı (oda kapatma var), polling (WebSocket değil), kapı ekranı token'lı.

## 11. Yeni sohbette önerilen ilk adımlar
1. Zip'i aç, `HANDOFF.md` + `docs/KARARLAR.md` oku. 2. PostgreSQL 16 kur/başlat, `.env` oluştur, `npm install`.
3. `npm run typecheck && npm test` (275 API + 55 web testi geçmeli), `npm run build`. 4. İsterseniz `e2e/README.md` ile tarayıcı senaryolarını çalıştır.
5. Bölüm 8'deki gerçek-ortam doğrulamasından devam. Her aşamayı önce testle kanıtlayıp sonra zip'leyin.

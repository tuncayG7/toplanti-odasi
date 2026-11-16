# Toplantı Odası Rezervasyon

Kurumların kendi sunucusunda çalıştırabileceği, **basit, hızlı ve sade** bir toplantı odası rezervasyon uygulaması. Arayüz ve belgeler Türkçedir.

**Başlıca özellikler**
- Gün/hafta **takvimi**, sürükle-bırak rezervasyon, **"Boş odalar"** araması (süre, kişi sayısı, olanak, bina filtresi)
- **Çakışma koruması veritabanında** (PostgreSQL `EXCLUDE` kısıtı); geçmişe rezervasyon yapılamaz
- **Gizlilik ayarları:** toplantı başlığı ve sahip adı kurum düzeyinde ve rezervasyon başına gizlenebilir
- **Yönetim:** kullanıcılar, binalar, odalar, oda kapatma (bakım), ayarlar, işlem kaydı
- Oda kapısı için **tablet kapı ekranı** (`/panel`): boş/dolu/kapalı, şimdiki ve sonraki toplantı
- **Docker Compose** ile kurulum, otomatik yedek, geri yükleme tatbikatı, kurulum sonrası duman testi
- Erişilebilirlik (axe 0 ihlal), açık/koyu tema, mobil uyumlu

**Durum:** v0.6.4 · çekirdek tamamlandı ve test edildi; kapı ekranı **eşleştirme kodu** üzerinde çalışılıyor. Yapılacaklar ve boştaki işler: [`docs/YOL-HARITASI.md`](docs/YOL-HARITASI.md).
**Katkı vermek için:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · Mimari/iş kararları: [`docs/KARARLAR.md`](docs/KARARLAR.md) · GitHub kurulumu: [`docs/GITHUB.md`](docs/GITHUB.md)

**Teknoloji:** TypeScript, Node 22, Fastify 5, PostgreSQL 16 (düz SQL), React 18 + Vite, Docker Compose.

> Bu depo henüz bir lisans içermez (tüm hakları saklıdır); bkz. `docs/GITHUB.md` §4.

## Çalıştırma özeti (tek komutla üretim benzeri)

```bash
npm install && npm run build      # API (dist) + web (apps/web/dist)
npm run migrate                   # (açılışta da otomatik)
node apps/api/dist/main.js        # API + derlenmiş arayüz aynı adresten: http://localhost:3000
```
`apps/web/dist` varsa API onu sunar (`WEB_DIST_DIR` ile değiştirilir). Geliştirmede: `npm run dev:api` + `npm run dev:web` (Vite, `/api` proxy).

## Üretim kurulumu (Docker Compose)

```bash
cp .env.production.example .env && chmod 600 .env    # POSTGRES_PASSWORD ve yönetici parolasını doldurun
docker compose up -d --build                          # uygulama + PostgreSQL 16 (ICU'lu); migration'lar otomatik
./scripts/smoke-test.sh --url https://adresiniz --docker   # kurulum sonrası otomatik doğrulama
./scripts/backup.sh                                   # yedek · ./scripts/restore-test.sh = geri yükleme tatbikatı
sudo ./scripts/install-cron.sh                        # gece yedeği + haftalık tatbikat zamanlaması
```
Ayrıntılar (TLS/ters vekil, yedek zamanlama, güncelleme/geri alma, sertleştirme): [`docs/KURULUM.md`](docs/KURULUM.md).
Tablet kapı ekranı: [`docs/KAPI-EKRANI-KURULUM.md`](docs/KAPI-EKRANI-KURULUM.md). Not: Docker dosyaları geliştirme ortamında derlenemedi (bkz. KURULUM.md başı).

## Yapı

```
apps/api   Fastify + TypeScript + PostgreSQL (düz SQL migration)
apps/web   React + Vite + TypeScript
e2e/       Playwright betikleri (el yapımı; bkz. e2e/README.md)
scripts/   yedek, geri yükleme, güncelleme, cron kurulumu, duman testi
deploy/    nginx / Caddy örnekleri
docs/      KARARLAR, KURULUM, KAPI-EKRANI-KURULUM, YOL-HARITASI, GITHUB
```

## Geliştirme ortamı (Docker'sız)

Gereksinimler: Node 22+, PostgreSQL 16+ (`btree_gist` eklentisi — PostgreSQL ile birlikte gelir).

```bash
# 1) Veritabanı
createuser rooms --pwprompt          # ör. parola: rooms_dev
createdb rooms_dev --owner rooms

# 2) Yapılandırma
cp .env.example .env                 # gerekirse DATABASE_URL'i düzenle

# 3) Kurulum ve çalıştırma
npm install
npm run dev:api                      # http://localhost:3000/api/health  (migration'lar açılışta otomatik uygulanır)
npm run dev:web                      # http://localhost:5173

# Testler (rooms_test veritabanını her çalıştırmada sıfırdan oluşturur)
npm test
npm run typecheck
```

Test veritabanı bağlantısı için `TEST_DATABASE_URL` ve `TEST_ADMIN_URL` ortam değişkenleri kullanılabilir.

## Ortam değişkenleri (`.env`)

| Değişken | Açıklama |
|---|---|
| `DATABASE_URL` | PostgreSQL bağlantısı (zorunlu) |
| `PORT`, `HOST` | Dinlenecek adres (varsayılan 3000 / 0.0.0.0) |
| `MIGRATE_ON_START` | Açılışta bekleyen migration'ları uygula (varsayılan `true`) |
| `ORGANIZATION_NAME` | İlk açılışta oluşturulacak kurum adı |
| `BOOTSTRAP_ADMIN_USERNAME` / `_PASSWORD` | Yalnızca **hiç kullanıcı yokken** ilk yöneticiyi oluşturur. İlk girişten sonra parolayı değiştirip `.env`'den silin |
| `COOKIE_SECURE` | HTTPS ile sunuluyorsa `true` |
| `TRUST_PROXY` | `false` (vekil yok) · `1` (arada tek vekil; eski `true` aynı anlama gelir) · ya da vekil IP/CIDR listesi (ör. `192.168.1.10`). Ayrıntı: `docs/KURULUM.md` §4 |
| `SESSION_TTL_HOURS` | Oturum süresi (varsayılan 168) |

## API özeti (Aşama 2-3)

Tüm yollar `/api` altındadır; istekler ve yanıtlar JSON'dur. Hata biçimi: `{ "error": { "code", "message", "details?" } }`.

| Yol | Kim | Açıklama |
|---|---|---|
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password` | herkes / giriş yapmış | Oturum |
| `GET /organization` · `PATCH /organization` | giriş / yönetici | Ad, saat dilimi, azami rezervasyon süresi, panel ayarı |
| `GET/POST /users`, `GET/PATCH /users/:id`, `POST /users/:id/reset-password` | yönetici | Kullanıcı yönetimi |
| `GET /buildings`, `GET /buildings/:id` · `POST/PATCH/DELETE` | giriş / yönetici | Binalar |
| `GET /rooms`, `GET /rooms/:id` · `POST/PATCH/DELETE` | giriş / yönetici | Odalar (kullanıcı yalnızca aktif odaları görür; yönetici `?includeInactive=true`) |
| `GET /rooms/:id/closures` · `POST`, `DELETE /rooms/:id/closures/:closureId` | giriş / yönetici | Oda kapatma (bakım) |
| `POST /reservations` · `GET /reservations?from=&to=` veya `?when=upcoming\|past` (+ `roomId`, `buildingId`, `mine`, `status`, `limit`) | giriş | Rezervasyon oluştur / listele |
| `GET /reservations/:id` · `PATCH /reservations/:id` | giriş / sahibi veya yönetici | Oku / düzenle |
| `POST /reservations/:id/cancel` · `POST /reservations/:id/end` | sahibi veya yönetici | İptal (başlamamış) / erken bitir (devam eden) |
| `GET /availability` (`startsAt`, `endsAt` ya da `durationMinutes`, `minCapacity`, `features`, `buildingId`) | giriş | Müsait oda arama |
| `POST/DELETE /rooms/:id/panel-token` | yönetici | Kapı ekranı anahtarı üret-yenile / iptal et (anahtar yalnızca üretimde görünür) |
| `GET /panel/state` (`Authorization: Bearer <panel anahtarı>`) | oda anahtarı | Kapı ekranı verisi: durum, şimdiki/sonraki toplantı, gündem |
| `GET /closures?from=&to=&buildingId=` | giriş | Takvim için aralıktaki kapatmalar |
| `GET /audit?limit=&before=` | yönetici | İşlem kaydı |
| `GET /health` | herkes | Sağlık kontrolü |

## Migration'lar

`apps/api/migrations/*.sql` dosyaları ada göre sırayla uygulanır; uygulananlar `schema_migrations` tablosunda tutulur.
Elle çalıştırmak için: `npm run migrate`.

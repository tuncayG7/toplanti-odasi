# Kurulum ve işletim kılavuzu (Docker Compose)

> **Doğrulama durumu:** Geliştirme ortamında (Claude sandbox) Docker yoktu. İlk gerçek kurulumda (Linux VM, Docker) şunlar **doğrulandı**: imaj derlenir, `app` ve `db` healthy olur, uygulama kök olmayan kullanıcıyla ve salt-okunur dosya sistemiyle çalışır, PostgreSQL ana makineye açılmaz, `smoke-test.sh` HTTP denetimleri geçer.
> **Henüz denenmedi:** `docker compose exec` ile yedek/geri yükleme betikleri, `update.sh`, vekil + TLS düzeni, tablet kiosk adımları.
> Yapılanlar: `hadolint` (temiz), `docker compose config` (geçerli), çalışma imajının adımları elle taklit edilip uygulama üretim kipinde gerçek PostgreSQL'e karşı çalıştırıldı,
> yedek/geri yükleme betikleri gerçek PostgreSQL 16 ile denendi (kip `direct`). `docker compose exec` yolu ve kapsayıcı sertleştirme ayarları (`read_only`, `cap_drop`) **ilk kurulumunuzda denenmelidir**;
> sorun çıkarsa "Sorun giderme" bölümüne bakın. İlk kurulumdan sonra "Kurulum doğrulama listesi"ni uygulayın.

## 1. Gereksinimler
- Linux sunucu (ya da Docker çalıştıran herhangi bir makine), **Docker Engine 24+** ve **Compose v2** (`docker compose version`).
- Küçük bir kurum için 1 vCPU / 1 GB RAM yeterlidir.
- TLS için bir alan adı (önerilir; bkz. §4). Tabletler ve kullanıcılar aynı alan adıyla bağlanmalıdır.
- Sunucu saati doğru olmalıdır (`timedatectl` ile NTP açık). Rezervasyon saatleri sunucu saatine bağlıdır.

## 2. İlk kurulum
```bash
# 1) Dosyaları sunucuya koyun (zip'i açın ya da git clone) ve klasöre girin
cd /opt/toplanti-odasi

# 2) Yapılandırma
cp .env.production.example .env && chmod 600 .env
openssl rand -hex 24                 # çıkan değeri .env içindeki POSTGRES_PASSWORD'e yazın
nano .env                            # ORGANIZATION_NAME, BOOTSTRAP_ADMIN_PASSWORD (en az 8 karakter), TRUST_PROXY/COOKIE_SECURE (§4)

# 3) Derle ve başlat (migration'lar açılışta otomatik uygulanır)
docker compose up -d --build
docker compose ps                    # db ve app "healthy" olana dek ~30-60 sn
docker compose logs app | head       # "Migration uygulandı: 001..005", "İlk yönetici hesabı oluşturuldu"
curl -s http://127.0.0.1:3000/api/health
```
4. **Otomatik doğrulama:** `./scripts/smoke-test.sh --url https://rezervasyon.ornek.com --docker` (§10). Kırmızı `✗` satırı varsa düzeltmeden devam etmeyin.
   Tarayıcıdan girin (§4'teki TLS düzenine göre adres), `.env`'deki yönetici bilgileriyle oturum açın.
5. **Hemen:** Profilinizden parolayı değiştirin, sonra `.env` dosyasından `BOOTSTRAP_ADMIN_USERNAME` ve `BOOTSTRAP_ADMIN_PASSWORD` satırlarını **silip** `docker compose up -d` çalıştırın.
   (Kullanıcı varken bu değerler işlevsizdir, ama düz metin parola dosyada kalmamalıdır.)
6. Yönetim → Ayarlar: saat dilimi ve gizlilik seçenekleri; Binalar ve odalar; Kullanıcılar.

> `.env` dosyasındaki `POSTGRES_PASSWORD` yalnızca **ilk** başlatmada veritabanına işlenir. Sonradan değiştirirseniz uygulama bağlanamaz; değiştirmek için
> `docker compose exec db psql -U rooms -c "ALTER USER rooms PASSWORD 'yeni'"` çalıştırıp `.env`'yi de aynı değerle güncelleyin. Parola yalnızca harf/rakam içermelidir (DATABASE_URL içine yazılır).

## 3. Yapılandırma (`.env`)
| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `POSTGRES_PASSWORD` | (zorunlu) | Veritabanı parolası; yalnızca harf/rakam |
| `POSTGRES_USER` / `POSTGRES_DB` | `rooms` / `rooms` | Genellikle değiştirmeyin (yedek betikleri kapsayıcının kendi değerlerini kullanır) |
| `BIND_ADDRESS` | `127.0.0.1` | Uygulamanın ana makinede dinlediği adres. Vekil aynı makinedeyse `127.0.0.1`; vekilsiz LAN için `0.0.0.0` |
| `APP_PORT` | `3000` | Ana makinedeki port |
| `TRUST_PROXY` | `false` (örnek dosyada `1`) | `false` = vekil yok · `1` = arada tek vekil (nginx/Caddy) · ya da vekil IP/CIDR listesi (§4). Eski `true` = `1` |
| `COOKIE_SECURE` | `false` (örnek dosyada `true`) | Site HTTPS ise `true`; HTTP'de `true` yaparsanız giriş çalışmaz |
| `LOG_LEVEL` | `info` | `warn` yapmak günlüğü azaltır |
| `SESSION_TTL_HOURS` | `168` | Oturum süresi (sabit) |
| `ORGANIZATION_NAME` | `Kurumum` | Yalnızca ilk açılışta kullanılır; sonra Ayarlar'dan değişir |
| `APP_TAG` | `latest` | İmaj etiketi (geri alma için `previous`) |

## 4. TLS ve ters vekil
Oturum çerezi, parolalar ve kapı ekranı anahtarı ağdan geçer; **HTTPS önerilir**. Üç düzen:

**A) Önerilen: vekil + TLS.** `deploy/Caddyfile.example` (otomatik sertifika) veya `deploy/nginx.conf.example`. `.env`: `BIND_ADDRESS=127.0.0.1`, `TRUST_PROXY=1`, `COOKIE_SECURE=true`.

**`TRUST_PROXY` neden önemli?** Giriş ve kapı ekranı hız sınırları istemci IP'sine bağlıdır; vekil arkasında gerçek IP `X-Forwarded-For` başlığından okunur ve bu başlığı istemci de yazabilir. Üç güvenli biçim vardır:

| Değer | Anlamı | Ne zaman |
|---|---|---|
| `false` | Başlıklara güvenme (varsayılan) | Vekil **yok** |
| `1` (ya da `2`, …) | Bağlantıdan başlayarak **sağdan** N sıçrama güvenilir; istemci = bunun bir ötesindeki adres | Arada N vekil var (genellikle 1). Vekil başlığa ekleme de yapsa ezse de güvenlidir |
| IP/CIDR listesi, ör. `192.168.1.10` veya `172.16.0.0/12,127.0.0.1` (`loopback`, `uniquelocal` sözcükleri de olur) | Yalnızca bu adreslerden gelen bağlantının başlığına güvenilir | Vekil ayrı bir makinede ve adresi sabit; en sıkı seçenek |

Eski `true` değeri hâlâ kabul edilir ama **1 sıçrama** anlamına gelir (eskiden "başlığa tamamen güven" demekti: soldaki sahte adres istemci sayılıp hız sınırları atlatılabiliyordu; bu kip kaldırıldı, bkz. KARAR-012). Geçersiz bir değerde uygulama açılmaz ve nedenini yazar; açılışta etkin ayar günlüğe yazılır ("Ters vekil güveni: …").

Kurallar:
1. **Vekil `Host` başlığını iletmeli** (nginx: `proxy_set_header Host $host`). Uygulama CSRF denetimini `Origin` ile `Host` karşılaştırarak yapar; iletilmezse tüm yazma istekleri 403 olur.
2. **Sıçrama sayısı vekil sayısıyla eşleşmeli.** Arada CDN + nginx gibi iki vekil varsa `2` yazın; eksik yazarsanız istemci yerine içteki vekilin IP'si görünür (herkes tek IP gibi sayılır, güvenli ama kaba), fazla yazarsanız saldırgan bir adres kadar taklit payı kazanır. Emin değilseniz liste kipini kullanın.
3. **Uygulama portu ağa açılmamalı** (`BIND_ADDRESS=127.0.0.1`, vekil aynı makinede). *Sayı* kipi, vekili atlayıp doğrudan bağlanan istemciye karşı koruma vermez (bağlantısını "vekil" sayar; bu davranış testle belgelenmiştir). Vekil başka makinedeyse portu güvenlik duvarıyla yalnızca vekile açın **ya da** liste kipini kullanın: o zaman listede olmayan bir adresten gelen başlık hiç dikkate alınmaz.

`TRUST_PROXY=false` bırakırsanız (vekil varken) herkes vekilin IP'sinde görünür: bir kişinin yanlış parola denemeleri (IP başına 50) tüm kurumun girişini 15 dakika kilitleyebilir. Vekil varken ayarlanmalıdır.

**B) Yalnızca iç ağ, TLS'siz (kabul edilen risk).** `BIND_ADDRESS=0.0.0.0`, `TRUST_PROXY=false`, `COOKIE_SECURE=false`. Parolalar ve oturum çerezi şifresiz gider; yalnızca güvendiğiniz, ayrık bir ağda düşünün. Kapı ekranı anahtarı da URL'de şifresiz taşınır (yalnızca tablet ilk eşleştirmede).

**C) Doğrudan TLS (uygulama içinde):** desteklenmez; vekil kullanın.

Güvenlik duvarı: dışarıya yalnızca 80/443 (vekil). PostgreSQL ana makineye **hiç açılmaz** (compose'da `ports` yok); bunu değiştirmeyin.

## 5. Günlük, izleme, süreç yönetimi
- Günlükler JSON satırlarıdır, zaman damgası ISO biçimli: `docker compose logs -f app`. Kapsayıcı başına 10 MB × 5 dosya ile döndürülür (compose'da `logging`).
  İstek günlüğünde başlıklar/gövde yoktur; parola, çerez ve kapı ekranı anahtarı (`Authorization` başlığı) günlüğe girmez. `/api/health` isteği günlüğe yazılmaz.
- `GET /api/health` → `200 {"status":"ok","database":"up"}`; veritabanı kopukken `503`. Dış izleme (Uptime Kuma, cron+curl vb.) bu adresi dakikada bir yoklasın.
- `restart: unless-stopped`: süreç çökerse veya sunucu yeniden başlarsa otomatik kalkar (Docker servisi açılışta çalışmalı: `systemctl enable docker`).
  Docker "unhealthy" kapsayıcıyı **kendiliğinden yeniden başlatmaz**; bu yüzden dış izleme önerilir. Veritabanı geçici kopsa uygulama kendini toparlar (503 → 200).
- Hız sınırlayıcı bellek içidir: uygulamayı yeniden başlatmak sayaçları sıfırlar. Tek örnek çalıştırın (`docker compose up --scale app=2` yapmayın).

## 6. Yedekleme
Betikler `scripts/` altındadır (bash gerekir). Yedek = `pg_dump -Fc` (sıkıştırılmış, tek dosya); içinde kullanıcılar, parola özetleri, oturum özetleri, kapı ekranı anahtar özetleri ve rezervasyonlar vardır: **gizli tutun** (`chmod 600` otomatik).

```bash
./scripts/backup.sh                                   # backups/toplanti-YYYYMMDD-HHMMSS.dump; arşivi doğrular
KEEP_DAYS=30 BACKUP_DIR=/mnt/yedek ./scripts/backup.sh
```
`KEEP_DAYS` (varsayılan 14) günden eski `toplanti-*.dump` dosyaları silinir; yedek başarısızsa hiçbir şey silinmez ve çıkış kodu ≠ 0 olur.

### Zamanlama (cron)
Tek komutla kurun (root gerekir; varsa üzerine yazar):
```bash
sudo ./scripts/install-cron.sh --dry-run     # önce ne yazacağını görün
sudo ./scripts/install-cron.sh               # kur
```
Kurduğu şey (`/etc/cron.d/toplanti-yedek`): **her gece 03:15 yedek** + **her pazar 03:45 geri yükleme tatbikatı**, çıktılar `/var/log/toplanti-yedek.log` dosyasına (haftalık döndürülür).
İsteğe bağlı ayarlar: `BACKUP_TIME="30 2"` (dakika saat), `KEEP_DAYS=30`, `BACKUP_DIR=/mnt/yedek`, `MAILTO=siz@ornek.com` (sunucuda e-posta gönderimi kuruluysa hata çıktısını postalar), örn. `sudo KEEP_DAYS=30 ./scripts/install-cron.sh`.
Kaldırmak için `sudo ./scripts/install-cron.sh --remove` (yedek dosyalarına dokunmaz). **Cron servisi çalışmıyorsa yedek de çalışmaz**; betik bunu denetleyip uyarır
(Rocky/Alma/RHEL: `dnf install -y cronie && systemctl enable --now crond`; Debian/Ubuntu: `apt install -y cron`).
Kurulumdan sonra ertesi gün `tail /var/log/toplanti-yedek.log` ve `ls -lt backups/` ile gerçekten çalıştığını görün. **Sessizce başarısız olan yedek yedek değildir**; hata çıktısı için `MAILTO` ya da günlüğü izleyen bir araç kullanın.

### Sunucu dışı kopya (şart sayın)
Yedekler aynı diskte durursa disk/sunucu kaybında birlikte gider. Gece yedeğinden sonra başka bir makineye/depoya kopyalayın, ör.:
`rsync -a --delete-after /opt/toplanti-odasi/backups/ yedek@baska-sunucu:/srv/toplanti/` veya `rclone sync`. Bulut ya da paylaşılan alana atıyorsanız şifreleyin (`age`/`gpg`).

## 7. Geri yükleme ve tatbikat
**Geri yükleme tatbikatı** canlı sisteme dokunmaz: en yeni yedeği geçici bir veritabanına açar, tabloları, Türkçe harmanlamayı ve çakışma kısıtını denetler, geçici veritabanını siler.
```bash
./scripts/restore-test.sh                     # en yeni yedek
./scripts/restore-test.sh backups/toplanti-20261113-031501.dump
# beklenen son satır: "TATBİKAT BAŞARILI"; aksi halde çıkış kodu ≠ 0
```
İlk kurulumdan sonra bir kez elle çalıştırın, sonra haftalık cron'a bağlayın. Üç ayda bir de **gerçek** bir geri yükleme (aşağıdaki "yeni sunucuda") denemeniz önerilir.

**Canlı sistemi bir yedeğe döndürmek** (ör. yanlışlıkla toplu silme):
```bash
./scripts/restore.sh --latest                                   # en yeni yedek ("evet" onayı ister; pre-restore-* dosyaları seçilmez)
./scripts/restore.sh backups/toplanti-20261113-031501.dump     # belirli bir dosya: önce `ls -lt backups/` ile gerçek adı bulun (örnekteki ad size ait değildir)
```
Sıra: arşivi doğrular → uygulamayı durdurur → mevcut durumun güvenlik yedeğini `backups/pre-restore-*.dump` olarak alır → veritabanını silip yeniden oluşturur → tek transaction'da geri yükler → uygulamayı başlatır.
Yedekten **sonra** yapılan rezervasyonlar ve değişiklikler kaybolur; güvenlik yedeği yanlış yedeği seçtiyseniz geri dönmek içindir. Yedek **bu sürümden eskiyse** bekleyen migration'lar açılışta otomatik uygulanır; **daha yeni** bir sürümden alınmışsa önce uygulamanın o sürümünü kurun.
Geri yüklenince tüm oturumlar yedekteki hâliyle geçerli kalır; parolası değişmiş/pasifleştirilmiş kullanıcılar için yedek anındaki durum geçerlidir.

**Yeni sunucuda (felaket sonrası):**
```bash
# Docker kurun, proje klasörünü ve yedek dosyasını getirin, .env oluşturun (POSTGRES_PASSWORD yeni olabilir)
docker compose up -d db                       # yalnızca veritabanı; app'i henüz başlatmayın
./scripts/restore.sh --skip-safety-backup /yol/toplanti-....dump
docker compose ps                             # app healthy
```
(`restore.sh` en sonda uygulamayı başlatır. `BOOTSTRAP_ADMIN_*` doluysa ve yedek boş değilse yönetici açılmaz; mevcut kullanıcılarla girilir.)

> **Veriyi silen komutlar:** `docker compose down -v` ve `docker volume rm toplanti_pgdata` veritabanını yok eder. Normal durdurma: `docker compose down` (volume kalır).

## 8. Güncelleme ve geri alma
```bash
# yeni sürümün dosyalarını klasöre koyun (git pull / zip'i üzerine açın; .env ve backups/ korunur)
./scripts/update.sh        # yedek → mevcut imajı 'previous' etiketle → derle → başlat → "healthy" bekle
```
Migration'lar açılışta otomatik uygulanır ve **yalnızca ileri** yöndedir (geri alma betiği yoktur).

**Geri alma:**
- *Uygulama açılmıyor / hatalı, veri sorunu yok:* `APP_TAG=previous docker compose up -d` (önceki imaj). Yeni sürüm migration uyguladıysa eski kod yeni şemayla çalışmayabilir; çalışmazsa bir alttaki yolu izleyin.
- *Veri/şema da geri dönmeli:* eski sürümün dosyalarını yeniden koyun, `docker compose build`, ardından `./scripts/restore.sh backups/<update.sh'in aldığı yedek>.dump`. (Güncellemeden sonraki veriler kaybolur.)

PostgreSQL ana sürüm yükseltmesi (16 → 17) otomatik değildir: yedek alın, yeni sürümle **yeni** volume'da başlatıp `restore.sh` ile yükleyin. İmaj etiketini kendiliğinden `postgres:17`'ye çevirmeyin (volume 16 biçimindedir, db açılmaz).

## 9. Sertleştirme gözden geçirmesi
Yapılanlar / durumlar:
- Kapsayıcı kök değil (`node` kullanıcısı), `read_only` dosya sistemi, `cap_drop: ALL`, `no-new-privileges`; veritabanı ağa kapalı; imajda geliştirme bağımlılığı yok (81 paket, `npm audit` 0 açık).
- Sırlar: `.env` (`chmod 600`) imaja girmez (`.dockerignore`), günlüklere yazılmaz.
- Uygulama düzeyi: çerez httpOnly/SameSite=Lax (+`Secure`), `Origin` denetimi, yalnızca JSON, hız sınırları, CSP, oturum/parola/anahtar özetleri (bkz. KARAR-004, 010).
- **Bilinen sınırlar (kabul edilmiş):** hız sınırlayıcı bellek içi ve tek süreç; HSTS ve TLS vekilin işidir (örneklerde var); uygulama kendisi e-posta/uyarı göndermez (izleme dışarıdan); `TRUST_PROXY` sayı kipi, vekili atlayıp doğrudan bağlanana karşı koruma vermez → portu kapalı tutun ya da liste kipini kullanın (§4).
- Önerilir (kapsam dışı): sunucuda otomatik güvenlik güncellemeleri (`unattended-upgrades`), SSH anahtar girişi, disk şifrelemesi, düzenli `docker compose pull`/`build --pull` (taban imaj güncellemeleri için aylık `update.sh`).

## 10. Kurulum doğrulama listesi (ilk kurulumdan sonra)
**Önce otomatik kısmı çalıştırın** (kullanıcıların kullanacağı gerçek adresle; vekil/TLS/Host ayarları ancak böyle sınanır):
```bash
SMOKE_USER=admin SMOKE_PASSWORD='GERÇEK-PAROLANIZI-YAZIN' ./scripts/smoke-test.sh --url https://rezervasyon.ornek.com --docker
```
Denetler: sağlık ve veritabanı, arayüz + `/panel`, güvenlik başlıkları (CSP, nosniff, HSTS), yabancı `Origin`'in reddi, **vekilin `Host` başlığını iletmesi**,
JSON dışı içerik türü, **sahte `X-Forwarded-For` ile hız sınırı atlatılamaması** (`TRUST_PROXY`), çerez nitelikleri (HttpOnly/SameSite/Secure), oturum + çıkış;
`--docker` ile ayrıca: kapsayıcılar healthy, kök olmayan kullanıcı, salt-okunur dosya sistemi, PostgreSQL ana makineye kapalı, uygulama portu yalnızca yerel, `.env` izinleri, `BOOTSTRAP_ADMIN_*` silinmiş mi.
Hata varsa çıkış kodu 1'dir ve her `✗` satırı düzeltme ipucu verir. Not: hız sınırı denemesi "smoke-xxxx" adlı var olmayan bir hesapla 8 başarısız giriş yapar (işlem kaydında görünür; `--skip-ratelimit` ile atlanır).
Betik geliştirme ortamında 3 senaryoyla sınandı: doğru kurulum (geçer), eski `TRUST_PROXY` açığı (yakalar), `Host` iletmeyen vekil (yakalar). Docker kısmı (`--docker`) **denenmedi**.

Makinenin yapamadığı, elle bakılacak kalanlar:
- [ ] Tarayıcıdan HTTPS adresiyle giriş yapabiliyorsunuz; bir rezervasyon oluşturup iptal edebiliyorsunuz.
- [ ] Aynı odaya çakışan ikinci rezervasyon "oda dolu" diyor.
- [ ] **Gerçekten farklı bir bilgisayardan** yanlış parolayla 6 kez denedikten sonra, ilk bilgisayardan giriş **etkilenmiyor** (`TRUST_PROXY` sayısı doğru; duman testi tek kaynaktan çalıştığı için bunu ayıramaz).
- [ ] `docker compose restart app` sonrası oturum açık kalıyor (oturumlar veritabanında); `sudo reboot` sonrası sistem kendiliğinden kalkıyor.
- [ ] `./scripts/backup.sh` ve `./scripts/restore-test.sh` başarılı; cron eklendi; sunucu dışı kopya çalışıyor.
- [ ] Dış izleme `/api/health` adresini yokluyor ve bir kesintide size haber veriyor (izlemeyi bir kez bilerek durdurup deneyin).
- [ ] Bir kapı ekranı tableti eşleştirildi ve ağ kesilince "Bağlantı yok" uyarısı veriyor (`docs/KAPI-EKRANI-KURULUM.md`).

## 11. Sorun giderme
| Belirti | Olası neden / çözüm |
|---|---|
| `app` sürekli yeniden başlıyor, günlükte "Geçersiz yapılandırma" | `.env` değeri hatalı (`docker compose logs app`) |
| "password authentication failed" | `POSTGRES_PASSWORD` sonradan değişti (bkz. §2 notu) |
| "Migration başarısız (003…)" / harmanlama hatası | PostgreSQL ICU'suz (alpine vb.); `postgres:16-bookworm` kullanın |
| Giriş yapılıyor ama oturum hemen düşüyor | HTTP'de `COOKIE_SECURE=true`; ya da vekil `X-Forwarded-Proto`/HTTPS'i yanlış yönlendiriyor |
| Tüm yazma işlemleri 403 `CROSS_ORIGIN_BLOCKED` | Vekil `Host` başlığını değiştiriyor; `proxy_set_header Host $host` |
| Herkes aynı anda "çok fazla deneme" alıyor | Vekil var ama `TRUST_PROXY=false`; ya da sayı eksik (iki vekil varken `1`): günlükte `remoteAddress` hep vekil adresi görünür |
| Açılışta "TRUST_PROXY: geçersiz değer" | `false`, sayı (1-10) ya da IP/CIDR listesi yazın (§4) |
| `app` başlamıyor, `read-only file system` hatası | Kapsayıcı sertleştirmesi denenmemiş bir yazma yoluna çarptı: `docker-compose.yml`'de `read_only: true` satırını geçici kaldırıp günlükteki yolu bildirin |
| `docker compose exec` betiklerde "service db is not running" | Betikleri proje klasöründen çalıştırın ve `db` ayakta olsun |
| Saatler yanlış | Sunucu NTP'si; Ayarlar'daki saat dilimi |
| Kapı ekranı bağlanmıyor | `docs/KAPI-EKRANI-KURULUM.md` |

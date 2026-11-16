# Yol haritası ve iş listesi

Durum: **v0.6.4** · Son güncelleme: 15 Kasım 2026. Bir işi alırken GitHub'da Issue açıp kendinize atayın. Ayrıntılı bağlam için `HANDOFF.md`, kararlar için `docs/KARARLAR.md`.

## ✅ Tamamlanan (testli)
1-6. İskelet, kimlik doğrulama, kullanıcı/bina/oda/kapatma, **rezervasyon motoru** (çakışma koruması veritabanında), web arayüzü (takvim, boş odalar, yönetim), **kapı ekranı** (token'lı), Docker Compose + yedek/geri yükleme/tatbikat + kurulum dokümanları.
Doğrulama: 275 API testi (gerçek PostgreSQL), 55 web testi, 6 Playwright E2E senaryosu (axe erişilebilirlik: 0 ihlal). Gerçek bir Linux/Docker sunucusunda doğrulananlar: imaj derleme, healthy, salt-okunur dosya sistemi, `backup.sh`/`restore-test.sh`/`restore.sh`, duman testinin HTTP bölümü.

## 🚧 Devam eden: kapı ekranı eşleştirme kodu + çevrimdışı ekran listesi
**Amaç:** her müşterinin oda sayısı farklı; tabletler için gizli uzun bağlantı/QR yerine, Chromecast gibi **ekrandaki kısa kodu yönetimden odaya bağlama**. Tasarım: KARAR-015.

| Parça | Durum |
|---|---|
| Migration 006 (`panel_pairings`, `rooms.panel_last_seen_*`) | ✅ |
| API: `POST /panel/pairings`, `GET /panel/pairing`, `GET /panel/pairings/lookup`, `POST /panel/pairings/claim`, `GET /panel/screens` | ✅ (31 test, mutasyonla doğrulandı) |
| Son görülme yazımı (`/panel/state`, 30 sn kısıtlı) | ✅ |
| **Tablet ekranı:** `/panel` anahtarsız açılınca büyük kod gösterir, 3 sn'de bir yoklar, eşleşince normal panele geçer; süre dolunca kodu yeniler; geçersiz anahtarda otomatik yeni kod | ⏳ |
| **Yönetim → "Kapı ekranları" sekmesi:** tablo (oda, durum rozeti çevrimiçi/çevrimdışı/hiç bağlanmadı/ekran yok, son görülme, IP), özet sayıları, 30 sn'de bir yenileme, sorunlular üstte | ⏳ |
| **"Ekranı eşleştir" penceresi:** kod yaz → ekran bilgisi (IP/tarayıcı) → oda seç → onay (odada ekran varsa "yenisi eskisini devre dışı bırakır" uyarısı) | ⏳ |
| Oda düzenleme penceresine "Ekranı eşleştir" kısayolu | ⏳ |
| E2E: tablet bağlamı kod gösterir → yönetici bağlar → tablet odaya döner; ekran listesi çevrimiçi/çevrimdışı | ⏳ |
| axe: yeni sekme ve pencereler | ⏳ |
| Dokümanlar: `KAPI-EKRANI-KURULUM.md` (kod yöntemi birincil, bağlantı/QR yedek), `KURULUM.md` | ⏳ |
| `lib` saf mantık + vitest (kod biçimi, "x dk önce" metni) | ⏳ |

## 🔎 Gerçek ortamda doğrulanması gerekenler (Docker/sunucu gerekir)
- `./scripts/smoke-test.sh --docker` **gerçek parolayla** (giriş/çerez bölümü henüz görülmedi).
- `sudo ./scripts/install-cron.sh` gerçek sunucuda; ertesi gün `/var/log/toplanti-yedek.log` ve yeni yedek dosyası.
- `./scripts/update.sh` + geri alma (`APP_TAG=previous`).
- nginx/Caddy + TLS ve `TRUST_PROXY=1` ile gerçek vekil (`deploy/` örnekleri).
- Gerçek tablet/ekranla kiosk kurulumu (Fully Kiosk, iPad Guided Access; iiyama/Samsung Tizen). **Arayüz Chrome 111+ gerektirir**; daha eski gömülü tarayıcılar için "uyumluluk derlemesi" (Vite `build.target` düşürme) ayrı bir iştir.
- **GitHub Actions ilk çalıştırma (16 Kasım):** `test` (275 API + 55 web testi) ve `docker` (imaj derleme) **yeşil**. `shellcheck` kırmızıydı: CI'daki shellcheck 0.9.0, yerel 0.11.0'dan sıkı; kasıtlı kalıplar (`cat dosya | pgrun`, vb.) `scripts/.shellcheckrc` ile gerekçeleriyle muaf tutuldu (0.9.0 ve 0.11.0 ile yerelde doğrulandı; **GitHub'da yeşile döndüğü henüz görülmedi**).
- GitHub, `actions/checkout@v4` ve `setup-node@v4` için "Node 20 kullanımdan kalkıyor" uyarısı veriyor (zararsız, GitHub zorla Node 24'te çalıştırıyor). Yeni ana sürümlere geçiş küçük bir iştir; sürümün var olduğunu doğrulayıp yapın.

## 💡 İsteğe bağlı iyileştirmeler (iyi ilk işler)
- Başlangıç mesajları düz metin (`console.log`), diğer günlükler JSON: tek biçime getir.
- Toast birikmesi, tarih alanı yerel biçim, takvimde çok sayıda oda için sütun genişliği.
- Kapı ekranı: ekran yakma (burn-in) önlemi; çok odalı **lobi/genel durum ekranı** (tüm odaların özeti).
- Eski tarayıcılar için derleme hedefini düşürme (iiyama/Samsung eski modeller) ve gerçek cihazda doğrulama.
- Kullanıcıyı kalıcı silme (yalnızca hiç rezervasyonu/işlemi olmayanlar için; bkz. KARAR-013).
- ESP32 + e-paper ekran için örnek istemci (`GET /api/panel/state` JSON'u ~1 KB; ayrıntı HANDOFF/sohbet notları).

## 🗄️ Backlog (kapsam dışı; kurucu isteyene kadar yapılmaz)
Tekrarlayan rezervasyon (`series_id` hazır), e-posta bildirimi, yönetici adına rezervasyon, takvim entegrasyonları, kalıcı hız sınırı/oturum listesi, işlem kaydı saklama süresi.

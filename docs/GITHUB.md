# GitHub'a yükleme ve ekiple çalışma (proje sahibi için)

## 1. Depoyu oluşturma (bir kez)
1. github.com → **New repository**. Ad: `toplanti-odasi`. **Private** seçin (arkadaşlarınızı sonra davet edersiniz; yayına açmak istiyorsanız önce lisans kararını verin, aşağıya bakın). "Add a README / .gitignore / license" kutularını **işaretlemeyin** (projede hazır).
2. Projeyi bilgisayarınızda bir klasöre çıkarın ve içine girin. **`.env` dosyanız varsa klasörde kalabilir; `.gitignore` onu yoksayar.**
3. Terminalde:
   ```bash
   git init -b main
   git add .
   git status            # .env, backups/, *.dump ASLA listede olmamalı; olmadığını gözle kontrol edin
   git commit -m "İlk sürüm: toplantı odası rezervasyon sistemi v0.6.4"
   git remote add origin https://github.com/KULLANICI-ADINIZ/toplanti-odasi.git
   git push -u origin main
   ```
   Push sırasında parola istenirse **GitHub hesap parolası çalışmaz**; bir *Personal Access Token* (Settings → Developer settings → Tokens, "repo" yetkisi) ya da SSH anahtarı kullanın, ya da [GitHub CLI](https://cli.github.com) ile `gh auth login`.
4. **Windows'ta betikler:** komut satırı betikleri (`scripts/*.sh`) Linux'ta çalışır. `.gitattributes` satır sonlarını LF'ye sabitler. Çalıştırma izni gerekirse: `git update-index --chmod=+x scripts/*.sh`.

## 2. Arkadaşlarınızı davet etme
Depo → **Settings → Collaborators → Add people** (kullanıcı adı/e-posta). Yazma (Write) yetkisi yeterlidir.

## 3. Önerilen depo ayarları (Settings)
- **Branches → Add branch protection rule** (`main`): *Require a pull request before merging* (1 onay), *Require status checks to pass* (CI işleri: `test`, `docker`, `shellcheck`), doğrudan push'u kapatın.
- **Code security**: *Secret scanning* ve *Push protection* açık olsun (parola/anahtar yanlışlıkla push edilirse engeller). *Dependabot alerts* açın.
- **Issues** açık kalsın; `docs/YOL-HARITASI.md`'deki maddeleri Issue'ya çevirip etiketleyin (`devam-eden`, `iyi-ilk-is`, `doğrulama-gerekli`). İsterseniz **Projects** ile basit bir pano açın.
- **Actions**: ilk push'tan sonra *Actions* sekmesinde CI'ın çalıştığını görün. İş akışı geliştirme ortamında denenmediği için ilk seferde kırmızı çıkabilir; hata günlüğünü okuyup düzeltin.

## 4. Lisans (karar sizin)
Depoya **lisans koymadım**. Lisans yoksa kod "tüm hakları saklı" sayılır; ekip arkadaşları yalnızca sizin izninizle kullanabilir. Özel/kurum içi kullanacaksanız bu yeterlidir. Açık kaynak yapmak isterseniz GitHub'da *Add file → Create new file → `LICENSE`* yazıp şablon seçin (MIT en yaygın; kurumsal müşterilere ticari satış planınız varsa önce bir uzmana danışın).

## 5. İlk gün listesi
- [ ] `git status` temiz ve `.env`/`backups/` yok → push.
- [ ] CI'ın ilk çalıştırması yeşil (değilse düzelt).
- [ ] Branch protection + secret scanning açık.
- [ ] Arkadaşlar depoyu klonlayıp `README.md` → "Geliştirme ortamı" ile kurup `npm test`'i yeşil gördü.
- [ ] `docs/YOL-HARITASI.md` maddeleri Issue olarak açıldı ve paylaşıldı.

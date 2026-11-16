# Uçtan uca (E2E) deneme betikleri

Gerçek tarayıcıda (Playwright + Chromium) çalışan, **CI'a bağlı olmayan** el yapımı senaryolar.
Geliştirme sandbox'ında (Claude) yazıldı; yollar `/home/claude/...` ve `/tmp/...` varsayar, kendi ortamınızda uyarlayın.

Gereksinimler: PostgreSQL 16 (kullanıcı `rooms` / parola `rooms_dev`), derlenmiş API ve web (`npm run build`),
Python 3 + `playwright` (`pip install playwright && playwright install chromium`).

```bash
./e2e/fresh_e2e.sh                 # rooms_e2e veritabanını sıfırlar, sunucuyu 3333'te başlatır, örnek veriyi yükler
python3 e2e/e2e_kullanici.py       # giriş, takvim, rezervasyon, çakışma, iptal, mobil, koyu tema (ekran görüntüleri /tmp/shots)
./e2e/fresh_e2e.sh                 # her çalıştırmadan önce sıfırla (betikler veri bırakır)
python3 e2e/e2e_yonetici.py        # kullanıcı ekleme, zorunlu parola, gizlilik ayarları, oda/kapatma, pasifleştirme, işlem kaydı
```

Diğer betikler:
```bash
python3 e2e/e2e_panel.py            # kapı ekranı: bağlantı/QR, durumlar, iptal, kesinti, dikey tablet (+ axe taraması)
python3 e2e/e2e_erisilebilirlik.py  # tüm sayfa ve pencereler için axe-core (açık+koyu tema); CSP için bypass_csp kullanır
```
**ÖNEMLİ:** betikler derlenmiş çıktıyı çalıştırır; kaynak değiştirdiyseniz önce `npm run build`.

Notlar:
- Betikler çalıştırmadan önce `fresh_e2e.sh` ister; önceki çalışmanın rezervasyonları sonraki tıklamaları bozar.
- Beklenen tek konsol hatası: bilerek tetiklenen çakışma testindeki `409`.
- Örnek verideki tarihler "yarın" (İstanbul saati) olarak üretilir.
- `e2e_parola_sifirlama.py`: Yönetim → Kullanıcılar → Parola sıfırla (elle parola, kısa parola reddi, geçici parola, elle parolayla giriş ve zorunlu değişim).
- `e2e_pano.py`: kapı ekranı bağlantısı "Kopyala" düğmesi: güvenli bağlam (gerçek pano), HTTP taklidi (eski yol), pano tamamen yoksa uyarı.

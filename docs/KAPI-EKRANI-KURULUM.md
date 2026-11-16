# Kapı ekranı (tablet) kurulum notları

Oda kapısındaki tablet, odanın **boş / dolu / kapalı** durumunu, şimdiki ve sonraki toplantıyı ve günün gündemini gösterir.
Oturum açmaz; yalnızca o odaya özel gizli bir bağlantıyla çalışır. Tabletten rezervasyon yapılmaz (kapsam dışı).

> Üretici menü adları (Android, Fully Kiosk, iPadOS) sürümden sürüme değişir; aşağıdakiler **yön gösterici**dir, bu belge yazılırken tabletle denenmemiştir.

## 0. HTTP (yerel ağ, TLS'siz) kurulumunda bilmeniz gerekenler
Sunucuyu `http://192.168.1.144:3009` gibi HTTPS olmayan bir adresle kullanıyorsanız (KURULUM.md §4-B):
- **Ekranı açık tutma (Wake Lock) çalışmaz.** Tarayıcılar bu özelliği yalnızca HTTPS/localhost'ta verir; panel bunu sessizce atlar. Tabletin ekranı kararmasın diye **cihaz ayarlarından** ekran zaman aşımını kapatın (Android: Ekran zaman aşımı "en uzun"/geliştirici seçeneklerinde "Açık kal"; Fully Kiosk: *Keep Screen On*; iPad: Otomatik Kilit "Hiçbir Zaman"). Bu yüzden HTTP'de **Fully Kiosk Browser** öneririz.
- **Yönetimdeki "Kopyala" düğmeleri** HTTP'de tarayıcı panosunu kullanamaz; panel eski yöntemi dener, olmazsa "elle kopyalayın" uyarısı gösterir (metne tek tıkla tümü seçilir). QR kodu bundan etkilenmez.
- Chrome adres çubuğunda "Güvenli değil" yazar; bu beklenen ve kiosk kipinde görünmez. Yönetim arayüzüne tabletin kullanacağı adresle (`http://192.168.1.144:3009`) girip bağlantıyı **o adresle** üretin.
- Anahtar bu durumda ağda **şifresiz** gider (tabletten sunucuya her yoklamada). Yalnızca güvendiğiniz bir ağda kabul edin; HTTPS'e geçince bağlantıyı yenileyip tableti yeniden eşleştirin.

## 1. Bağlantıyı üretme
1. **Önemli:** Yönetim arayüzüne tabletin kullanacağı **gerçek adresle** (ör. `https://rezervasyon.ornek.com`) girin. Bağlantı, tarayıcının o anki adresinden üretilir;
   `http://127.0.0.1:3000` ile girerseniz tablet için işe yaramaz bir bağlantı çıkar.
2. Yönetim → **Binalar ve odalar** → odayı açın → **Kapı ekranı** → **Bağlantı oluştur**.
3. Açılan pencerede bağlantı (`https://…/panel#…`) ve **QR kodu** görünür. **Yalnızca bu an gösterilir**; kapatırsanız kurtaramazsınız (yalnızca özeti saklanır). Kaybolursa "Bağlantıyı yenile" ile yenisini üretin (eskisi anında geçersiz olur).
4. Gerekirse oda için kapı ekranında **başlık gösterimi**ni ayarlayın (Ayarlar'daki kurum değeri ya da oda bazında). Gizli (`isPrivate`) toplantıların başlığı hiçbir zaman gösterilmez; sahip adı ve açıklama panele hiç gönderilmez.

## 2. Tabletle eşleştirme
Tablette tarayıcıyla bağlantıyı açın (QR'ı kamerayla okutun ya da bağlantıyı yazın/yapıştırın). Ekran açıldığında anahtar adres çubuğundan silinir ve **cihazda saklanır**; sonraki açılışlarda bağlantı gerekmez.
Bağlantı geçersizse ekran "Bağlantı geçersiz" der ve yapıştırma alanı gösterir. Tarayıcı verisi (site verisi/çerezler) silinirse eşleştirme kaybolur, yeniden eşleştirin.

## 3. Kiosk kipi (kullanıcıların başka sayfaya geçmesini engelleme)
Seçenekler (biri yeter):
- **Android + Fully Kiosk Browser** (ücretli lisans; en esneği): *Start URL* olarak panel bağlantısını (`#anahtar` dahil) girin. Böylece tarayıcı verisi silinse bile ekran kendini yeniden eşleştirir.
  Ayarlarda: tam ekran/kiosk kilidi, ekranı açık tut, **ağ/başlangıçta otomatik yenile**, tablet açılınca uygulamayı otomatik başlat, ayarlar için PIN. (Bağlantıdaki anahtar uygulama ayarlarında saklanır: ayar PIN'ini korumalı tutun.)
- **Android + Chrome:** menüden "Ana ekrana ekle" ile tam ekran kısayol; kiosk kilidi için Android'in *ekran sabitleme* (screen pinning) özelliği ya da bir MDM.
- **iPad:** Safari'de açıp *Ana Ekrana Ekle*; **Guided Access** (Erişilebilirlik) ile tek uygulamaya kilitleyin; Otomatik Kilit'i **Hiçbir Zaman** yapın. Kurumsal filoda MDM'in *Tek Uygulama Kipi* daha sağlamdır.

Panel kendi başına: tarayıcı destekliyorsa ekranı açık tutar (Wake Lock), 15 sn'de bir güncellenir, sunucu sürümü değişirse kendini yeniler, yatay/dikey düzeni otomatik ayarlar.
Yine de cihaz ayarlarından **ekran zaman aşımını kapatın** ve otomatik güncellemeleri/bildirimleri kısıtlayın (bildirim balonu ekranı örter).

## 4. Saat ve ağ
- Tabletin **tarih/saat/saat dilimi otomatik** olmalı. Panel sunucu saatiyle farkı düzeltir, ama büyük sapmalar yine de kafa karıştırır.
- Wi-Fi: mümkünse sabit/ayrılmış IP ya da DHCP rezervasyonu, "bağlı kal" (uyku modunda Wi-Fi'ı kesmeme) ayarı. Tablet erişilebilir **alan adını** çözebilmeli (iç DNS) ve TLS sertifikasına güvenmeli (iç CA kullanıyorsanız kök sertifikayı tablete kurun).
- Ağ kesilirse ekran son durumu gösterir ve **45 sn** sonra "Bağlantı yok" uyarısı çıkar; ağ gelince kendiliğinden toparlanır. Uyarı kalıcıysa tabletin Wi-Fi'ına ve sunucunun `/api/health` adresine bakın.

## 5. Anahtar yönetimi
- **Yenileme:** Binalar ve odalar → oda → Kapı ekranı → *Bağlantıyı yenile*. Eski anahtar anında geçersiz olur; tableti yeni bağlantıyla yeniden eşleştirin. Tablet çalındı/kayboldu ya da bağlantı yanlış kişiye gitti ise yenileyin veya **Devre dışı bırak**.
- Anahtar yalnızca o odanın durumunu okur (yazma yetkisi yok, sahip adı/açıklama görmez). Yine de bağlantıyı e-posta/sohbetle yaymayın; QR ile doğrudan tablete aktarın.
- Hatalı anahtar denemeleri IP başına 15 dakikada 30 ile sınırlıdır; geçerli yoklamalar sınırlanmaz (aynı ofis ağındaki birçok tablet sorun olmaz). Ters vekil arkasında `TRUST_PROXY` ayarlı olmalıdır (örn. `1`) (bkz. KURULUM.md §4), yoksa tüm tabletler tek IP gibi görünür.

## 6. Pil ve ekran ömrü
- Sürekli şarjda tutulan tabletlerde pil şişebilir: mümkünse **şarj sınırı** (%80) özelliği olan cihaz seçin ya da akıllı prizle zamanlayın. Havalandırması olan, ısınmayan bir konum seçin.
- Ekran yanması (burn-in): OLED ekranlarda sabit görüntü iz bırakabilir; LCD tabletler tercih edin. Gerekirse gece saatlerinde ekranı kapatan zamanlayıcı (Fully Kiosk'ta mevcut) kullanın. Uygulamada yanma önlemi yoktur (HANDOFF "küçük cila adayları").

## 7. Sorun giderme
| Belirti | Çözüm |
|---|---|
| "Bu ekran eşleştirilmemiş" | Bağlantıyla yeniden eşleştirin (tarayıcı verisi silinmiş olabilir) |
| "Bağlantı geçersiz" | Anahtar yenilenmiş ya da iptal edilmiş; yönetimden yeni bağlantı üretin |
| "Bağlantı yok" uyarısı | Wi-Fi, DNS, sertifika güvenilirliği; sunucuda `/api/health` |
| Saat/durum yanlış | Tabletin otomatik saat ayarı, odanın saat dilimi (Ayarlar) |
| Ekran kararıyor | Zaman aşımı/Guided Access/Fully "ekranı açık tut" ayarları |
| Bağlantıyı bildiğiniz halde açılmıyor | Bağlantı `https://` ve doğru alan adıyla mı? (Yönetim arayüzüne yanlış adresle girip ürettiyseniz yenileyin) |

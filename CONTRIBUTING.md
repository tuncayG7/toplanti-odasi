# Katkı rehberi

Bu proje birkaç kişinin birlikte geliştirdiği küçük bir kurum içi uygulamadır. Kurallar bilerek hafif tutuldu; amaç **sistemi bozmadan hızlı ilerlemek**.

## 1. Başlamadan önce okuyun (15 dk)
1. [`README.md`](README.md): ne olduğu ve nasıl çalıştırıldığı.
2. [`docs/KARARLAR.md`](docs/KARARLAR.md): **neden böyle yapıldığı.** Bir şeyi değiştirmeden önce ilgili kararı okuyun; kararı değiştirmek istiyorsanız önce bir Issue açıp konuşun.
3. [`docs/YOL-HARITASI.md`](docs/YOL-HARITASI.md): şu an ne yapılıyor, hangi işler boşta.

## 2. Geliştirme ortamı
`README.md` → "Geliştirme ortamı". Özet: Node 22, PostgreSQL 16 (**ICU'lu**), `cp .env.example .env`, `npm install`, `npm test`.
`.env.example` ve testlerdeki parolalar (`rooms_dev`, `Yonetici-2026` vb.) yalnızca **yerel geliştirme için uydurma** değerlerdir; gerçek sunucuda asla kullanılmaz.

## 3. Çalışma akışı
- `main` dalı her zaman çalışır durumda olmalı. **Doğrudan `main`'e push yok**; dal açıp Pull Request (PR) gönderin: `ozellik/kisa-ad`, `duzelt/kisa-ad`.
- PR'ı açmadan önce yerelde: `npm run typecheck && npm test` (CI de aynısını çalıştırır; kırmızı CI birleştirilmez).
- Bir PR **tek bir konu** içersin (küçük PR'lar hızlı incelenir). Başlık ve açıklama Türkçe olabilir.
- Başka biri aynı işi yapmasın diye işe başlamadan önce ilgili Issue'ya "bunu alıyorum" yazın.
- PR en az bir kişi tarafından incelenmeden birleştirilmez.

## 4. Kalite kuralları
- **Testsiz davranış değişikliği yok.** API değişiklikleri **gerçek PostgreSQL** ile test edilir (mock yok); çakışma korumasını veritabanı yapar, testler bunu doğrular. Güvenlikle ilgili bir değişiklik yapıyorsanız testin gerçekten bir şey yakaladığını kanıtlayın (kodu bilerek bozup testin başarısız olduğunu görün).
- **Arayüz metinleri ve hata mesajları Türkçe.** Türkçe ekler sayıya/ünlüye bağlıdır; emin değilseniz ek kullanmayan bir cümle kurun ("14:30" gibi).
- **Erişilebilirlik:** yeni bir ekran/pencere eklediyseniz `e2e/e2e_erisilebilirlik.py` (axe) kapsamına alın; 0 ihlal korunmalı.
- **Veritabanı değişikliği = yeni migration dosyası** (`apps/api/migrations/00N_ad.sql`, bir sonraki numara). **Var olan migration'ı asla düzenlemeyin** (canlı sistemlerde uygulanmıştır).
- **Betik (`scripts/*.sh`) değiştirdiyseniz** `cd scripts && shellcheck -x *.sh` çalıştırın. CI, yerel sürümünüzden daha sıkı olabilen shellcheck 0.9.0 kullanır; kasıtlı kalıplar `scripts/.shellcheckrc` içinde gerekçeleriyle belgelidir.
- **Her uçta backend yetki kontrolü** yapılır; arayüzde bir düğmeyi gizlemek güvenlik değildir.
- Yeni bir iş kuralı/mimari karar aldıysanız `docs/KARARLAR.md`'ye **KARAR-0NN** olarak ekleyin (neden, alternatifler, sınırlar).

## 5. Değiştirilmemesi gereken ürün kararları
Kurucu tarafından verilmiş kararlardır; değiştirmek için önce Issue açıp onay alın (ayrıntı: `HANDOFF.md` §10): **geçmişe rezervasyon yapılamaz**, başlık ve sahip adı için **gizlilik ayarları** vardır, görünüm **sade ve hızlıdır**, teknoloji **TypeScript + Fastify + düz SQL + PostgreSQL**, kapı ekranı **token'lıdır**, yönetici adına rezervasyon yoktur.

## 6. Güvenlik
- **Asla commit etmeyin:** `.env`, parola, anahtar, kapı ekranı bağlantıları, **veritabanı yedekleri** (`backups/`, `*.dump`). `.gitignore` bunları engeller; yine de `git status` ile bakın.
- Yanlışlıkla bir sır commit ettiyseniz: önce **o sırrı geçersiz kılın** (parolayı değiştirin, anahtarı yenileyin); depo geçmişinden silmek tek başına yetmez.
- Güvenlik açığı bulduysanız herkese açık Issue yerine proje sahibine **özel olarak** bildirin.

## 7. Yapay zekâ destekli geliştirme
Bu projenin büyük kısmı bir yapay zekâ asistanıyla (Claude) geliştirildi. `HANDOFF.md`, bir asistanın kaldığı yerden devam edebilmesi için yazılmış devir notudur; asistanla çalışacaksanız ona şunu söyleyin: *"Projede HANDOFF.md ve docs/KARARLAR.md dosyalarını oku, ortamı kur, testleri çalıştır, sonra 'Sıradaki işler'den devam edelim."* Asistanın ürettiği kod da aynı kurallara (test, PR, inceleme) tabidir; "yapay zekâ yazdı" gerekçesiyle incelemeyi atlamayın. Docker ve GitHub Actions gibi bazı parçalar geliştirme ortamında denenemediği için `docs/KURULUM.md` ve `docs/YOL-HARITASI.md` neyin gerçek ortamda doğrulandığını açıkça belirtir.

-- 003_turkish_collation: Türkçe'ye uygun büyük/küçük harf duyarsız tekillik ve sıralama (ICU)
--
-- lower() Türkçe I/ı ve İ/i kurallarını bilmez ("TOPLANTI" ile "Toplantı" farklı sayılır).
--   tr_ci   : büyük/küçük harf duyarsız eşitlik (I = ı, İ = i; i ≠ ı). Tekillik indekslerinde kullanılır.
--   tr_sort : aynı kurallar + sayısal sıralama ("Oda 2" < "Oda 10"). Listeleri sıralamak için kullanılır.
-- Not: PostgreSQL'in ICU desteğiyle derlenmiş olması gerekir (resmi postgres imajları ve Ubuntu paketleri destekler).

CREATE COLLATION tr_ci   (provider = icu, locale = 'tr-u-ks-level2',       deterministic = false);
CREATE COLLATION tr_sort (provider = icu, locale = 'tr-u-ks-level2-kn-true', deterministic = false);

DROP INDEX buildings_name_uq;
CREATE UNIQUE INDEX buildings_name_uq ON buildings (organization_id, (name COLLATE tr_ci));

DROP INDEX rooms_name_uq;
CREATE UNIQUE INDEX rooms_name_uq ON rooms (building_id, (name COLLATE tr_ci));

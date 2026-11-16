-- 004_privacy: başlık / sahip adı gizlilik ayarları
-- Kurum düzeyi: başkalarının rezervasyonlarında başlık ve sahip adı herkese açık mı?
-- (Sahibi ve yönetici her zaman görür.) Varsayılan: açık.
ALTER TABLE organizations
  ADD COLUMN show_titles_to_all boolean NOT NULL DEFAULT true,
  ADD COLUMN show_owners_to_all boolean NOT NULL DEFAULT true;

-- Rezervasyon düzeyi: "gizli" işaretli toplantının başlığı ve sahibi, kurum ayarından bağımsız olarak
-- sahibi ve yönetici dışındakilere gösterilmez (takvimde yalnızca "Dolu" görünür).
ALTER TABLE reservations ADD COLUMN is_private boolean NOT NULL DEFAULT false;

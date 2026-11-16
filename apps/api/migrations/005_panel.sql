-- 005_panel: oda kapısı ekranı için odaya özel erişim anahtarı
-- Anahtar veritabanında düz saklanmaz; yalnızca SHA-256 özeti tutulur (anahtar 256 bit rastgeledir).
ALTER TABLE rooms
  ADD COLUMN panel_token_hash       text,
  ADD COLUMN panel_token_created_at timestamptz;
CREATE UNIQUE INDEX rooms_panel_token_uq ON rooms (panel_token_hash) WHERE panel_token_hash IS NOT NULL;

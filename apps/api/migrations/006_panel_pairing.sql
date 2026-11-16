-- 006_panel_pairing: kapı ekranı eşleştirme kodu + çevrimdışı ekran takibi
--
-- Eşleştirme: tablet kimliksiz olarak bir eşleştirme isteği açar, sunucu kısa bir kod ve (yalnızca tablete verilen)
-- 256 bit rastgele anahtar üretir; veritabanında anahtarın yalnızca SHA-256 özeti tutulur. Yönetici kodu bir odaya
-- bağlayınca özet odanın panel_token_hash alanına kopyalanır; anahtarın kendisi hiçbir zaman ikinci kez dolaşmaz.
CREATE TABLE panel_pairings (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text        NOT NULL,
  token_hash  text        NOT NULL UNIQUE,
  created_ip  text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  room_id     uuid        REFERENCES rooms(id) ON DELETE SET NULL,
  claimed_at  timestamptz,
  claimed_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  -- Eşleşmemiş bir isteğin odası olamaz (oda silinirse room_id sonradan NULL olabilir; o yüzden tersi aranmaz).
  CHECK (claimed_at IS NOT NULL OR room_id IS NULL)
);
-- Aynı anda yalnızca bir bekleyen istek bir kodu kullanabilir (süresi dolan/eşleşen satırlar kodu serbest bırakır).
CREATE UNIQUE INDEX panel_pairings_active_code_uq ON panel_pairings (code) WHERE claimed_at IS NULL;
CREATE INDEX panel_pairings_created_idx ON panel_pairings (created_at);

-- Çevrimdışı ekran takibi: kapı ekranı her başarılı yoklamada (en çok 30 sn'de bir) bunları günceller.
ALTER TABLE rooms
  ADD COLUMN panel_last_seen_at timestamptz,
  ADD COLUMN panel_last_seen_ip text;

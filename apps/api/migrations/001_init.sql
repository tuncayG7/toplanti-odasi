-- 001_init: çekirdek şema (kurum, kullanıcı, bina, oda, rezervasyon, işlem kaydı)
-- Tüm zamanlar timestamptz (UTC) olarak saklanır; gösterim kurumun saat dilimine göre yapılır.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE organizations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text        NOT NULL,
  timezone            text        NOT NULL DEFAULT 'Europe/Istanbul',
  -- NULL = sınırsız. Yönetici ileride genel süre sınırı koyabilir.
  max_booking_minutes integer     CHECK (max_booking_minutes IS NULL OR max_booking_minutes > 0),
  -- Kapı ekranında toplantı başlığı varsayılan olarak gösterilsin mi?
  panel_show_titles   boolean     NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES organizations(id),
  username        text        NOT NULL CHECK (length(btrim(username)) > 0),
  full_name       text        NOT NULL CHECK (length(btrim(full_name)) > 0),
  password_hash   text        NOT NULL,
  role            text        NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active       boolean     NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_uq ON users (organization_id, lower(username));

CREATE TABLE buildings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES organizations(id),
  name            text        NOT NULL CHECK (length(btrim(name)) > 0),
  description     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX buildings_name_uq ON buildings (organization_id, lower(name));

CREATE TABLE rooms (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id      uuid        NOT NULL REFERENCES buildings(id),
  name             text        NOT NULL CHECK (length(btrim(name)) > 0),
  floor_label      text,                       -- ör. "Zemin", "2. Kat"
  capacity         integer     NOT NULL CHECK (capacity > 0),
  description      text,
  features         text[]      NOT NULL DEFAULT '{}',   -- ör. {ekran,kamera,beyaz tahta}
  is_active        boolean     NOT NULL DEFAULT true,
  -- NULL = kurum ayarını kullan
  panel_show_title boolean,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rooms_name_uq ON rooms (building_id, lower(name));

-- Odanın belirli bir aralıkta (bakım vb.) kullanıma kapatılması. ends_at NULL = süresiz.
CREATE TABLE room_closures (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    uuid        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz,
  reason     text,
  created_by uuid        REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX room_closures_room_idx ON room_closures (room_id, starts_at);

CREATE TABLE reservations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid        NOT NULL REFERENCES rooms(id),
  created_by     uuid        NOT NULL REFERENCES users(id),
  title          text        NOT NULL CHECK (length(btrim(title)) > 0),
  description    text,
  attendee_count integer     CHECK (attendee_count IS NULL OR attendee_count > 0),
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  status         text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  cancelled_at   timestamptz,
  cancelled_by   uuid        REFERENCES users(id),
  -- Gelecekte tekrarlayan rezervasyon serileri için ayrılmış alan (MVP'de kullanılmaz).
  series_id      uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservations_time_order CHECK (ends_at > starts_at),
  CONSTRAINT reservations_cancel_consistency CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  -- Aynı odada, aktif iki rezervasyonun zaman aralığı çakışamaz.
  -- [) aralığı: biri 10:00'da biterken diğeri 10:00'da başlayabilir.
  CONSTRAINT reservations_no_overlap EXCLUDE USING gist (
    room_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'active')
);
CREATE INDEX reservations_room_time_idx ON reservations (room_id, starts_at);
CREATE INDEX reservations_owner_idx ON reservations (created_by, starts_at);

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    uuid        REFERENCES users(id) ON DELETE SET NULL,
  action      text        NOT NULL,          -- ör. reservation.create
  entity_type text        NOT NULL,
  entity_id   text,
  details     jsonb       NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

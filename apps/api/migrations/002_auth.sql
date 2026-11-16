-- 002_auth: oturumlar, zorunlu parola değişimi, işlem kaydında kurum bilgisi

ALTER TABLE users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

-- Oturum belirteci veritabanında düz saklanmaz; yalnızca SHA-256 özeti tutulur.
CREATE TABLE sessions (
  id         text PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

ALTER TABLE audit_log ADD COLUMN organization_id uuid REFERENCES organizations(id);
CREATE INDEX audit_log_org_idx ON audit_log (organization_id, id DESC);

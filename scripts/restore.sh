#!/usr/bin/env bash
# shellcheck disable=SC2016  # kabuk parçacıkları bilerek tek tırnaklı: değişkenler PostgreSQL tarafında genişler
# Bir yedeği geri yükler: MEVCUT VERİTABANI SİLİNİP YEDEKTEKİYLE DEĞİŞTİRİLİR.
#   ./scripts/restore.sh --latest                               # en yeni toplanti-*.dump (güvenlik yedekleri pre-restore-* seçilmez)
#   ./scripts/restore.sh backups/toplanti-20261113-030000.dump   # belirli bir dosya (ls -lt backups/ ile bakın)
# Seçenekler: --latest (en yeni yedek)   --yes (onay sorma)   --skip-safety-backup (geri yüklemeden önceki otomatik yedeği atla)
# Sıra: arşivi doğrula → onay → uygulamayı durdur → güvenlik yedeği (pre-restore-*.dump) → veritabanını yeniden oluştur
#       → geri yükle (tek transaction) → kontrol → uygulamayı başlat (bekleyen migration'lar otomatik uygulanır).
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

yes=0; safety=1; file=""; latest=0
for a in "$@"; do
  case "$a" in
    --latest) latest=1 ;;
    --yes) yes=1 ;;
    --skip-safety-backup) safety=0 ;;
    -*) fail "Bilinmeyen seçenek: $a" ;;
    *) file="$a" ;;
  esac
done
if [ "$latest" -eq 1 ]; then
  [ -z "$file" ] || fail "--latest ile dosya adı birlikte verilmez."
  file="$( { find "$BACKUP_DIR" -maxdepth 1 -name 'toplanti-*.dump' -print 2>/dev/null || true; } | sort | tail -1)"
  [ -n "$file" ] || fail "$BACKUP_DIR içinde toplanti-*.dump yedeği bulunamadı."
  log "En yeni yedek seçildi: $file ($(date -r "$file" '+%F %T') tarihli)"
fi
if [ -z "$file" ]; then
  echo "Kullanım: $0 [--yes] [--skip-safety-backup] (--latest | DOSYA.dump)" >&2
  echo "Mevcut yedekler (yeniden eskiye):" >&2
  { find "$BACKUP_DIR" -maxdepth 1 -name '*.dump' -print 2>/dev/null || true; } | sort -r | head -8 | sed 's/^/  /' >&2
  exit 1
fi

entries="$(verify_archive "$file")"
db="$(dbname)"
log "Yedek geçerli ($entries girdi): $file"

if [ "$yes" -ne 1 ]; then
  echo "UYARI: '$db' veritabanındaki TÜM veriler silinecek ve bu yedekle değiştirilecek."
  read -r -p "Devam etmek için 'evet' yazın: " answer
  [ "$answer" = "evet" ] || fail "Vazgeçildi."
fi

if [ "$MODE" = docker ]; then
  log "Uygulama durduruluyor..."
  dc stop app >/dev/null
else
  log "Not: direct kipte uygulamayı kendiniz durdurmalısınız (bağlantılar DROP ... FORCE ile kesilir)."
fi

if [ "$safety" -eq 1 ]; then
  umask 077; mkdir -p "$BACKUP_DIR"
  pre="$BACKUP_DIR/pre-restore-$(date +%Y%m%d-%H%M%S).dump"
  log "Güvenlik yedeği alınıyor: $pre"
  if pgrun 'pg_dump -U "$DBUSER" -Fc "$DBNAME"' > "$pre" && verify_archive "$pre" >/dev/null; then
    log "Güvenlik yedeği tamam."
  else
    rm -f "$pre"
    fail "Güvenlik yedeği alınamadı; hiçbir şey değiştirilmedi. (Veritabanı bozuksa --skip-safety-backup kullanın.)"
  fi
fi

log "Veritabanı yeniden oluşturuluyor..."
pgrun 'psql -U "$DBUSER" -d postgres -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS \"$DBNAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DBNAME\" OWNER \"$DBUSER\""'

log "Geri yükleniyor..."
if ! cat "$file" | pgrun 'pg_restore -U "$DBUSER" -d "$DBNAME" --no-owner --single-transaction --exit-on-error'; then
  echo "Geri yükleme BAŞARISIZ; veritabanı boş kaldı." >&2
  [ "$safety" -eq 1 ] && echo "Önceki duruma dönmek için: $0 --skip-safety-backup $pre" >&2
  exit 1
fi

counts="$(pgrun 'psql -U "$DBUSER" -d "$DBNAME" -At -F" " -c "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM rooms), (SELECT count(*) FROM reservations)"')"
log "Geri yüklendi (kullanıcı, oda, rezervasyon): $counts"

if [ "$MODE" = docker ]; then
  log "Uygulama başlatılıyor..."
  dc up -d app >/dev/null
  log "Bitti. Durumu kontrol edin: docker compose ps  (healthy olmalı)"
else
  log "Bitti. Uygulamayı yeniden başlatın."
fi

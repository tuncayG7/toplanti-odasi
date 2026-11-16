#!/usr/bin/env bash
# shellcheck disable=SC2016  # kabuk parçacıkları bilerek tek tırnaklı: değişkenler PostgreSQL tarafında genişler
# Veritabanının sıkıştırılmış yedeğini (pg_dump -Fc) BACKUP_DIR içine alır, arşivi doğrular, eski yedekleri siler.
#   ./scripts/backup.sh                    # backups/toplanti-YYYYMMDD-HHMMSS.dump
#   KEEP_DAYS=30 BACKUP_DIR=/mnt/yedek ./scripts/backup.sh
# Başarısızlıkta sıfırdan farklı kodla çıkar (cron e-postası / izleme için); başarısızken eski yedeklere dokunmaz.
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

KEEP_DAYS="${KEEP_DAYS:-14}"
umask 077   # yedekte kişisel veri ve parola özetleri var: yalnızca sahibi okuyabilsin
mkdir -p "$BACKUP_DIR"

out="$BACKUP_DIR/toplanti-$(date +%Y%m%d-%H%M%S).dump"
tmp="$out.part"
trap 'rm -f "$tmp"' EXIT

log "Yedek alınıyor..."
pgrun 'pg_dump -U "$DBUSER" -Fc "$DBNAME"' > "$tmp" || fail "pg_dump başarısız."
entries="$(verify_archive "$tmp")"
mv "$tmp" "$out"
log "Tamam: $out ($(du -h "$out" | cut -f1), $entries girdi)"

# Eski yedekleri sil (yalnızca bu betiğin adlandırdığı dosyalar; pre-restore-* dosyalarına dokunulmaz).
old="$(find "$BACKUP_DIR" -maxdepth 1 -name 'toplanti-*.dump' -mtime +"$KEEP_DAYS" -print -delete | wc -l)"
[ "$old" -eq 0 ] || log "$KEEP_DAYS günden eski $old yedek silindi."

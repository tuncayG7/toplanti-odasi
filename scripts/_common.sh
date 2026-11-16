# shellcheck shell=bash
# shellcheck disable=SC2016
# Yedek/geri yükleme betiklerinin ortak kısmı (doğrudan çalıştırılmaz; diğer betikler `source` eder).
#
# İki kip:
#   BACKUP_MODE=docker (varsayılan)  → `docker compose exec db ...` ile kapsayıcıdaki PostgreSQL araçları kullanılır
#   BACKUP_MODE=direct               → yerel pg_dump/psql/pg_restore; PGHOST, PGPORT, PGPASSWORD ortam değişkenleri,
#                                      DB_USER (varsayılan rooms) ve DB_NAME (varsayılan rooms_dev) kullanılır. (Deneme/geliştirme için)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${BACKUP_MODE:-docker}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"

log()  { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
fail() { printf '%s HATA: %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

dc() { (cd "$ROOT" && docker compose "$@"); }

# pgrun '<kabuk komutu>'  → komut, $DBUSER ve $DBNAME tanımlıyken PostgreSQL'in bulunduğu yerde çalışır.
# stdin kapsayıcıya/komuta aktarılır (dosyayı `cat dosya | pgrun ...` ile verin: her iki kipte aynı, aranamayan boru davranışı).
pgrun() {
  local snippet="$1"
  case "$MODE" in
    docker) dc exec -T db sh -c 'DBUSER="$POSTGRES_USER"; DBNAME="$POSTGRES_DB"; '"$snippet" ;;
    direct) DBUSER="${DB_USER:-rooms}" DBNAME="${DB_NAME:-rooms_dev}" sh -c "$snippet" ;;
    *) fail "Bilinmeyen BACKUP_MODE: $MODE (docker|direct)" ;;
  esac
}

dbname() { pgrun 'printf %s "$DBNAME"'; }

# Yedek dosyası okunabilir bir pg_dump -Fc arşivi mi? Girdi sayısını yazar.
verify_archive() {
  local file="$1" n
  [ -s "$file" ] || fail "Dosya yok ya da boş: $file"
  n="$(cat "$file" | pgrun 'pg_restore --list' | grep -c '^[0-9]*;' || true)"
  [ "$n" -gt 0 ] || fail "Geçerli bir pg_dump arşivi değil: $file"
  echo "$n"
}

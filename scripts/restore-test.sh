#!/usr/bin/env bash
# shellcheck disable=SC2016  # kabuk parçacıkları bilerek tek tırnaklı: değişkenler PostgreSQL tarafında genişler
# GERİ YÜKLEME TATBİKATI: bir yedeği geçici bir veritabanına açar, bütünlüğünü sınar ve geçici veritabanını siler.
# Canlı veritabanına ve çalışan uygulamaya DOKUNMAZ. Yedek almak kadar, yedeğin işe yaradığını görmek de önemlidir.
#   ./scripts/restore-test.sh                       # en yeni yedek
#   ./scripts/restore-test.sh backups/dosya.dump
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

file="${1:-}"
if [ -z "$file" ]; then
  file="$( { find "$BACKUP_DIR" -maxdepth 1 -name 'toplanti-*.dump' -print 2>/dev/null || true; } | sort | tail -1)"
  [ -n "$file" ] || fail "$BACKUP_DIR içinde yedek bulunamadı."
fi

entries="$(verify_archive "$file")"
log "Yedek: $file ($(du -h "$file" | cut -f1), $entries girdi, $(date -r "$file" '+%F %T') tarihli)"

drop_scratch() { pgrun 'psql -U "$DBUSER" -d postgres -q -c "DROP DATABASE IF EXISTS \"${DBNAME}_restoretest\" WITH (FORCE)"' >/dev/null 2>&1 || true; }
trap drop_scratch EXIT
drop_scratch
pgrun 'psql -U "$DBUSER" -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE \"${DBNAME}_restoretest\" OWNER \"$DBUSER\""'

log "Geçici veritabanına geri yükleniyor..."
cat "$file" | pgrun 'pg_restore -U "$DBUSER" -d "${DBNAME}_restoretest" --no-owner --single-transaction --exit-on-error' \
  || fail "TATBİKAT BAŞARISIZ: yedek geri yüklenemedi."

# migrations kurum kullanıcı bina oda rezervasyon harmanlama dışlama tr_ci_denemesi
row="$(pgrun 'psql -U "$DBUSER" -d "${DBNAME}_restoretest" -At -F" "' <<'SQL'
SELECT (SELECT count(*) FROM schema_migrations), (SELECT count(*) FROM organizations), (SELECT count(*) FROM users),
       (SELECT count(*) FROM buildings), (SELECT count(*) FROM rooms), (SELECT count(*) FROM reservations),
       (SELECT count(*) FROM pg_collation WHERE collname IN ('tr_ci', 'tr_sort')),
       (SELECT count(*) FROM pg_constraint WHERE contype = 'x'),
       ('ISPARTA' = 'ısparta' COLLATE tr_ci);
SQL
)"
read -r mig org usr bld room res coll excl trci <<<"$row"

echo "  migration: $mig · kurum: $org · kullanıcı: $usr · bina: $bld · oda: $room · rezervasyon: $res"
echo "  Türkçe harmanlama: $coll/2 · çakışma kısıtı: $excl · I=ı denemesi: $trci"

problems=()
[ "$mig"  -ge 1 ]  || problems+=("schema_migrations boş")
[ "$org"  -ge 1 ]  || problems+=("kurum kaydı yok")
[ "$usr"  -ge 1 ]  || problems+=("hiç kullanıcı yok")
[ "$coll" -eq 2 ]  || problems+=("Türkçe harmanlamalar eksik")
[ "$excl" -ge 1 ]  || problems+=("rezervasyon çakışma kısıtı (EXCLUDE) eksik")
[ "$trci" = "t" ]  || problems+=("tr_ci harmanlaması beklendiği gibi çalışmıyor")

if [ "${#problems[@]}" -gt 0 ]; then
  printf '  ✗ %s\n' "${problems[@]}" >&2
  fail "TATBİKAT BAŞARISIZ."
fi
log "TATBİKAT BAŞARILI: yedek geri yüklenebiliyor ve içeriği tutarlı. (Geçici veritabanı siliniyor.)"

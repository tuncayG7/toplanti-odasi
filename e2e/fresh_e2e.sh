#!/bin/sh
# E2E için: PostgreSQL'i hazırla, veritabanını sıfırla, sunucuyu başlat, örnek veriyi yükle.
./e2e/ensure_pg.sh >/dev/null
[ -f /tmp/e2e.pid ] && kill $(cat /tmp/e2e.pid) 2>/dev/null; sleep 1
PGPASSWORD=rooms_dev psql -h 127.0.0.1 -U rooms -d postgres -qc "DROP DATABASE IF EXISTS rooms_e2e WITH (FORCE)" -c "CREATE DATABASE rooms_e2e" 2>&1 | grep -v NOTICE
./e2e/start_e2e.sh; sleep 3
node e2e/seed.mjs

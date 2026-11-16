#!/usr/bin/env bash
# shellcheck disable=SC2016  # kabuk parçacıkları bilerek tek tırnaklı: değişkenler PostgreSQL tarafında genişler
# Güncelleme: yedek al → önceki imajı 'previous' diye etiketle → yeniden derle → başlat → sağlık denetimi.
# Önce yeni sürümün dosyalarını (git pull ya da yeni zip'i açarak) bu klasöre koyun, sonra çalıştırın.
# Migration'lar uygulama açılırken otomatik uygulanır. Geri alma: docs/KURULUM.md "Geri alma".
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
[ "$MODE" = docker ] || fail "update.sh yalnızca docker kipinde çalışır."

log "1/4 Yedek alınıyor..."
"$ROOT/scripts/backup.sh"

log "2/4 Mevcut imaj 'previous' olarak etiketleniyor..."
if docker image inspect toplanti-odasi:latest >/dev/null 2>&1; then
  docker tag toplanti-odasi:latest toplanti-odasi:previous
else
  log "(önceki imaj yok; ilk kurulum olabilir)"
fi

log "3/4 Derleniyor ve başlatılıyor..."
dc build --pull
dc up -d

log "4/4 Sağlık denetimi (en çok 120 sn)..."
cid="$(dc ps -q app)"
for _ in $(seq 1 60); do
  state="$(docker inspect -f '{{.State.Health.Status}}' "$cid" 2>/dev/null || echo unknown)"
  [ "$state" = healthy ] && { log "Güncelleme tamam: uygulama sağlıklı."; exit 0; }
  sleep 2
done
dc logs --tail 40 app >&2
fail "Uygulama 'healthy' olmadı. Günlüklere bakın; geri almak için docs/KURULUM.md → Geri alma."

#!/usr/bin/env bash
# Zamanlanmış yedeği kurar: her gece yedek + haftada bir geri yükleme tatbikatı (/etc/cron.d/toplanti-yedek) ve günlük döndürme.
#   sudo ./scripts/install-cron.sh              # kur (varsa üzerine yazar)
#   ./scripts/install-cron.sh --dry-run         # yalnızca yazılacak dosyaları göster, hiçbir şey kurma
#   sudo ./scripts/install-cron.sh --remove     # kaldır
# Ortam değişkenleri (isteğe bağlı):
#   BACKUP_TIME="15 3"   gece yedeği (dakika saat); tatbikat pazar günü 30 dk sonra çalışır
#   KEEP_DAYS=14         saklama süresi (gün)          BACKUP_DIR=/mnt/yedek   yedek klasörü
#   MAILTO=you@example.com   cron hata çıktısını e-postayla gönderir (sunucuda e-posta gönderimi kuruluysa)
#   CRON_DIR, LOGROTATE_DIR, LOG_FILE   (deneme için)
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

DRY=0; REMOVE=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --remove) REMOVE=1 ;;
    *) fail "Bilinmeyen seçenek: $a" ;;
  esac
done

CRON_DIR="${CRON_DIR:-/etc/cron.d}"
LOGROTATE_DIR="${LOGROTATE_DIR:-/etc/logrotate.d}"
LOG_FILE="${LOG_FILE:-/var/log/toplanti-yedek.log}"
CRON_FILE="$CRON_DIR/toplanti-yedek"      # cron.d dosya adlarında nokta olmamalı
LOGROTATE_FILE="$LOGROTATE_DIR/toplanti-yedek"

if [ "$REMOVE" -eq 1 ]; then
  [ "$DRY" -eq 1 ] && { echo "Silinecek: $CRON_FILE $LOGROTATE_FILE"; exit 0; }
  rm -f "$CRON_FILE" "$LOGROTATE_FILE"
  log "Zamanlanmış yedek kaldırıldı ($CRON_FILE). Yedek dosyaları ve günlük silinmedi."
  exit 0
fi

BACKUP_TIME="${BACKUP_TIME:-15 3}"
read -r MIN HOUR <<<"$BACKUP_TIME"
[[ "$MIN" =~ ^[0-9]+$ ]] && [[ "$HOUR" =~ ^[0-9]+$ ]] && [ "$MIN" -le 59 ] && [ "$HOUR" -le 23 ] \
  || fail "BACKUP_TIME \"dakika saat\" biçiminde olmalı (ör. \"15 3\"): $BACKUP_TIME"
# Tatbikat: pazar günü, gece yedeğinden 30 dk sonra (gece yarısını aşarsa aynı saatte dakika kaydırılır)
T_MIN=$(( (MIN + 30) % 60 )); T_HOUR=$(( (HOUR + (MIN + 30) / 60) % 24 ))

# Cron satırına taşınacak ortam değişkenleri
ENVPFX=""
[ -z "${KEEP_DAYS:-}" ]  || { [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || fail "KEEP_DAYS sayı olmalı"; ENVPFX+="KEEP_DAYS=$KEEP_DAYS "; }
if [ -n "${BACKUP_DIR:-}" ] && [ "$BACKUP_DIR" != "$ROOT/backups" ]; then ENVPFX+="BACKUP_DIR=$(printf %q "$BACKUP_DIR") "; fi

# Cron satırında % özel anlam taşır (satır sonu); yolda geçerse satır bozulur.
case "$ROOT${BACKUP_DIR:-}$LOG_FILE" in *%*) fail "Yollarda % karakteri olamaz (cron satırını bozar)." ;; esac
ROOT_Q="$(printf %q "$ROOT")"
LOG_Q="$(printf %q "$LOG_FILE")"

cron_text() {
  echo "# Toplantı Odası Rezervasyon: otomatik yedek. scripts/install-cron.sh tarafından yazıldı; elle değiştirmeyin, betiği yeniden çalıştırın."
  echo "SHELL=/bin/bash"
  echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  [ -z "${MAILTO:-}" ] || echo "MAILTO=$MAILTO"
  echo "$MIN $HOUR * * *  root  cd $ROOT_Q && ${ENVPFX}./scripts/backup.sh >> $LOG_Q 2>&1"
  echo "$T_MIN $T_HOUR * * 0  root  cd $ROOT_Q && ${ENVPFX}./scripts/restore-test.sh >> $LOG_Q 2>&1"
}
logrotate_text() {
  cat <<EOT
$LOG_FILE {
    weekly
    rotate 8
    compress
    missingok
    notifempty
}
EOT
}

if [ "$DRY" -eq 1 ]; then
  echo "--- $CRON_FILE"; cron_text; echo; echo "--- $LOGROTATE_FILE"; logrotate_text
  exit 0
fi

[ -x "$ROOT/scripts/backup.sh" ] || fail "$ROOT/scripts/backup.sh çalıştırılabilir değil (chmod +x scripts/*.sh)."
if [ "$CRON_DIR" = /etc/cron.d ] && [ "$(id -u)" -ne 0 ]; then fail "root gerekir: sudo $0"; fi
[ -d "$CRON_DIR" ] || fail "$CRON_DIR yok. Cron kurulu mu? (Rocky/Alma/RHEL: dnf install cronie; Debian/Ubuntu: apt install cron)"

cron_text > "$CRON_FILE"; chmod 644 "$CRON_FILE"
if [ -d "$LOGROTATE_DIR" ]; then logrotate_text > "$LOGROTATE_FILE"; chmod 644 "$LOGROTATE_FILE"
else log "Uyarı: $LOGROTATE_DIR yok; günlük ($LOG_FILE) kendiliğinden döndürülmez."; fi
log "Kuruldu: $CRON_FILE"
cron_text | grep -E '^[0-9]' | sed 's/^/    /'

# Cron servisi gerçekten çalışıyor mu?
if command -v systemctl >/dev/null 2>&1 && [ "$CRON_DIR" = /etc/cron.d ]; then
  if systemctl is-active --quiet crond 2>/dev/null || systemctl is-active --quiet cron 2>/dev/null; then
    log "Cron servisi çalışıyor."
  else
    log "UYARI: cron servisi çalışmıyor, yedekler çalışmaz! Rocky/Alma/RHEL: dnf install -y cronie && systemctl enable --now crond   |   Debian/Ubuntu: apt install -y cron && systemctl enable --now cron"
  fi
fi
echo
echo "Şimdi deneyin: ./scripts/backup.sh   (sonra ./scripts/restore-test.sh)"
echo "Gece çalıştıktan sonra: tail $LOG_FILE ve ls -lt ${BACKUP_DIR:-$ROOT/backups}"
echo "ÖNEMLİ: yedekler aynı diskte duruyor. Başka bir makineye kopyalayın (docs/KURULUM.md §6: rsync/rclone)."

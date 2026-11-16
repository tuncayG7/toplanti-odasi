#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2086,SC2018,SC2019  # "A && ok || bad": ok başarısız olamaz; $J bilerek bölünür
# Kurulum sonrası otomatik doğrulama ("duman testi"): docs/KURULUM.md §10 listesinin makineyle denetlenebilen kısmı.
#
#   ./scripts/smoke-test.sh --url https://rezervasyon.ornek.com --docker
#   SMOKE_USER=admin SMOKE_PASSWORD='GERÇEK-PAROLANIZI-YAZIN' ./scripts/smoke-test.sh --url https://rezervasyon.ornek.com
#
# Seçenekler:
#   --url URL           Denenecek adres (varsayılan http://127.0.0.1:${APP_PORT:-3000}). Kullanıcıların kullanacağı gerçek adresi verin:
#                       vekil, TLS ve Host başlığı ayarları ancak böyle sınanır.
#   --docker            Kapsayıcı denetimlerini de yap (sağlık, kök olmayan kullanıcı, salt-okunur dosya sistemi, db portu kapalı...).
#   --skip-ratelimit    Hız sınırı denemesini atla (aşağıya bakın).
# Ortam: SMOKE_USER / SMOKE_PASSWORD verilirse giriş, çerez nitelikleri, oturum ve çıkış da denenir (veri oluşturmaz/değiştirmez).
#
# Yan etki: hız sınırı denemesi, rastgele adlı ("smoke-xxxx") var olmayan bir hesapla 8 başarısız giriş yapar; işlem kaydında
# bu denemeler görünür ve o IP+hesap çifti 15 dk kilitlenir (gerçek hesaplara dokunulmaz).
# Çıkış kodu: tüm denetimler geçtiyse 0, aksi halde 1. Atlananlar ve uyarılar başarısızlık sayılmaz.
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

URL="http://127.0.0.1:${APP_PORT:-3000}"; DOCKER=0; RATELIMIT=1
while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="${2:?--url bir adres ister}"; shift 2 ;;
    --docker) DOCKER=1; shift ;;
    --skip-ratelimit) RATELIMIT=0; shift ;;
    *) fail "Bilinmeyen seçenek: $1" ;;
  esac
done
URL="${URL%/}"
ORIGIN="$(printf '%s' "$URL" | sed -E 's#^(https?://[^/]+).*#\1#')"
case "$URL" in https://*) HTTPS=1 ;; *) HTTPS=0 ;; esac

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
PASS=0; FAILS=0; WARNS=0

ok()   { PASS=$((PASS+1));   printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad()  { FAILS=$((FAILS+1)); printf '  \033[31m✗\033[0m %s\n' "$1"; [ -z "${2:-}" ] || printf '      → %s\n' "$2"; }
warn() { WARNS=$((WARNS+1)); printf '  \033[33m!\033[0m %s\n' "$1"; [ -z "${2:-}" ] || printf '      → %s\n' "$2"; }
skip() { printf '  - %s (atlandı)\n' "$1"; }
section() { printf '\n%s\n' "$1"; }

# Kapsayıcının ana makineye yayımlanmış portları ("IP:port" satırları; yayımlanmamışsa çıktı boş).
# `docker compose port` yayımlanmamış portta bile "invalid IP:0" gibi metin bastığı için güvenilmez; inspect JSON'u kullanılır.
published_bindings() {
  docker inspect -f '{{json .NetworkSettings.Ports}}' "$1" 2>/dev/null \
    | grep -o '"HostIp":"[^"]*","HostPort":"[0-9]*"' \
    | sed -E 's/"HostIp":"([^"]*)","HostPort":"([0-9]*)"/\1:\2/' || true
}

# req METHOD YOL [curl argümanları...]  → STATUS, HEAD (başlıklar, küçük harf), BODY
req() {
  local method="$1" path="$2"; shift 2
  STATUS="$(curl -sS -m 15 -X "$method" -o "$TMP/body" -D "$TMP/head" -w '%{http_code}' "$@" "$URL$path" 2>"$TMP/err")" || STATUS="000"
  HEAD="$(tr 'A-Z' 'a-z' < "$TMP/head" 2>/dev/null | tr -d '\r' || true)"
  BODY="$(cat "$TMP/body" 2>/dev/null || true)"
}
has_header() { printf '%s\n' "$HEAD" | grep -qiE "$1"; }
expect_status() { # ad beklenen
  if [ "$STATUS" = "$2" ]; then ok "$1 → $2"; else bad "$1" "beklenen $2, gelen $STATUS ${BODY:0:120} $(cat "$TMP/err" 2>/dev/null)"; return 1; fi
}
# shellcheck disable=SC2086  # $J bilerek bölünür (curl'e iki argüman)
J='-H content-type:application/json'

printf 'Duman testi: %s\n' "$URL"

# Sunucuya hiç ulaşılamıyorsa onlarca anlamsız hata yerine tek net mesaj.
req GET /api/health
if [ "$STATUS" = "000" ]; then
  printf '\n  \033[31m✗\033[0m %s adresine ulaşılamıyor\n      → %s\n' "$URL" "$(tr -d '\n' < "$TMP/err")"
  printf '      → Uygulama çalışıyor mu (docker compose ps / docker compose logs app)? Adres, port ve güvenlik duvarı doğru mu?\n'
  exit 1
fi

section "Temel erişim"
req GET /api/health
if expect_status "GET /api/health" 200; then
  case "$BODY" in *'"status":"ok"'*'"database":"up"'*) ok "sağlık: uygulama ok, veritabanı up (sürüm: $(printf '%s' "$BODY" | sed -E 's/.*"version":"([^"]+)".*/\1/'))" ;; *) bad "sağlık yanıtı beklenen gibi değil" "$BODY" ;; esac
fi
has_header '^cache-control:.*no-store' && ok "API yanıtlarında Cache-Control: no-store" || bad "API yanıtında Cache-Control: no-store yok"

req GET /
if expect_status "GET / (arayüz)" 200; then
  has_header '^content-type:.*text/html' && ok "arayüz HTML olarak sunuluyor" || bad "arayüz HTML değil"
  has_header "^content-security-policy:.*default-src 'self'" && ok "Content-Security-Policy var" || bad "Content-Security-Policy eksik"
  has_header '^x-content-type-options: *nosniff' && ok "X-Content-Type-Options: nosniff" || bad "nosniff eksik"
fi
req GET /panel; expect_status "GET /panel (kapı ekranı rotası)" 200 || true
req GET /api/yok
[ "$STATUS" = 404 ] && printf '%s' "$BODY" | grep -q '"NOT_FOUND"' && ok "bilinmeyen API yolu JSON 404 veriyor" || bad "bilinmeyen API yolu beklenen 404 JSON değil" "$STATUS $BODY"

section "Ağ / TLS"
if [ "$HTTPS" = 1 ]; then
  ok "adres HTTPS"
  req GET /; has_header '^strict-transport-security:' && ok "HSTS başlığı var (vekilden)" || warn "HSTS başlığı yok" "HTTPS'in çalıştığından emin olunca vekile ekleyin (deploy/ örneklerinde var)"
else
  case "$URL" in
    http://127.0.0.1*|http://localhost*) ok "yerel adres (TLS bu makinede gerekmez)" ;;
    *) warn "adres HTTP (TLS yok)" "Parola ve oturum çerezi şifresiz gider; yalnızca güvenilir, ayrık bir ağda kabul edilebilir (KURULUM.md §4-B)" ;;
  esac
fi

section "İstek doğrulama (CSRF / içerik türü)"
req POST /api/auth/login -H 'Origin: https://yabanci.example.invalid' $J -d '{"username":"x","password":"y"}'
[ "$STATUS" = 403 ] && printf '%s' "$BODY" | grep -q CROSS_ORIGIN_BLOCKED && ok "yabancı Origin'li istek reddediliyor (403)" || bad "yabancı Origin engellenmedi" "$STATUS $BODY"
req POST /api/auth/login -H "Origin: $ORIGIN" $J -d '{"username":"smoke-yok","password":"yanlis-parola"}'
if [ "$STATUS" = 401 ]; then ok "kendi Origin'li istek işleniyor (401 = yanlış parola)"
elif [ "$STATUS" = 403 ]; then bad "kendi adresinizden gelen istek 403 alıyor" "Vekil Host başlığını iletmiyor olabilir (nginx: proxy_set_header Host \$host; KURULUM.md §4 kural 1)"
elif [ "$STATUS" = 429 ]; then warn "hız sınırına takıldı (429); bu testi biraz sonra tekrarlayın"
else bad "beklenmeyen yanıt" "$STATUS $BODY"; fi
req POST /api/auth/login -H 'content-type: text/plain' -d 'x'
[ "$STATUS" = 415 ] && ok "JSON dışı içerik türü reddediliyor (415)" || bad "JSON dışı içerik türü 415 vermedi" "$STATUS"

section "Giriş hız sınırı ve istemci IP'si (TRUST_PROXY)"
if [ "$RATELIMIT" = 1 ]; then
  who="smoke-$(date +%s)$RANDOM"; got429=0
  for i in 1 2 3 4 5 6 7 8; do
    # Saldırgan her denemede başlığa başka bir sahte IP yazar; doğru yapılandırmada yine de aynı gerçek IP sayılır.
    req POST /api/auth/login -H "X-Forwarded-For: 6.6.6.$i, 203.0.113.9" $J -d "{\"username\":\"$who\",\"password\":\"yanlis-parola\"}"
    if [ "$STATUS" = 429 ]; then got429=$i; break; fi
    if [ "$STATUS" != 401 ]; then break; fi  # 401 dışı (ör. 000/5xx): deneme anlamsız, aşağıda ayrı raporlanır
  done
  if [ "$got429" -eq 0 ] && [ "$STATUS" != 401 ]; then
    bad "hız sınırı denenemedi: beklenmeyen yanıt $STATUS" "${BODY:0:120}"
  elif [ "$got429" -gt 0 ]; then
    ok "sahte X-Forwarded-For ile hız sınırı atlatılamıyor ($got429. denemede 429)"
  else
    bad "8 başarısız denemede hız sınırı devreye girmedi" "Sahte X-Forwarded-For işe yarıyor olabilir: .env'de TRUST_PROXY değerini ve uygulama portunun ağa açık olup olmadığını denetleyin (KURULUM.md §4)"
  fi
else
  skip "hız sınırı denemesi"
fi

section "Oturum"
if [ -n "${SMOKE_USER:-}" ] && [ -n "${SMOKE_PASSWORD:-}" ]; then
  JAR="$TMP/jar"
  payload="$(printf '{"username":"%s","password":"%s"}' "$SMOKE_USER" "$SMOKE_PASSWORD")"
  req POST /api/auth/login -c "$JAR" $J -d "$payload"
  if [ "$STATUS" = 401 ]; then
    bad "giriş ($SMOKE_USER) → 401: kullanıcı adı veya parola hatalı" "SMOKE_PASSWORD'e yer tutucu ('...') değil gerçek parolayı yazdınız mı? İlk girişte parolayı değiştirdiyseniz .env'deki BOOTSTRAP_ADMIN_PASSWORD artık geçerli değildir. (Bu deneme hız sınırı sayacına yazılır.)"
  elif expect_status "giriş ($SMOKE_USER)" 200; then
    cookie="$(printf '%s\n' "$HEAD" | grep '^set-cookie:' | head -1)"
    case "$cookie" in *httponly*) ok "çerez HttpOnly" ;; *) bad "çerez HttpOnly değil" ;; esac
    case "$cookie" in *samesite=lax*) ok "çerez SameSite=Lax" ;; *) bad "çerez SameSite=Lax değil" ;; esac
    if [ "$HTTPS" = 1 ]; then
      case "$cookie" in *secure*) ok "çerez Secure" ;; *) bad "HTTPS'te çerez Secure değil" "COOKIE_SECURE=true olmalı" ;; esac
    else
      case "$cookie" in *secure*) warn "HTTP'de çerez Secure: tarayıcı göndermez, giriş çalışmaz" "COOKIE_SECURE=false yapın ya da HTTPS kullanın" ;; *) ok "çerez Secure değil (HTTP için doğru)" ;; esac
    fi
    req GET /api/auth/me -b "$JAR"; expect_status "oturum çerezi geçerli (GET /api/auth/me)" 200 || true
    req POST /api/auth/logout -b "$JAR" -c "$JAR" $J -d '{}'
    case "$STATUS" in 200|204) ok "çıkış ($STATUS)" ;; *) bad "çıkış başarısız" "$STATUS $BODY" ;; esac
    req GET /api/auth/me -b "$JAR"; [ "$STATUS" = 401 ] && ok "çıkıştan sonra oturum geçersiz (401)" || bad "çıkıştan sonra oturum hâlâ geçerli" "$STATUS"
  fi
else
  skip "giriş/çerez denetimi (SMOKE_USER ve SMOKE_PASSWORD verilmedi)"
fi

if [ "$DOCKER" = 1 ]; then
  section "Docker kurulumu"
  command -v docker >/dev/null 2>&1 || { bad "docker komutu yok"; DOCKER=0; }
fi
if [ "$DOCKER" = 1 ]; then
  for svc in app db; do
    cid="$(dc ps -q "$svc" 2>/dev/null || true)"
    if [ -z "$cid" ]; then bad "$svc kapsayıcısı çalışmıyor"; continue; fi
    h="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}yok{{end}}' "$cid")"
    [ "$h" = healthy ] && ok "$svc sağlıklı (healthy)" || bad "$svc sağlık durumu: $h"
    rp="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$cid")"
    [ "$rp" = unless-stopped ] || [ "$rp" = always ] && ok "$svc yeniden başlatma ilkesi: $rp" || bad "$svc yeniden başlatma ilkesi: ${rp:-yok}" "sunucu yeniden başlayınca kalkmayabilir"
  done
  uid="$(dc exec -T app id -u 2>/dev/null | tr -d '\r' || true)"
  [ -n "$uid" ] && [ "$uid" != 0 ] && ok "uygulama kök olmayan kullanıcıyla çalışıyor (uid $uid)" || bad "uygulama kök kullanıcıyla çalışıyor ya da denetlenemedi" "uid=${uid:-?}"
  if dc exec -T app sh -c 'touch /app/.yazma-denemesi' >/dev/null 2>&1; then
    bad "uygulama dosya sistemi yazılabilir" "read_only: true beklenirdi"; dc exec -T app rm -f /app/.yazma-denemesi >/dev/null 2>&1 || true
  else ok "uygulama dosya sistemi salt-okunur"; fi
  dbcid="$(dc ps -q db 2>/dev/null || true)"; appcid="$(dc ps -q app 2>/dev/null || true)"
  pub="$(published_bindings "$dbcid" | tr '\n' ' ')"
  [ -z "${pub// /}" ] && ok "PostgreSQL ana makineye açılmamış" || bad "PostgreSQL ana makineye açık: $pub" "docker-compose.yml'de db için ports olmamalı"
  binds="$(published_bindings "$appcid" | tr '\n' ' ')"
  if [ -z "${binds// /}" ]; then warn "uygulama portu ana makineye yayımlanmamış"
  elif printf '%s\n' $binds | grep -vqE '^(127\.0\.0\.1|::1|\[::1\]):'; then
    warn "uygulama portu ağa açık (${binds% })" "Vekil aynı makinedeyse BIND_ADDRESS=127.0.0.1 olmalı; vekil yoksa HTTP/şifresiz erişimi bilerek seçtiğinizden emin olun (KURULUM.md §4)"
  else ok "uygulama portu yalnızca yerel makineye bağlı (${binds% })"; fi
  envf="$ROOT/.env"
  if [ -f "$envf" ]; then
    mode="$(stat -c '%a' "$envf" 2>/dev/null || stat -f '%Lp' "$envf" 2>/dev/null || echo ?)"
    case "$mode" in 600|400) ok ".env izinleri $mode" ;; *) warn ".env izinleri $mode" "chmod 600 .env" ;; esac
    if grep -qE '^BOOTSTRAP_ADMIN_PASSWORD=.+' "$envf"; then
      warn ".env içinde BOOTSTRAP_ADMIN_PASSWORD hâlâ dolu" "İlk girişten sonra BOOTSTRAP_ADMIN_* satırlarını silin"
    else ok "BOOTSTRAP_ADMIN_PASSWORD .env'de yok"; fi
  fi
fi

printf '\nSonuç: %d geçti, %d başarısız, %d uyarı\n' "$PASS" "$FAILS" "$WARNS"
if [ "$FAILS" -gt 0 ]; then printf 'BAŞARISIZ: yukarıdaki ✗ satırlarını düzeltin.\n'; exit 1; fi
printf 'Tamam.%s\n' "$([ "$WARNS" -gt 0 ] && echo ' (uyarılara bakın)' || true)"
printf 'Elle bakılacaklar: bir rezervasyon oluşturup iptal etme, çakışma uyarısı, sunucu yeniden başlayınca sistemin kalkması, yedek+tatbikat (KURULUM.md §10).\n'

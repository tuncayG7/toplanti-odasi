# syntax=docker/dockerfile:1
# Toplantı Odası Rezervasyon: çok aşamalı imaj.
#   1) build   : tüm bağımlılıklarla API (tsc) ve web (vite) derlenir
#   2) runtime : yalnızca API'nin üretim bağımlılıkları + derlenmiş çıktılar (web/dist API ile birlikte sunulur)
# NOT: Bu dosya geliştirme ortamında (Docker yok) derlenip çalıştırılamadı; adımlar elle taklit edilerek doğrulandı.

ARG NODE_VERSION=22

# ---------- 1) derleme ----------
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app

# Önce yalnızca bağımlılık bildirimleri: kaynak değişince bağımlılık katmanı yeniden kurulmaz.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

COPY apps ./apps
RUN npm run build

# ---------- 2) çalışma ----------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Yalnızca API çalışma alanının üretim bağımlılıkları (React/Vite/TypeScript imaja girmez; web zaten derlenmiş).
RUN npm ci --omit=dev --workspace apps/api --include-workspace-root=false --no-audit --no-fund \
    && npm cache clean --force

COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
COPY --from=build /app/apps/web/dist apps/web/dist

# Kök olmayan kullanıcı (node:* imajlarında hazır, uid 1000). Uygulama diske yazmaz.
USER node
EXPOSE 3000

# /api/health veritabanı bağlantısını da sınar (kopuksa 503 → "unhealthy").
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/main.js"]

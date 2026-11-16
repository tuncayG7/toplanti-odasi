#!/bin/sh
cd /home/claude/toplanti-odasi/apps/api
export DATABASE_URL=postgres://rooms:rooms_dev@127.0.0.1:5432/rooms_e2e PORT=3333 BOOTSTRAP_ADMIN_USERNAME=admin BOOTSTRAP_ADMIN_PASSWORD=Yonetici-2026 ORGANIZATION_NAME="Nova Teknoloji" WEB_DIST_DIR=/home/claude/toplanti-odasi/apps/web/dist
nohup node dist/main.js >/tmp/e2e.log 2>&1 &
echo $! >/tmp/e2e.pid

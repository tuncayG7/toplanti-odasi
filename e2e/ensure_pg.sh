#!/bin/sh
# Geliştirme ortamında PostgreSQL kapalıysa başlatır.
pg_lsclusters | grep -q online || { pg_ctlcluster 16 main start 2>&1; sleep 3; }
pg_lsclusters | tail -1

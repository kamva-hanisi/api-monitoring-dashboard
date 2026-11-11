#!/bin/sh
set -eu
umask 077
mkdir -p backups
file="backups/monitoring-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --env-file .env.production -f compose.production.yml exec -T db pg_dump -U monitor -d monitoring -Fc > "$file"
test -s "$file"
echo "Backup saved: $file"

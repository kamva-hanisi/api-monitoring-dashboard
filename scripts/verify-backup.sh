#!/bin/sh
set -eu

file=${1:?Usage: sh scripts/verify-backup.sh backups/file.dump}
test -s "$file"
compose() { docker compose --env-file .env.production -f compose.production.yml "$@"; }
database="pulseboard_restore_$(date -u +%Y%m%d%H%M%S)_$$"
compose exec -T db createdb -U monitor "$database"
trap 'compose exec -T db dropdb -U monitor "$database"' EXIT
compose exec -T db pg_restore -U monitor --exit-on-error --no-owner --no-acl -d "$database" < "$file"
compose exec -T db psql -X -U monitor -d "$database" -v ON_ERROR_STOP=1 -c 'SELECT (SELECT count(*) FROM "User") AS accounts, (SELECT count(*) FROM "Service") AS services, (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrations;'

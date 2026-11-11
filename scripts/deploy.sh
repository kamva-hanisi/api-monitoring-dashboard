#!/bin/sh
set -eu
compose() { docker compose --env-file .env.production -f compose.production.yml "$@"; }
test -f .env.production
mkdir -p scripts
if [ -n "$(compose ps --status running -q db)" ]; then
  sh scripts/backup-db.sh
fi
compose pull api web migrate
compose up -d --no-build --wait --wait-timeout 180
compose exec -T api node -e "fetch('http://127.0.0.1:4000/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
attempt=0
until compose exec -T web sh -c 'wget -q -O /dev/null "https://$DOMAIN/api/ready"'; do
  attempt=$((attempt + 1))
  test "$attempt" -lt 12 || exit 1
  sleep 5
done

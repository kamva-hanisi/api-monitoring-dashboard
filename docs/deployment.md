# Deployment and recovery

## Production host

Use a Linux host with Docker Compose, persistent storage, and DNS pointing your chosen domain at the host. Allow inbound TCP 80/443. Keep PostgreSQL and the API off public host ports; only Caddy publishes ports.

Copy deploy/production.env.example to .env.production on the host. Set a strong database password, matching URL-encoded DATABASE_URL (hostname db), DOMAIN, administrator email/password, and optional METRICS_TOKEN (32+ random characters). Set ALLOW_SIGNUP=true only if you intend to accept public registrations. ALERT_WEBHOOK_URL is an optional public HTTPS endpoint for incident-opened/resolved JSON events, suitable for a Slack, Teams, PagerDuty, or custom relay integration. Restrict the env file to its operator. Never commit it.

For a source build:

```sh
docker compose --env-file .env.production -f compose.production.yml build
docker compose --env-file .env.production -f compose.production.yml up -d --wait --wait-timeout 180
```

The one-shot migration container completes before the API starts. The API bootstraps the configured admin only if that account does not exist; changing its env password does not silently reset an existing account. Caddy obtains and renews the domain's TLS certificate. Production cookies require HTTPS. Test readiness, sign in, create a disposable service, ingest a metric, and verify it appears before considering a deployment successful.

To reset/add an account, set the intended ADMIN_EMAIL/ADMIN_PASSWORD in the operator environment and invoke the provisioning program in an API container:

```sh
docker compose --env-file .env.production -f compose.production.yml run --rm api node apps/api/dist/provision.js
```

## GitHub CI and deployment

CI checks type safety, unit/HTTP tests, frontend behavior, a production build, dependency audit, database-backed browser tests, and a container build. Trace artifacts are retained on failure. A local passing run does not prove a remote run passed.

The manually triggered release workflow first calls CI, then builds/publishes api/web/migrate images tagged by the immutable commit SHA. Image publication requires GitHub Packages access. Deployment is off by default; select deploy only after configuring the production environment and host.

Create the target directory and scripts subdirectory on the host, place its .env.production there, and make GHCR images readable to that host (public packages or a read-only registry login). Configure production-environment secrets: DEPLOY_HOST, DEPLOY_USER, DEPLOY_PATH, DEPLOY_SSH_KEY, and independently verified DEPLOY_KNOWN_HOSTS. Use an SSH account restricted to deployment duties. The workflow validates target syntax, verifies host keys, copies deployment files, backs up a running database, pulls the chosen images, waits for healthy services, and verifies database readiness. No host or credentials are included in the repository.

## Backups and restore drill

From the deployment directory, run `sh scripts/backup-db.sh`. This writes a private PostgreSQL custom-format dump under backups/. Schedule it with the host's scheduler and copy encrypted backups off the host. The backup script fails if the dump fails; backup creation alone is not a restore guarantee.

Run `sh scripts/verify-backup.sh backups/<file>.dump` to restore a dump into a uniquely named disposable database and check its account, service, and migration tables. The verification database is removed when the script exits.

Test restore in a separate disposable PostgreSQL database using `pg_restore --no-owner --no-acl -d <empty-restore-database> <backup-file>`. Verify table counts, expected services, and an API pointed only at the restored database. Do not run a restore over the active database without a separately reviewed recovery plan.

## Rollback

Keep the previously successful image SHA. For schema-compatible rollback, set IMAGE_TAG to that SHA with the same IMAGE_PREFIX, pull api/web images, then recreate only those services with `--no-deps --no-build --wait`. Do not reverse database migrations automatically. If a migration is incompatible with the previous release, restore the backup into a separate database, validate it, and switch DATABASE_URL during a controlled recovery. Retain the original database until recovery is confirmed.

## Monitoring

/api/health is process liveness. /api/ready checks PostgreSQL and returns 503 on failure. /metrics accepts an authenticated session or Authorization: Bearer with METRICS_TOKEN; never place this token in a URL. Configure a Prometheus authorization credential separately from ingestion keys.

Request logs written to stdout contain a generated request ID, method, route template, status, and latency. They exclude cookies, authorization headers, payloads, raw URL queries, and passwords. Protect log storage and set its own retention policy.

The production Compose stack trusts its single Caddy hop for client IPs. Keep the API port private and omit `TRUST_PROXY_HOPS` in direct-access deployments. Rate-limit counters are per API process, so use shared gateway limits when running multiple replicas. Scheduled checks and webhooks validate and pin public IPv4 addresses. Restrict outbound network access at the host as well.

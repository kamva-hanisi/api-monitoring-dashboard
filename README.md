# Pulseboard

A React/TypeScript dashboard, Express API, PostgreSQL datastore, and TypeScript request SDK for monitoring public HTTP endpoints and recorded application traffic.

## Local setup (PowerShell)

Requires Node 22, npm, and Docker Desktop.

```powershell
docker compose up -d db
Copy-Item apps/api/.env.example apps/api/.env
npm ci
npm run db:generate -w @monitor/api
npm run db:deploy -w @monitor/api
```

Set ADMIN_EMAIL and a unique ADMIN_PASSWORD (12–256 characters) in apps/api/.env, then:

```powershell
npm run user:provision -w @monitor/api
npm run dev
```

Open http://localhost:5173 and sign in. The API uses port 4000 and PostgreSQL uses host port 5433. Both bind to loopback by default. Keep the same hostname (localhost) for the browser and VITE_API_URL so SameSite cookies work.

Provisioning can create additional accounts or reset an account password; it revokes that account's sessions. There is no public registration endpoint. To claim existing unowned services during an upgrade, set CLAIM_LEGACY_SERVICES=true when provisioning the intended owner, then remove that flag.

## Features

- Password accounts with salted scrypt hashes, expiring/revocable HttpOnly sessions, and per-account service ownership.
- Per-service ingestion keys, displayed once on rotation; only hashes are stored.
- Service creation/editing/deletion and paginated service/request/incident views.
- Service and time-range filtering, request-path search, error/check filters, timestamp charts, and percentiles across the selected range.
- Opt-in public endpoint checks, configurable intervals and latency thresholds, check availability, downtime/latency incidents, acknowledgement, and automatic recovery.
- Optional instrumentation of dashboard requests, separate from scheduled endpoint checks.
- Rate limits, JSON body limits, origin checks, bounded queries, configurable retention, structured request logs, and request IDs.
- Public liveness (/api/health), database readiness (/api/ready), and protected Prometheus metrics (/metrics).
- SDK timeouts, bounded retries, Retry-After support, cancellation before dispatch and during backoff, and best-effort reporting.
- Isolated PostgreSQL/browser lifecycle tests and repeatable authenticated API benchmarks.
- Node 22 container builds, HTTPS reverse proxy, migration service, backups, and manually triggered image/deployment workflows.

## Verification

```powershell
npm run typecheck
npm test
npm run build
npm run test:e2e -w @monitor/web
npm run benchmark
```

The E2E runner creates a unique local PostgreSQL schema, seeds two test accounts, starts API/Vite on ports 4400/5174, exercises real database writes and isolation, then removes that schema. It never reuses application records. Windows may need permission to stop test child processes. A forced termination can leave a temporary e2e_ or benchmark_ schema behind.

Benchmarks run against a separate schema and API port 4401, with session authentication and rate limits enabled. JSON reports include per-request samples, environment, and query plans under docs/benchmarks. Workload changes prevent direct comparison with the earlier unauthenticated baseline.

## Monitoring and alerts

Enable endpoint checks in a service's form. The API worker claims due checks across processes, checks up to four endpoints concurrently, and records CHECK metrics. It runs every five seconds; configured intervals are a minimum, not a scheduling SLA. Checks require public IPv4 HTTP(S) targets on ports 80/443, pin validated DNS results, do not follow redirects, and stop after response headers. IPv6-only/private targets are intentionally unsupported.

The Incidents page and Overview open-alert table provide in-app notifications. They do not send email, SMS, or chat messages. Availability is successful checks divided by all checks in the chosen time window; it is not a continuously measured uptime SLA. Requests returning 0 or HTTP 400+ count as errors.

The worker retains request logs and resolved incidents for RETENTION_DAYS (default 30), deleting request logs in batches of 5,000. Open incidents stay available. Disable the worker with MONITOR_WORKER=false when running controlled benchmarks/tests. In-process scheduling is suitable for modest deployments; use a dedicated queue/worker for larger installations.

## Operations

See [deployment and recovery](docs/deployment.md), [architecture](docs/architecture.md), [API contract](docs/api.yaml), and [implementation verification](docs/completion-2026-11-02.md).

The repository includes deployment tooling; a live deployment still requires a host, DNS, production secrets, and a remotely verified GitHub run. Rate limits are in memory per API instance; distributed deployments should apply a shared gateway limit. Retention and backups must be configured for the deployment's data needs.

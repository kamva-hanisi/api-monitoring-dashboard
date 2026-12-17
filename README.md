# Pulseboard

**API monitoring for public endpoints and application traffic.**

Track uptime, latency, and errors in one workspace. Set availability targets, investigate incidents, and send alerts when service health changes.

[Try the demo](#try-the-demo) · [Features](#features) · [Local setup](#local-setup-powershell) · [Deployment guide](docs/deployment.md)

[![Pulseboard API Overview showing request metrics, a latency chart, and service health in the demo workspace](docs/images/pulseboard-overview.png)](docs/images/pulseboard-overview.png)

*Pulseboard’s demo workspace showing sample telemetry. Select the image to view it at full size.*

## Try the demo

Run from the repository root with Node.js 22 and npm. The demo runs entirely in your browser with sample data.

```powershell
npm ci
npm run dev:web
```

Open `http://localhost:5173/?demo=1` to explore the dashboard, availability targets, filtered CSV exports, and incident workflows. Demo edits reset when you reload or exit the workspace.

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
```

Run `npm run dev:api` in one terminal and `npm run dev:web` in another, both from the project root.

Open `http://localhost:5173/sign-in` to sign in or `http://localhost:5173/sign-up` to register when self-service sign-up is enabled. The API uses port 4000 and PostgreSQL uses host port 5433. Both bind to loopback by default. Keep the same hostname (localhost) for the browser and VITE_API_URL so SameSite cookies work.

For a different local port pair, set `VITE_WEB_PORT` and `VITE_API_URL` in `apps/web/.env.development.local`. Set the matching `PORT` and `WEB_ORIGIN` in `apps/api/.env`. Vite reports an occupied port so the browser origin stays consistent with the API configuration.

Provisioning creates accounts or resets passwords and revokes existing sessions for the affected account. Set `ALLOW_SIGNUP=true` to let visitors register on the sign-up page. To claim existing unowned services during an upgrade, set `CLAIM_LEGACY_SERVICES=true` when provisioning the intended owner, then remove that flag.

## Features

Pulseboard uses React and TypeScript for the dashboard, Express and PostgreSQL for the API and datastore, and a TypeScript SDK for recording application requests.

- Password accounts with salted scrypt hashes, expiring/revocable HttpOnly sessions, and per-account service ownership.
- Per-service ingestion keys, displayed once on rotation; only hashes are stored.
- Service creation/editing/deletion and paginated service/request/incident views.
- Service and time-range filtering, request-path search, error and check filters, interactive latency and volume charts, and percentiles across the selected range.
- Per-service availability targets and error budgets based on endpoint check results.
- Filtered CSV export of the latest 1,000 matching requests and pausable automatic refresh for live workspaces.
- Opt-in public endpoint checks, configurable intervals and latency thresholds, check availability, downtime/latency incidents, acknowledgement, and automatic recovery.
- Expected HTTP status, consecutive-failure thresholds, and scheduled maintenance windows.
- Workspace and service webhook destinations, test alerts, delivery history, and recovery events.
- Email verification and password recovery through an account email relay, plus signed-in password changes.
- Shared workspaces with viewer and editor invitations, opt-in public status pages, and daily or weekly reliability reports.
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
npm exec -w @monitor/web -- playwright install chromium
npm run test:e2e -w @monitor/web
npm run benchmark
```

The E2E runner creates a unique local PostgreSQL schema, seeds two test accounts, starts API/Vite on ports 4400/5174, exercises real database writes and isolation, then removes that schema. It never reuses application records. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium browser. Windows may need permission to stop test child processes. A forced termination can leave a temporary e2e_ or benchmark_ schema behind.

Benchmarks run against a separate schema and API port 4401, with session authentication and rate limits enabled. JSON reports include per-request samples, environment, and query plans under docs/benchmarks. Workload changes prevent direct comparison with the earlier unauthenticated baseline.

## Monitoring and alerts

Enable endpoint checks in a service's form. The API worker claims due checks across processes, checks up to four endpoints concurrently, and records CHECK metrics. It runs every five seconds; configured intervals are a minimum, not a scheduling SLA. Checks require public IPv4 HTTP(S) targets on ports 80/443, pin validated DNS results, do not follow redirects, and stop after response headers. IPv6-only/private targets are intentionally unsupported.

The Incidents page and Overview provide in-app alerts. Set `ALERT_WEBHOOK_URL` to send incident-opened and incident-resolved events to a public HTTPS relay. Availability measures the percentage of successful checks in the chosen time window. Endpoint checks use the service's configured status rule. Recorded application requests returning 0 or HTTP 400+ count as errors.

Open **Settings → Alerts** to register HTTPS webhooks for the workspace or individual services and inspect delivery attempts. The server webhook is the fallback when no matching destination exists. **Maintenance** pauses probes during scheduled windows. **Team** generates invite links for the selected email address. **Publishing** controls which services appear on `/status/<slug>` and when an enabled workspace webhook receives a reliability report.

Set `ACCOUNT_EMAIL_RELAY_URL` and an optional `ACCOUNT_EMAIL_RELAY_TOKEN` to enable account emails. The relay accepts a JSON POST containing `to`, `subject`, and `text`, and acknowledges accepted messages with a successful HTTP status. Use an HTTPS relay in production. Set `WEB_ORIGIN` to the browser origin so account links open the correct frontend.

The Reliability page defaults to the last 30 days. Each service starts with a 99.90% target. Edit it in Reliability to recalculate the error budget for the selected range. The budget is the number of failed endpoint checks allowed at that target, rounded down to a whole check. Apply `npm run db:deploy -w @monitor/api` before starting the updated API against an existing database.

The worker retains request logs and resolved incidents for RETENTION_DAYS (default 30), deleting request logs in batches of 5,000. Open incidents stay available. Disable the worker with MONITOR_WORKER=false when running controlled benchmarks/tests. In-process scheduling is suitable for modest deployments; use a dedicated queue/worker for larger installations.

## Operations

See [deployment and recovery](docs/deployment.md), [architecture](docs/architecture.md), [API contract](docs/api.yaml), and [implementation verification](docs/completion-2026-11-02.md).

The repository includes deployment tooling; a live deployment still requires a host, DNS, production secrets, and a remotely verified GitHub run. Rate limits are in memory per API instance; distributed deployments should apply a shared gateway limit. Retention and backups must be configured for the deployment's data needs.

# Verification and API benchmark — 2 November 2026

The existing GitHub Actions run for commit `859ae5038be1eb0af441298b99d25e3439673428` completed successfully:
https://github.com/kamva-hanisi/api-monitoring-dashboard/actions/runs/41445745954
Its typecheck, tests, production build, and security audit steps all passed. There is no deployment job or deployment target in this repository, so CD has not been verified.

The local workflow changes add PostgreSQL 16, deployed migrations, Chromium installation, and a Playwright smoke test that waits for successful services and overview API responses. These changes require a new GitHub run after publication; the linked run covers the earlier commit only.

Local checks passed: npm test (17 tests), npm run typecheck, npm run build, and npm run test:e2e -w @monitor/web (1 browser test, clean exit). Browser testing on Windows needed process-cleanup permissions; the restricted run could execute assertions but could not terminate its child servers. The production build retains Vite's existing large-chunk warning.

## Security changes

- npm audit reported zero known dependency vulnerabilities on 2 November 2026.
- Reject non-HTTP(S) service URLs and URLs containing credentials.
- Return JSON 400/413 responses for malformed/oversized bodies without reflecting payloads.
- Disable Express identification, prevent content sniffing, and disable API response caching.
- Bind the API and Docker PostgreSQL port to loopback by default. Restart/recreate existing containers to apply the Docker port change. Containers needing external access must explicitly configure HOST.
- Disconnect the active Prisma client when the server shuts down.

Authentication, authorization, ingestion keys, rate limiting, and retention remain unimplemented. These changes do not make the scaffold ready for public deployment.

## Measured baseline

Raw report: [2026-11-02T13-08-41.764Z.json](benchmarks/2026-11-02T13-08-41.764Z.json).

Local Windows host, Intel i5-5200U (4 logical CPUs), Node 24.15.0, Prisma 6.19.3, Docker PostgreSQL 16.15. This differs from CI's Node 22. Client, API, database, and other development/test processes shared the host; the results include contention and are not production capacity figures.

Each endpoint received 50 sequential warmup requests followed by 500 measured requests at closed-loop concurrency 10. Latency includes receiving the full response body. The isolated dataset began with 10 services and 10,000 deterministic request logs. Reads ran before ingestion; ingestion added 550 logs including warmup. All measured requests returned successful status codes.

| Endpoint | requests/s | p50 ms | p95 ms | p99 ms |
| --- | ---: | ---: | ---: | ---: |
| GET /api/health | 326.52 | 28.562 | 52.868 | 58.028 |
| GET /api/services | 218.72 | 30.954 | 101.262 | 202.490 |
| GET /api/overview | 30.44 | 259.250 | 785.612 | 1061.004 |
| POST /api/requests | 21.22 | 327.791 | 1554.381 | 2609.007 |

The latest-100-log SQL query used a backward scan of RequestLog_createdAt_idx, with 0.176 ms execution time in this run. This isolated SQL query is not the full overview workload. There is no before/after optimization comparison or improvement claim.

## Reproduce

Start the local development database, install dependencies, and generate the Prisma client. From the repository root in PowerShell:

```powershell
$env:DATABASE_URL='postgresql://monitor:monitor@127.0.0.1:5433/monitoring?schema=public'
npm run benchmark
```

The benchmark only accepts a loopback database URL. It creates a unique temporary schema, deploys migrations, seeds data, starts the compiled API on port 4401, writes a JSON report under docs/benchmarks, stops its API, and drops its generated schema. Application records are not changed. A forced termination may leave the generated benchmark schema behind. Stop other load-generating processes and repeat runs under identical conditions before comparing changes.

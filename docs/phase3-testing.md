# Testing and benchmarking

Run npm run typecheck, npm test, and npm run build from the repository root. Unit tests cover SDK cancellation/retries, credential hashing, private-target rejection, monitoring incidents/recovery/leases, HTTP authorization contracts, and frontend sign-in/failure behavior.

Run npm run test:e2e -w @monitor/web with a local PostgreSQL database available. The runner reads TEST_DATABASE_URL or the development DATABASE_URL, creates a unique schema, deploys migrations, seeds two accounts, builds SDK/API, starts API/Vite, and cleans up the schema after testing. It rejects remote database hosts. Tests exercise service creation/editing/deletion, real ingestion, filters, incidents, acknowledgement, session revocation, account isolation, key rotation/revocation, duplicate names, pagination, readiness, and cascade deletion. Test-only private endpoint checks must be rejected without reaching private infrastructure.

The browser tests do not depend on live third-party services. Monitor success/recovery and latency transitions are tested with controlled probes. Production DNS/TLS/network behavior still needs a smoke test on the chosen deployment host.

Run npm run benchmark for authenticated loopback measurements in a separate generated schema. It seeds 10 services and 10,000 logs in the selected 24-hour range, disables the worker, and measures four endpoints with 100 samples plus 10 warmups at concurrency 10. Security rate limits remain enabled. Reports include environment, sorted request samples, percentiles, throughput, and EXPLAIN ANALYZE output. Run separately from tests/builds when comparing results. The original unauthenticated 500-sample baseline is a different workload and is not directly comparable.

CI supplies PostgreSQL 16 and Chromium and runs these checks. The release workflow calls CI before publishing immutable image tags. Remote Actions and actual deployment are separate from local verification; both need their own successful runs.

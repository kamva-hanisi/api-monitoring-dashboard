# Architecture

Browser -> same-origin HTTPS proxy (production) -> Express -> Prisma -> PostgreSQL.

The React workspace has Overview, Services, Request logs, and Incidents views. The authentication screen has sign-in and, when enabled, sign-up. Login or sign-up creates an eight-hour opaque session. Only a SHA-256 digest of its random token is stored. Cookies are HttpOnly, SameSite=Strict, and Secure in production. Passwords use per-password random salts and asynchronous scrypt. Development permits sign-up; production requires an explicit ALLOW_SIGNUP=true setting. Each service belongs to one account; all reads/writes scope through that ownership. Legacy unowned services are invisible until explicitly claimed during provisioning.

Ingestion accepts the owner's session or a per-service bearer credential. Key rotation returns a random key once and stores its digest. Ingestion cannot submit the reserved CHECK method and strips path query strings/fragments. Metrics scraping uses a separate operator token or a session.

The SDK wraps selected application requests. It implements bounded safe-method retries, per-attempt timeouts, Retry-After, and abortable backoff. The dashboard reports through ordinary fetch to avoid recursive instrumentation. Reporting is best-effort, uses keepalive and a deadline, and has no durable client queue. SDK timings stop at response headers; benchmark timings include consuming the response body.

The API's monitor worker claims due services with an atomic conditional update. Four probes run concurrently in batches, with a public IPv4 address pinned after DNS validation. Redirects and response bodies are not followed/downloaded. Results are stored transactionally only if the service still exists and its endpoint/check setting remains valid. Status starts unknown. Failed checks open downtime incidents; excessive latency opens latency incidents. Healthy checks resolve incidents. Disabling checks or changing an endpoint resolves old incidents and resets status. Alerts are visible in-app; no external messaging is configured.

Overview queries join only the owner's services and use a bounded 1h/24h/7d/30d window. A single aggregate query computes totals, error counts, average, percentiles, and check availability. Timestamp buckets feed the chart. Requests use cursor pagination and indexed time/service columns. Large deployments still need representative load testing and may benefit from rollups/partitioning; no universal performance claim is made.

The worker removes expired sessions, request logs older than RETENTION_DAYS in bounded batches, and old resolved incidents. It preserves open incidents. When ALERT_WEBHOOK_URL is configured, incident opened/resolved events enter a durable outbox; the worker retries public HTTPS webhook delivery with exponential backoff and records the latest failure without storing webhook credentials. Readiness checks PostgreSQL separately from process liveness. Structured request logs omit sensitive request material. Prometheus instrumentation measures server requests.

Docker targets build Node 22 API/migration images and a static Caddy frontend. Production Compose runs migrations before the API and publishes only HTTPS/HTTP proxy ports. CI uses a fresh database and the E2E runner creates a temporary schema. Release/deployment is manual and requires configured infrastructure and secrets.

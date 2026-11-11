# Performance benchmarking worksheet

No performance improvement is claimed until benchmarked.

A measured local baseline and repeatable `npm run benchmark` runner are now available.
See [2 November 2026 verification](verification-2026-11-02.md) for environment,
workload, latency, throughput, raw results, and limitations. No improvement comparison has been made.

1. Record the database size and query under test.
2. Run EXPLAIN (ANALYZE, BUFFERS) for the selected query.
3. Record p95 and p99 API latency over the same workload.
4. Apply a justified index or query change.
5. Repeat the benchmark with the same load and environment.
6. Document before/after results, including sample size.

The Prisma RequestLog schema already includes indexes on createdAt
and (serviceId, createdAt). Do not claim an optimization from these
indexes without before/after measurements.

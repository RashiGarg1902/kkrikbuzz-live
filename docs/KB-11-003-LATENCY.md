# KB-11-003 Delivery Latency Verification

Run the loopback baseline:

```bash
npm run test:load:latency
```

The harness opens 50 WebSocket clients and dispatches deterministic deliveries.
Each delivery frame includes `committedAt`; clients calculate receipt time
against that timestamp.

The release gate is explicit: **p95 commit-to-client and p95 commit-to-broadcast
must be <= 1000 ms**. The report also records p50, p95, p99, max and sample count.
The harness is loopback evidence only; a real PostgreSQL/outbox deployment run
must be retained separately with DB location, network path, event rate,
duration, CPU/memory and server health.

Run the real PostgreSQL/outbox harness with an isolated test database:

```bash
export TEST_DATABASE_URL="postgresql://.../krikbuzz_live_test"
npm run test:load:latency:postgres
```

It requires at least 50 clients, persists deliveries transactionally, dispatches
through the real outbox loop, measures client receipt against `committedAt`,
and writes `reports/kb-11-003-postgres.json`.

# KB-11-004 Health and Alerting

## Health endpoints

- `GET /api/health/live`: process and event-loop liveness. It does not verify PostgreSQL.
- `GET /api/health/ready`: bounded PostgreSQL readiness probe.
- `GET /api/health/simulator`: simulator lease and last committed delivery.
- `GET /api/health/workers`: durable AI job and outbox backlog state.
- `GET /api/health`: backward-compatible liveness summary.

The simulator waits `SIMULATOR_CADENCE_MS` (default 3000 ms) between
deliveries and `SIMULATOR_OVER_INTERVAL_MS` (default 15000 ms) after a
completed over. The over interval applies while the simulator is running;
restarting it may shorten a pause already in progress.

Health endpoints do not expose database credentials, stack traces, job payloads, or chat content.

## Alert thresholds

Start with these environment-independent release gates and tune them for production load:

| Signal | Warning | Critical |
|---|---|---|
| Readiness | Database probe > 500 ms | Database probe unavailable |
| Event-loop lag | > 100 ms | > 500 ms or live endpoint times out |
| Simulator lease | Less than 1 lease renew interval remains | Lease expired or last delivery stale for > 2 times the longer of the simulator cadence and over interval |
| Outbox backlog | `PENDING + PROCESSING > 100` | `PENDING` oldest age > 60 seconds or repeated failures |
| Job backlog | `PENDING + PROCESSING > 100` | Repeated `FAILED` jobs or oldest pending age > 5 minutes |
| Delivery latency | p95 commit-to-broadcast > 1000 ms | p99 > 1000 ms or delivery trace gap |
| WebSocket clients | Approaching configured connection limit | Unexpected disconnect/reconnect burst or outbound buffer closes |

## Correlation

HTTP logs include `requestId`. Worker, outbox, and delivery logs carry `jobId`, `workerId`, `matchId`, `cycleId`, `inningsId`, and `deliverySeq` where applicable.

import { getAIJobMetrics } from "../modules/ai/metrics.js";
import { getSimulatorLeaseMetrics } from "../modules/simulator/metrics.js";

async function withProbeTimeout(probe, timeoutMs = 1500) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(probe),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health probe timed out.")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getLivenessSnapshot() {
  const started = process.hrtime.bigint();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const eventLoopLagMs = Number(elapsedMs.toFixed(2));

  return {
    status: eventLoopLagMs > 500 ? "unresponsive" : "ok",
    uptimeSeconds: Math.floor(process.uptime()),
    eventLoopLagMs,
    memory: {
      rssBytes: process.memoryUsage().rss,
      heapUsedBytes: process.memoryUsage().heapUsed,
    },
  };
}

export async function getReadinessSnapshot(db) {
  if (!db?.$queryRaw) {
    return { status: "unavailable", database: "unknown" };
  }
  try {
    await withProbeTimeout(() => db.$queryRaw`SELECT 1 AS ready`);
    return { status: "ready", database: "available" };
  } catch {
    return { status: "unavailable", database: "unavailable" };
  }
}

export async function getWorkerSnapshot(db) {
  if (!db?.$queryRaw) {
    return { status: "unknown", jobs: getAIJobMetrics(), outbox: null };
  }

  try {
    const [jobRows, outboxRows] = await Promise.all([
      withProbeTimeout(() => db.$queryRaw`
        SELECT "status", COUNT(*)::int AS "count",
               COALESCE(EXTRACT(EPOCH FROM (NOW() - MIN("createdAt"))) * 1000, 0)::bigint AS "oldestAgeMs"
        FROM "AIJob"
        GROUP BY "status"
      `),
      withProbeTimeout(() => db.$queryRaw`
        SELECT "status", COUNT(*)::int AS "count",
               COALESCE(EXTRACT(EPOCH FROM (NOW() - MIN("createdAt"))) * 1000, 0)::bigint AS "oldestAgeMs"
        FROM "OutboxEvent"
        GROUP BY "status"
      `),
    ]);

    const jobs = Object.fromEntries(jobRows.map((row) => [String(row.status).toLowerCase(), Number(row.count)]));
    const outbox = Object.fromEntries(outboxRows.map((row) => [String(row.status).toLowerCase(), Number(row.count)]));
    const pendingAgeMs = Number(
      jobRows.find((row) => row.status === "PENDING")?.oldestAgeMs ?? 0,
    );
    const outboxAgeMs = Number(
      outboxRows.find((row) => row.status === "PENDING")?.oldestAgeMs ?? 0,
    );

    return {
      status: "ok",
      jobs: {
        ...jobs,
        pendingAgeMs,
        metrics: getAIJobMetrics(),
      },
      outbox: {
        ...outbox,
        oldestPendingAgeMs: outboxAgeMs,
      },
    };
  } catch {
    return { status: "unavailable", jobs: getAIJobMetrics(), outbox: null };
  }
}

export async function getSimulatorSnapshot(db) {
  if (!db?.$queryRaw) {
    return {
      status: "unknown",
      lease: null,
      lastDelivery: null,
      metrics: getSimulatorLeaseMetrics(),
    };
  }

  try {
    const [leases, deliveries] = await Promise.all([
      withProbeTimeout(() => db.$queryRaw`
        SELECT "ownerId", "heartbeatAt", "expiresAt"
        FROM "SimulatorLease"
        ORDER BY "updatedAt" DESC
        LIMIT 10
      `),
      withProbeTimeout(() => db.$queryRaw`
        SELECT "matchId", "cycleId", "inningsId", "seq", "createdAt"
        FROM "Delivery"
        ORDER BY "createdAt" DESC
        LIMIT 1
      `),
    ]);
    const lease = leases?.[0] ?? null;
    const lastDelivery = deliveries?.[0] ?? null;

    return {
      status: lease ? (new Date(lease.expiresAt).getTime() > Date.now() ? "ok" : "stale") : "idle",
      lease: lease ? {
        ownerId: lease.ownerId,
        heartbeatAt: lease.heartbeatAt,
        expiresAt: lease.expiresAt,
      } : null,
      lastDelivery: lastDelivery ? {
        matchId: lastDelivery.matchId,
        cycleId: lastDelivery.cycleId,
        inningsId: lastDelivery.inningsId,
        deliverySeq: lastDelivery.seq,
        createdAt: lastDelivery.createdAt,
      } : null,
      metrics: getSimulatorLeaseMetrics(),
    };
  } catch {
    return {
      status: "unavailable",
      lease: null,
      lastDelivery: null,
      metrics: getSimulatorLeaseMetrics(),
    };
  }
}

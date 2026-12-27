import "dotenv/config";
import http from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import process from "node:process";
import { WebSocket } from "ws";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client.ts";

import { createApp } from "../app.js";
import { createWebSocketGateway, startOutboxDispatchLoop } from "../modules/realtime/index.js";
import { createInnings } from "../modules/cricket/index.js";
import { persistAcceptedDelivery } from "../modules/match/services/delivery.service.js";
import { getMatchSubscriptionCursors } from "../modules/match/services/match.service.js";
import { getDeliveryReplay } from "../modules/match/services/deliveryReplay.service.js";
import { getChatReplay } from "../modules/match/services/chatReplay.service.js";
import { getCommentaryReplay } from "../modules/match/services/commentaryReplay.service.js";

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return Number(sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)].toFixed(3));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requireTestDatabase() {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) throw new Error("TEST_DATABASE_URL is required.");
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("TEST_DATABASE_URL must use PostgreSQL.");
  }
  if (!/(^|[_/-])test($|[_/-])/i.test(url.pathname)) {
    throw new Error("TEST_DATABASE_URL must contain 'test' in the database name.");
  }
  if (raw === process.env.DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL.");
  }
}

export async function runPostgresLatencyLoad({
  clientCount = 50,
  eventCount = 20,
  eventIntervalMs = 200,
  reportPath = "reports/kb-11-003-postgres.json",
} = {}) {
  await requireTestDatabase();
  if (!Number.isSafeInteger(clientCount) || clientCount < 50) {
    throw new Error("KB-11-003 acceptance run requires at least 50 clients.");
  }

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  const ids = {
    match: randomUUID(),
    cycle: randomUUID(),
    innings: randomUUID(),
    teamA: randomUUID(),
    teamB: randomUUID(),
    batterA: randomUUID(),
    batterB: randomUUID(),
    bowler: randomUUID(),
    bowlerB: randomUUID(),
  };
  const publicId = `latency-${ids.match}`;
  const clients = [];
  const latencies = [];
  const receivedFrameCounts = { subscribed: 0, delivery: 0, replay: 0, resync: 0, error: 0 };
  const firstFrames = [];
  const seen = new Map();
  let outboxLoop = null;
  let gateway = null;
  let server = null;

  try {
    await db.team.createMany({
      data: [
        { id: ids.teamA, name: `Latency A ${ids.teamA}`, shortName: `LA${ids.teamA.slice(0, 4)}` },
        { id: ids.teamB, name: `Latency B ${ids.teamB}`, shortName: `LB${ids.teamB.slice(0, 4)}` },
      ],
    });
    await db.player.createMany({
      data: [
        { id: ids.batterA, name: "Latency Batter A", role: "BATTER", teamId: ids.teamA },
        { id: ids.batterB, name: "Latency Batter B", role: "BATTER", teamId: ids.teamA },
        { id: ids.bowler, name: "Latency Bowler", role: "BOWLER", teamId: ids.teamB },
        { id: ids.bowlerB, name: "Latency Bowler B", role: "BOWLER", teamId: ids.teamB },
      ],
    });
    await db.match.create({ data: { id: ids.match, publicId } });
    await db.matchCycle.create({
      data: {
        id: ids.cycle,
        matchId: ids.match,
        cycleNumber: 1,
        homeTeamId: ids.teamA,
        awayTeamId: ids.teamB,
        status: "LIVE",
        rulesVersion: "kb-11-003",
      },
    });
    await db.innings.create({
      data: {
        id: ids.innings,
        cycleId: ids.cycle,
        inningsNumber: 1,
        battingTeamId: ids.teamA,
        bowlingTeamId: ids.teamB,
        status: "LIVE",
        currentStrikerId: ids.batterA,
        currentNonStrikerId: ids.batterB,
      },
    });

    const app = createApp({ db });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    gateway = createWebSocketGateway({
      server,
      matchLookup: (matchId) => getMatchSubscriptionCursors(matchId, db),
      replayLookup: (matchId, options) => getDeliveryReplay(matchId, options, db),
      chatReplayLookup: (matchId, options) => getChatReplay(matchId, options, db),
      commentaryReplayLookup: (matchId, options) =>
        getCommentaryReplay(matchId, options, db),
      logger: { info() {}, error() {} },
    });
    outboxLoop = await startOutboxDispatchLoop({
      gateway,
      db,
      intervalMs: 50,
      logger: { info() {}, warn() {}, error() {} },
    });

    const url = `ws://127.0.0.1:${server.address().port}/ws`;
    for (let index = 0; index < clientCount; index += 1) {
      const ws = new WebSocket(url);
      seen.set(index, new Set());
      ws.on("message", (raw) => {
        const frame = JSON.parse(raw.toString("utf8"));
        if (firstFrames.length < clientCount) firstFrames.push(frame);
        if (frame.type === "subscribed") receivedFrameCounts.subscribed += 1;
        if (frame.type === "delivery") receivedFrameCounts.delivery += 1;
        if (frame.replay === true) receivedFrameCounts.replay += 1;
        if (frame.type === "resync_required") receivedFrameCounts.resync += 1;
        if (frame.type === "error") receivedFrameCounts.error += 1;
        if (frame.type !== "delivery") return;
        if (seen.get(index).has(frame.eventId)) return;
        seen.get(index).add(frame.eventId);
        const committed = Date.parse(frame.committedAt);
        if (Number.isFinite(committed)) latencies.push(Math.max(0, Date.now() - committed));
      });
      await once(ws, "open");
      ws.send(JSON.stringify({
        protocolVersion: 1,
        type: "subscribe",
        matchId: publicId,
        lastBallSeq: 0,
        lastChatSeq: 0,
        lastCommentarySeq: 0,
      }));
      await once(ws, "message");
      clients.push(ws);
    }

    let inningsState = createInnings({
      inningsNumber: 1,
      battingTeamId: ids.teamA,
      bowlingTeamId: ids.teamB,
      strikerId: ids.batterA,
      nonStrikerId: ids.batterB,
      participatingPlayers: [
        { id: ids.batterA, teamId: ids.teamA },
        { id: ids.batterB, teamId: ids.teamA },
        { id: ids.bowler, teamId: ids.teamB },
        { id: ids.bowlerB, teamId: ids.teamB },
      ],
    });

    const cpuStarted = process.cpuUsage();
    const memoryStarted = process.memoryUsage();
    const startedAt = Date.now();
    for (let index = 0; index < eventCount; index += 1) {
      const accepted = await persistAcceptedDelivery({
        matchId: ids.match,
        cycleId: ids.cycle,
        inningsId: ids.innings,
        inningsState,
        command: {
          strikerId: inningsState.currentStrikerId,
          nonStrikerId: inningsState.currentNonStrikerId,
          bowlerId:
            Math.floor(inningsState.legalBalls / 6) % 2 === 0
              ? ids.bowler
              : ids.bowlerB,
          batterRuns: 1,
          extras: [],
        },
      }, db);
      inningsState = accepted.committedInnings;
      await wait(eventIntervalMs);
    }

    await wait(3000);
    const cpu = process.cpuUsage(cpuStarted);
    const memory = process.memoryUsage();
    const sorted = [...latencies].sort((a, b) => a - b);
    const outboxStatusRows = await db.outboxEvent.groupBy({
      by: ["status"],
      where: { matchId: ids.match },
      _count: { _all: true },
    });
    const outboxStatuses = Object.fromEntries(
      outboxStatusRows.map((row) => [row.status, row._count._all]),
    );
    const report = {
      reportId: randomUUID(),
      story: "KB-11-003",
      evidenceType: "postgres-commit-outbox-websocket-client",
      databaseCommitMeasured: true,
      measurementBoundary: "successful PostgreSQL delivery transaction commit through outbox dispatch to client receipt",
      formalPassPercentile: "p95",
      environment: {
        node: process.version,
        platform: `${process.platform}-${process.arch}`,
        network: "loopback",
        database: "dedicated TEST_DATABASE_URL PostgreSQL",
      },
      clientCount,
      eventCount,
      eventIntervalMs,
      durationMs: Date.now() - startedAt,
      sampleCount: latencies.length,
      outboxStatuses,
      receivedFrameCounts,
      firstFrames: firstFrames.slice(0, 3),
      commitToClientMs: {
        p50: percentile(sorted, 0.50),
        p95: percentile(sorted, 0.95),
        p99: percentile(sorted, 0.99),
        max: sorted.at(-1) ?? null,
      },
      resourceUse: {
        cpuUserMs: Number((cpu.user / 1000).toFixed(3)),
        cpuSystemMs: Number((cpu.system / 1000).toFixed(3)),
        rssDeltaBytes: memory.rss - memoryStarted.rss,
        heapUsedBytes: memory.heapUsed,
      },
      pass:
        latencies.length >= clientCount &&
        percentile(sorted, 0.95) <= 1000,
    };

    await fs.mkdir("reports", { recursive: true });
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
    return report;
  } finally {
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, "Latency evidence complete");
    }
    await outboxLoop?.stop();
    await gateway?.close();
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    // Delivery ledger facts are immutable. Preserve them and terminally close
    // only mutable lifecycle state for this isolated acceptance fixture.
    await db.innings.updateMany({
      where: { id: ids.innings, status: "LIVE" },
      data: { status: "ABANDONED" },
    });
    await db.matchCycle.updateMany({
      where: { id: ids.cycle, status: "LIVE" },
      data: { status: "ABANDONED" },
    });
    await db.$disconnect();
  }
}

const isMain = process.argv[1]?.endsWith("delivery-latency-postgres.js");
if (isMain) {
  runPostgresLatencyLoad().then((report) => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.pass) process.exitCode = 1;
  }).catch((error) => {
    console.error(JSON.stringify({
      story: "KB-11-003",
      error: error?.message ?? "PostgreSQL latency harness failed.",
    }));
    process.exitCode = 1;
  });
}

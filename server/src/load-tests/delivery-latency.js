import http from "node:http";
import { once } from "node:events";
import process from "node:process";
import { WebSocket } from "ws";

import { createWebSocketGateway } from "../modules/realtime/websocket.gateway.js";

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const index = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return Number(sorted[index].toFixed(3));
}

function deliveryEvent(seq, committedAt) {
  return {
    eventType: "DeliveryAccepted",
    payload: {
      eventId: `latency-event-${seq}`,
      eventVersion: 1,
      publicMatchId: "latency-match",
      deliveryId: `latency-delivery-${seq}`,
      committedAt,
      ballSeq: seq,
      cycleId: "latency-cycle",
      inningsId: "latency-innings",
      delivery: {
        overNumber: 1,
        attemptNumber: seq,
        strikerId: "batter-1",
        nonStrikerId: "batter-2",
        bowlerId: "bowler-1",
        batterRuns: 1,
        extras: [],
        totalRuns: 1,
        isLegal: true,
        dismissal: null,
        incident: null,
      },
      score: { runs: seq, wickets: 0, legalBalls: seq, target: null, status: "LIVE" },
    },
  };
}

export async function runLatencyLoad({
  clientCount = 50,
  eventCount = 20,
  eventIntervalMs = 100,
} = {}) {
  if (!Number.isSafeInteger(clientCount) || clientCount < 1) {
    throw new Error("clientCount must be a positive integer.");
  }

  const server = http.createServer();
  const gateway = createWebSocketGateway({
    server,
    matchLookup: async (matchId) => ({
      matchId,
      currentBallSeq: 0,
      currentChatSeq: 0,
      currentCommentarySeq: 0,
    }),
    replayLookup: async () => ({ events: [] }),
    chatReplayLookup: async () => ({ events: [] }),
    commentaryReplayLookup: async () => ({ events: [] }),
    logger: { info() {}, error() {} },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `ws://127.0.0.1:${server.address().port}/ws`;
  const clients = [];
  const receiptLatencies = [];
  const broadcastLatencies = [];

  async function connect() {
    const ws = new WebSocket(url);
    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8"));
      if (frame.type !== "delivery") return;
      const receivedAt = process.hrtime.bigint();
      const receivedMs = Number(receivedAt) / 1e6;
      const committedMs = Date.parse(frame.committedAt);
      if (Number.isFinite(committedMs)) {
        receiptLatencies.push(Math.max(0, receivedMs - committedMs));
      }
    });
    await once(ws, "open");
    ws.send(JSON.stringify({
      protocolVersion: 1,
      type: "subscribe",
      matchId: "latency-match",
      lastBallSeq: 0,
      lastChatSeq: 0,
      lastCommentarySeq: 0,
    }));
    await once(ws, "message");
    clients.push(ws);
  }

  try {
    await Promise.all(Array.from({ length: clientCount }, connect));
    const cpuStarted = process.cpuUsage();
    const memoryStarted = process.memoryUsage();
    const startedAt = Date.now();

    for (let seq = 1; seq <= eventCount; seq += 1) {
      const committedAt = new Date().toISOString();
      const committedMs = Date.parse(committedAt);
      await gateway.dispatch(deliveryEvent(seq, committedAt));
      broadcastLatencies.push(Math.max(0, Date.now() - committedMs));
      await new Promise((resolve) => setTimeout(resolve, eventIntervalMs));
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
    const cpu = process.cpuUsage(cpuStarted);
    const memory = process.memoryUsage();

    const receiptSorted = [...receiptLatencies].sort((a, b) => a - b);
    const broadcastSorted = [...broadcastLatencies].sort((a, b) => a - b);
    const passPercentile = "p95";
    const pass =
      broadcastSorted.length >= eventCount &&
      receiptSorted.length >= clientCount &&
      percentile(receiptSorted, 0.95) <= 1000 &&
      percentile(broadcastSorted, 0.95) <= 1000;

    return {
      story: "KB-11-003",
      measurementBoundary: "synthetic event timestamp through loopback WebSocket client receipt",
      evidenceType: "loopback-synthetic-not-database-commit",
      databaseCommitMeasured: false,
      formalPassPercentile: passPercentile,
      clientCount,
      eventCount,
      eventIntervalMs,
      durationMs: Date.now() - startedAt,
      sampleCount: receiptLatencies.length,
      commitToBroadcastMs: {
        p50: percentile(broadcastSorted, 0.50),
        p95: percentile(broadcastSorted, 0.95),
        p99: percentile(broadcastSorted, 0.99),
        max: broadcastSorted.at(-1) ?? null,
      },
      commitToClientMs: {
        p50: percentile(receiptSorted, 0.50),
        p95: percentile(receiptSorted, 0.95),
        p99: percentile(receiptSorted, 0.99),
        max: receiptSorted.at(-1) ?? null,
      },
      resourceUse: {
        cpuUserMs: Number((cpu.user / 1000).toFixed(3)),
        cpuSystemMs: Number((cpu.system / 1000).toFixed(3)),
        rssDeltaBytes: memory.rss - memoryStarted.rss,
        heapUsedBytes: memory.heapUsed,
      },
      pass: false,
    };
  } finally {
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, "Latency test complete");
    }
    await gateway.close();
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

const isMain = process.argv[1]?.endsWith("delivery-latency.js");
if (isMain) {
  runLatencyLoad().then((report) => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.pass) process.exitCode = 1;
  }).catch((error) => {
    console.error(JSON.stringify({
      story: "KB-11-003",
      error: error?.message ?? "Latency harness failed.",
    }));
    process.exitCode = 1;
  });
}

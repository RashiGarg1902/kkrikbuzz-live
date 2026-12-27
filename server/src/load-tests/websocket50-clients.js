import http from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { WebSocket } from "ws";

import { createWebSocketGateway } from "../modules/realtime/websocket.gateway.js";

function deliveryEvent(seq) {
  return {
    eventType: "DeliveryAccepted",
    payload: {
      eventId: `load-event-${seq}`,
      eventVersion: 1,
      publicMatchId: "load-match",
      deliveryId: `load-delivery-${seq}`,
      ballSeq: seq,
      cycleId: "load-cycle",
      inningsId: "load-innings",
      delivery: {
        overNumber: Math.floor((seq - 1) / 6) + 1,
        attemptNumber: seq,
        strikerId: "batter-1",
        nonStrikerId: "batter-2",
        bowlerId: "bowler-1",
        batterRuns: seq % 4,
        extras: [],
        totalRuns: seq % 4,
        isLegal: true,
        dismissal: null,
        incident: null,
      },
      score: { runs: seq, wickets: 0, legalBalls: seq, target: null, status: "LIVE" },
    },
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runWebSocketLoad({
  clientCount = 50,
  durationMs = 10_000,
  eventIntervalMs = 500,
  reconnectCount = 1,
  heartbeatIntervalMs = 30_000,
} = {}) {
  if (!Number.isSafeInteger(clientCount) || clientCount < 50) {
    throw new Error("KB-11-002 requires at least 50 concurrent clients.");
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
    heartbeatIntervalMs,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `ws://127.0.0.1:${server.address().port}/ws`;

  const startedAt = Date.now();
  const cpuStarted = process.cpuUsage();
  const memoryStarted = process.memoryUsage();
  const clients = [];
  let connectionErrors = 0;
  let unexpectedDisconnects = 0;
  let reconnects = 0;
  let receiveCount = 0;
  let duplicates = 0;
  let gaps = 0;
  const seenByClient = new Map();

  async function connect(index) {
    const ws = new WebSocket(url);
    const seen = new Set();
    seenByClient.set(index, seen);
    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8"));
      if (frame.type === "delivery") {
        receiveCount += 1;
        if (seen.has(frame.eventId)) duplicates += 1;
        seen.add(frame.eventId);
      }
    });
    ws.on("unexpected-response", () => { connectionErrors += 1; });
    ws.on("error", () => { connectionErrors += 1; });
    ws.on("close", (code) => {
      if (code !== 1000 && code !== 1005) unexpectedDisconnects += 1;
    });
    await once(ws, "open");
    ws.send(JSON.stringify({
      protocolVersion: 1,
      type: "subscribe",
      matchId: "load-match",
      lastBallSeq: 0,
      lastChatSeq: 0,
      lastCommentarySeq: 0,
    }));
    await once(ws, "message");
    clients[index] = ws;
  }

  try {
    await Promise.all(Array.from({ length: clientCount }, (_, index) => connect(index)));

    let seq = 0;
    const timer = setInterval(() => {
      seq += 1;
      gateway.dispatch(deliveryEvent(seq)).catch(() => {
        connectionErrors += 1;
      });
    }, eventIntervalMs);

    if (reconnectCount > 0 && clients[0]) {
      await wait(Math.min(durationMs / 2, 1000));
      const old = clients[0];
      old.close(1000, "Load reconnect");
      await once(old, "close");
      reconnects += 1;
      await connect(0);
    }

    await wait(durationMs);
    clearInterval(timer);

    for (const seen of seenByClient.values()) {
      const sequence = [...seen].map((eventId) => Number(eventId.split("-").at(-1)));
      for (let index = 1; index < sequence.length; index += 1) {
        if (sequence[index] !== sequence[index - 1] + 1) gaps += 1;
      }
    }

    const cpu = process.cpuUsage(cpuStarted);
    const memory = process.memoryUsage();
    const endedAt = Date.now();
    const report = {
      reportId: randomUUID(),
      story: "KB-11-002",
      evidenceType: "loopback-gateway-load-not-postgresql-deployment",
      environment: {
        node: process.version,
        platform: `${process.platform}-${process.arch}`,
        network: "loopback",
        database: "not-used-by-gateway-load-harness",
      },
      clientCount,
      durationMs: endedAt - startedAt,
      eventRatePerSecond: Number((seq / ((endedAt - startedAt) / 1000)).toFixed(3)),
      eventsGenerated: seq,
      connectionsOpened: clientCount,
      activeConnections: gateway.registry.size,
      connectionErrors,
      unexpectedDisconnects,
      reconnects,
      receives: receiveCount,
      duplicates,
      gaps,
      resourceUse: {
        cpuUserMs: Number((cpu.user / 1000).toFixed(2)),
        cpuSystemMs: Number((cpu.system / 1000).toFixed(2)),
        rssDeltaBytes: memory.rss - memoryStarted.rss,
        heapUsedBytes: memory.heapUsed,
      },
      pass:
        gateway.registry.size >= clientCount &&
        connectionErrors === 0 &&
        receiveCount > 0 &&
        duplicates === 0,
    };

    return report;
  } finally {
    for (const ws of clients) {
      if (ws?.readyState === WebSocket.OPEN) ws.close(1000, "Load complete");
    }
    await gateway.close();
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

const isMain = process.argv[1]?.endsWith("websocket50-clients.js");
if (isMain) {
  runWebSocketLoad().then((report) => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.pass) process.exitCode = 1;
  }).catch((error) => {
    console.error(JSON.stringify({
      story: "KB-11-002",
      error: error?.message ?? "Load harness failed.",
    }));
    process.exitCode = 1;
  });
}

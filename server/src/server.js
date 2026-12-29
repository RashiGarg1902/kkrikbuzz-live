import prisma from "./lib/prisma.js";
import { config } from "./config/index.js";
import { createApp } from "./app.js";
import { startSimulatorWithRetry } from "./modules/simulator/index.js";
import {
  createWebSocketGateway,
  startOutboxDispatchLoop,
} from "./modules/realtime/index.js";
import { createLogger } from "./lib/logger.js";
import { startCommentaryJobWorker } from "./modules/jobs/index.js";
const app = createApp({ db: prisma });
const logger = createLogger({ level: config.logLevel });
let outboxDispatchLoop = null;
let commentaryJobWorker = null;
let realtimeGateway = null;
let simulatorStartup = null;
const simulatorStartupAbort = new AbortController();
let server = null;
let shuttingDown = false;

async function start() {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1 AS ready`;
  } catch (error) {
    logger.error("Database readiness check failed", {
      code: error?.code,
      name: error?.name,
    });
    throw error;
  }

  server = app.listen(config.port, () => {
    logger.info("Server running", { port: config.port });
  });
  realtimeGateway = createWebSocketGateway({
    server,
    allowedOrigins: config.cors.allowedOrigins,
    enforceOrigin: config.nodeEnv === "production",
  });
  app.locals.realtimeGateway = realtimeGateway;

  commentaryJobWorker = startCommentaryJobWorker({
    db: prisma,
    logger,
  });
  outboxDispatchLoop = await startOutboxDispatchLoop({
    gateway: realtimeGateway,
    db: prisma,
  }).catch((error) => {
    logger.error("Outbox dispatch startup failed", {
      code: error?.code,
      name: error?.name,
    });
    return null;
  });

  simulatorStartup = startSimulatorWithRetry({
    db: prisma,
    logger,
    signal: simulatorStartupAbort.signal,
  }).catch((error) => {
    logger.error("Simulator startup failed", {
      code: error?.code,
      name: error?.name,
    });
    return null;
  });
}

async function stopServices() {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("Graceful shutdown started");
  simulatorStartupAbort.abort();
  await new Promise((resolve) => server?.close(() => resolve()));
  await commentaryJobWorker?.stop();
  await outboxDispatchLoop?.stop();
  await realtimeGateway?.close();
  try {
    const simulatorService = await simulatorStartup;
    await simulatorService?.stop();
  } catch (error) {
    logger.error("Simulator shutdown failed", {
      code: error?.code,
      message: error?.message,
    });
  }
  await prisma.$disconnect();
  logger.info("Graceful shutdown completed");
  process.exit(0);
}

process.once("SIGTERM", stopServices);
process.once("SIGINT", stopServices);

start().catch((error) => {
  logger.error("Server startup aborted", {
    code: error?.code,
    name: error?.name,
  });
  process.exit(1);
});

export default app;

import express from "express";
import cors from "cors";
import { createDeliveryHistoryRouter } from "./modules/match/index.js";
import { createAuthRouter } from "./modules/auth/index.js";
import {
  notFoundMiddleware,
  errorMiddleware,
} from "./api/middleware/error.middleware.js";
import { requestContextMiddleware } from "./api/middleware/requestLogging.middleware.js";
import { createLogger } from "./lib/logger.js";
import { config } from "./config/index.js";
import { openAIAdapter } from "./modules/ai/index.js";
import {
  getLivenessSnapshot,
  getReadinessSnapshot,
  getSimulatorSnapshot,
  getWorkerSnapshot,
} from "./api/health.service.js";

export function createApp({
  db,
  moderateChat,
  aiAdapter = openAIAdapter,
  logger = createLogger({ level: config.logLevel }),
} = {}) {
  const app = express();

  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.nodeEnv !== "production") {
        callback(null, true);
        return;
      }
      callback(null, config.cors.allowedOrigins.includes(origin));
    },
  }));
  app.use(express.json({ limit: "64kb" }));
  app.use(requestContextMiddleware({ logger }));

  app.get("/api/health/live", async (_req, res) => {
    const liveness = await getLivenessSnapshot();
    res.status(liveness.status === "ok" ? 200 : 503).json({
      success: liveness.status === "ok",
      data: liveness,
    });
  });
  app.get("/api/health/ready", async (_req, res) => {
    const readiness = await getReadinessSnapshot(db);
    res.status(readiness.status === "ready" ? 200 : 503).json({
      success: readiness.status === "ready",
      data: readiness,
    });
  });
  app.get("/api/health/simulator", async (_req, res) => {
    const simulator = await getSimulatorSnapshot(db);
    res.status(["ok", "idle"].includes(simulator.status) ? 200 : 503).json({
      success: ["ok", "idle"].includes(simulator.status),
      data: simulator,
    });
  });
  app.get("/api/health/workers", async (_req, res) => {
    const workers = await getWorkerSnapshot(db);
    const gateway = app.locals.realtimeGateway;
    if (gateway?.registry instanceof Map) {
      workers.websocket = {
        activeConnections: gateway.registry.size,
      };
    }
    res.status(workers.status === "ok" ? 200 : 503).json({
      success: workers.status === "ok",
      data: workers,
    });
  });
  app.get("/api/health", async (_req, res) => {
    res.status(200).json({ success: true, data: await getLivenessSnapshot() });
  });

  app.use(createDeliveryHistoryRouter({ db, moderateChat, logger, aiAdapter }));
  app.use(createAuthRouter({ db }));
  app.use(notFoundMiddleware);
  app.use((error, req, res, next) =>
    errorMiddleware(error, req, res, next, { logger }),
  );

  return app;
}

export default createApp();

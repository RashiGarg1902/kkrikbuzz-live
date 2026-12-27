import { randomUUID } from "node:crypto";

export function requestContextMiddleware({ logger, sinkFailure } = {}) {
  return (req, res, next) => {
    const supplied = req.get?.("x-request-id");
    const requestId =
      typeof supplied === "string" &&
      /^[A-Za-z0-9._:-]{1,128}$/.test(supplied.trim())
        ? supplied.trim()
        : randomUUID();
    const startedAt = process.hrtime.bigint();

    req.requestId = requestId;
    res.set("x-request-id", requestId);

    res.once("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      try {
        logger?.info("Request completed", {
          requestId,
          method: req.method,
          route: req.route?.path || req.originalUrl,
          status: res.statusCode,
          durationMs: Number(durationMs.toFixed(2)),
        });
      } catch (error) {
        sinkFailure?.(error);
      }
    });

    next();
  };
}

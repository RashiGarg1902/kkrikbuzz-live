import { randomUUID } from "node:crypto";
import {
  AppError,
  ConflictError,
  DependencyUnavailableError,
  NotFoundError,
  ValidationError,
} from "../../lib/errors.js";

export function requestIdMiddleware(req, res, next) {
  const supplied = req.get("x-request-id");
  const requestId =
    typeof supplied === "string" &&
    /^[A-Za-z0-9._:-]{1,128}$/.test(supplied.trim())
      ? supplied.trim()
      : randomUUID();
  req.requestId = requestId;
  res.set("x-request-id", requestId);
  next();
}

export function notFoundMiddleware(req, _res, next) {
  next(
    new NotFoundError(
      `Route ${req.method} ${req.originalUrl} was not found.`,
      "ROUTE_NOT_FOUND",
    ),
  );
}

function fromPrismaError(error) {
  if (error?.code === "P2002") {
    return new ConflictError(
      "The request conflicts with existing data.",
      "DATABASE_CONFLICT",
    );
  }
  if (error?.code === "P2025") {
    return new NotFoundError("Resource not found.", "RESOURCE_NOT_FOUND");
  }
  if (error?.code === "P2003") {
    return new ConflictError(
      "The request references invalid data.",
      "INVALID_REFERENCE",
    );
  }
  if (
    error?.code === "ECONNREFUSED" ||
    error?.code === "P1001" ||
    error?.code === "P1002"
  ) {
    return new DependencyUnavailableError();
  }
  return null;
}

function normalizeError(error) {
  if (error instanceof AppError) {
    return error;
  }

  const prismaError = fromPrismaError(error);
  if (prismaError) {
    return prismaError;
  }

  if (error?.type === "entity.parse.failed") {
    return new ValidationError("Malformed JSON request body.");
  }

  if (
    error?.code === "INVALID_AFTER_SEQ" ||
    error?.code === "INVALID_LIMIT" ||
    error?.code === "LIMIT_TOO_LARGE"
  ) {
    return new ValidationError(error.message, error.details);
  }

  if (error?.status >= 400 && error?.status < 600 && error?.code) {
    return new AppError(error.message, {
      statusCode: error.status,
      code: error.code,
      details: error.details,
    });
  }

  return new AppError(
    "An unexpected error occurred.",
    { statusCode: 500, code: "INTERNAL_ERROR", operational: false },
  );
}

export function errorMiddleware(error, req, res, _next, { logger } = {}) {
  const normalized = normalizeError(error);
  const requestId = req.requestId || req.get?.("x-request-id");
  const body = {
    success: false,
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
    },
  };
  if (requestId) {
    body.requestId = requestId;
  }

  if (!normalized.operational) {
    logger?.error("Unexpected error", {
      requestId,
      code: error?.code,
      name: error?.name,
      message: error?.message,
      stack: error?.stack,
    });
  } else {
    logger?.warn("Operational error", {
      requestId,
      code: normalized.code,
      status: normalized.statusCode,
    });
  }

  res.status(normalized.statusCode).json(body);
}

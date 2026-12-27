import test from "node:test";
import assert from "node:assert/strict";

import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
  DependencyUnavailableError,
} from "../../lib/errors.js";
import {
  requestIdMiddleware,
  notFoundMiddleware,
  errorMiddleware,
} from "../../api/middleware/error.middleware.js";

function responseMock() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) {
      this.headers[name] = value;
    },
    get(name) {
      return this.headers[name];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("application error types expose stable HTTP metadata", () => {
  assert.equal(new ValidationError("Bad input").statusCode, 400);
  assert.equal(new NotFoundError("Missing").statusCode, 404);
  assert.equal(new ConflictError("Conflict").statusCode, 409);
  assert.equal(new DependencyUnavailableError().statusCode, 503);
});

test("request ID middleware accepts or generates an ID", () => {
  const req = {
    get(name) {
      return name === "x-request-id" ? "client-request-1" : null;
    },
  };
  const res = responseMock();
  let reached = false;
  requestIdMiddleware(req, res, () => {
    reached = true;
  });
  assert.equal(reached, true);
  assert.equal(req.requestId, "client-request-1");
  assert.equal(res.headers["x-request-id"], "client-request-1");
});

test("request ID middleware rejects unsafe supplied IDs", () => {
  const req = {
    get(name) {
      return name === "x-request-id" ? "unsafe\r\nheader" : null;
    },
  };
  const res = responseMock();
  requestIdMiddleware(req, res, () => {});

  assert.match(req.requestId, /^[A-Za-z0-9._:-]{1,128}$/);
  assert.equal(res.headers["x-request-id"], req.requestId);
});

test("not-found middleware uses the centralized error contract", () => {
  const req = { method: "GET", originalUrl: "/missing" };
  let forwarded;
  notFoundMiddleware(req, responseMock(), (error) => {
    forwarded = error;
  });
  assert.equal(forwarded.code, "ROUTE_NOT_FOUND");
  assert.equal(forwarded.statusCode, 404);
});

test("known, unexpected and Prisma errors use safe envelopes", () => {
  const res = responseMock();
  errorMiddleware(
    new ValidationError("Bad input", { field: "limit" }),
    { requestId: "request-1", get: () => null, app: { get: () => "production" } },
    res,
    () => {},
  );
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    success: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "Bad input",
      details: { field: "limit" },
    },
    requestId: "request-1",
  });

  const unexpected = responseMock();
  errorMiddleware(
    new Error("postgres://secret/value:password"),
    { requestId: "request-2", get: () => null, app: { get: () => "production" } },
    unexpected,
    () => {},
  );
  assert.equal(unexpected.statusCode, 500);
  assert.equal(unexpected.body.error.code, "INTERNAL_ERROR");
  assert.equal(
    unexpected.body.error.message,
    "An unexpected error occurred.",
  );
  assert.equal(JSON.stringify(unexpected.body).includes("postgres://"), false);

  const prisma = responseMock();
  errorMiddleware(
    { code: "P2002" },
    { requestId: "request-3", get: () => null, app: { get: () => "production" } },
    prisma,
    () => {},
  );
  assert.equal(prisma.statusCode, 409);
  assert.equal(prisma.body.error.code, "DATABASE_CONFLICT");
});

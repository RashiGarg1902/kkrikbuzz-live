import test from "node:test";
import assert from "node:assert/strict";

import { validateInput } from "../../api/middleware/validate.middleware.js";
import {
  publicMatchParamsSchema,
  deliveryHistoryQuerySchema,
} from "../../api/schemas/match.schemas.js";
import { createDeliveryHistoryRouter } from "../../modules/match/routes/deliveryHistory.routes.js";
import express from "express";
import { requestIdMiddleware, notFoundMiddleware, errorMiddleware } from "../../api/middleware/error.middleware.js";

test("request validation normalizes public ID and pagination", () => {
  const middleware = validateInput({
    params: publicMatchParamsSchema,
    query: deliveryHistoryQuerySchema,
  });
  const req = {
    params: { publicId: " demo " },
    query: { afterSeq: "101", limit: "25" },
  };
  let forwardedError;
  middleware(req, {}, (error) => {
    forwardedError = error;
  });
  assert.equal(forwardedError, undefined);
  assert.equal(req.params.publicId, "demo");
  assert.deepEqual(req.query, { afterSeq: 101, limit: 25 });
});

test("request validation rejects unknown fields and malformed values", () => {
  const middleware = validateInput({
    params: publicMatchParamsSchema,
    query: deliveryHistoryQuerySchema,
  });

  for (const req of [
    { params: { publicId: "demo" }, query: { limit: "101" } },
    { params: { publicId: "bad public id" }, query: {} },
    { params: { publicId: "demo" }, query: { afterSeq: "-1" } },
    { params: { publicId: "demo" }, query: { beforeSeq: "0" } },
    { params: { publicId: "demo" }, query: { afterSeq: "1", beforeSeq: "10" } },
    { params: { publicId: "demo" }, query: { unexpected: "true" } },
  ]) {
    let forwardedError;
    middleware(req, {}, (error) => {
      forwardedError = error;
    });
    assert.equal(forwardedError?.code, "VALIDATION_ERROR");
    assert.ok(forwardedError.details.fields);
  }
});

test("invalid delivery request does not invoke application service", async () => {
  let serviceCalls = 0;
  const app = express();
  app.use(requestIdMiddleware);
  app.use(
    createDeliveryHistoryRouter({
      db: {
        match: {
          findUnique: async () => {
            serviceCalls++;
            return { id: "match-1", publicId: "demo", cycles: [] };
          },
        },
      },
    }),
  );
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(
      `http://127.0.0.1:${port}/api/v1/matches/demo/deliveries?limit=101`,
    );
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(body.error.code, "VALIDATION_ERROR");
    assert.equal(serviceCalls, 0);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("delivery API returns recent and older pages through the backward cursor", async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    id: `delivery-${i + 1}`,
    seq: i + 1,
    extras: [],
    dismissals: [],
    striker: { id: "batter", name: "Batter" },
    bowler: { id: "bowler", name: "Bowler" },
  }));
  const app = express();
  app.use(createDeliveryHistoryRouter({
    db: {
      match: { findUnique: async () => ({ id: "match-1", publicId: "demo" }) },
      delivery: {
        findMany: async ({ where, take }) => rows
          .filter((row) => where.seq === undefined || row.seq < where.seq.lt)
          .toReversed()
          .slice(0, take),
      },
    },
  }));
  app.use(errorMiddleware);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}/api/v1/matches/demo/deliveries`;
    const recent = await (await fetch(`${base}?beforeSeq=9007199254740991&limit=2`)).json();
    const older = await (await fetch(`${base}?beforeSeq=4&limit=2`)).json();
    assert.deepEqual(recent.data.deliveries.map((row) => row.seq), [4, 5]);
    assert.deepEqual(older.data.deliveries.map((row) => row.seq), [2, 3]);
    assert.equal(recent.data.deliveries[0].striker.name, "Batter");
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("Epic 7 compatibility routes support cycle-scoped leaderboard and authenticate submissions", async () => {
  let requestedCycle;
  const app = express();
  app.use(express.json());
  app.use(createDeliveryHistoryRouter({
    db: {
      match: {
        findUnique: async ({ where }) =>
          where.publicId ? { id: "match-1", publicId: "demo" } : null,
      },
      matchCycle: {
        findFirst: async ({ where }) => {
          requestedCycle = where;
          return { id: "cycle-1", cycleNumber: 1, status: "LIVE" };
        },
      },
      prediction: { findMany: async () => [] },
    },
  }));
  app.use(errorMiddleware);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const leaderboard = await fetch(
      `http://127.0.0.1:${port}/api/matches/demo/leaderboard?cycleId=cycle-1`,
    );
    const body = await leaderboard.json();
    assert.equal(leaderboard.status, 200);
    assert.equal(body.data.cycle.cycleId, "cycle-1");
    assert.deepEqual(requestedCycle, { id: "cycle-1", matchId: "match-1" });

    const predictionState = await fetch(
      `http://127.0.0.1:${port}/api/v1/matches/demo/predictions/me`,
    );
    assert.equal(predictionState.status, 401);

    const submission = await fetch(
      `http://127.0.0.1:${port}/api/matches/demo/predictions`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bucket: "ZERO_TO_FIVE" }),
      },
    );
    assert.equal(submission.status, 401);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  validateDeliveryHistoryQuery,
  DeliveryHistoryValidationError,
  mapDeliveryHistory,
  getDeliveryHistory,
  DeliveryHistoryError,
  deliveryHistoryController,
} from "../../modules/match/index.js";

function responseMock() {
  return {
    statusCode: 200,
    body: null,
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

test("delivery history query defaults and parses pagination", () => {
  assert.deepEqual(validateDeliveryHistoryQuery({}), {
    afterSeq: 0,
    limit: 20,
  });
  assert.deepEqual(
    validateDeliveryHistoryQuery({ afterSeq: "101", limit: "25" }),
    { afterSeq: 101, limit: 25 },
  );
  assert.deepEqual(
    validateDeliveryHistoryQuery({ beforeSeq: "101", limit: "25" }),
    { beforeSeq: 101, limit: 25 },
  );
});

test("delivery history query rejects invalid or excessive pagination", () => {
  for (const query of [
    { afterSeq: "-1" },
    { afterSeq: "abc" },
    { beforeSeq: "0" },
    { beforeSeq: "10", afterSeq: "1" },
    { limit: "0" },
    { limit: "101" },
  ]) {
    assert.throws(
      () => validateDeliveryHistoryQuery(query),
      (error) => error instanceof DeliveryHistoryValidationError,
    );
  }
});

test("backward pagination returns the nearest older deliveries in ascending order", async () => {
  const db = {
    match: { findUnique: async () => ({ id: "match-1", publicId: "demo" }) },
    delivery: {
      findMany: async ({ where, orderBy, take, include }) => {
        assert.deepEqual(where.seq, { lt: 12 });
        assert.equal(orderBy.seq, "desc");
        assert.equal(take, 2);
        assert.ok(include.striker && include.nonStriker && include.bowler && include.commentary);
        return [
          { id: "11", seq: 11, striker: { name: "Batter" }, bowler: { name: "Bowler" }, commentary: { status: "PENDING", content: null } },
          { id: "10", seq: 10 },
        ];
      },
    },
  };
  const result = await getDeliveryHistory("demo", { beforeSeq: 12, limit: 2 }, db);
  assert.deepEqual(result.deliveries.map((item) => item.seq), [10, 11]);
  assert.equal(result.deliveries[1].striker.name, "Batter");
  assert.equal(result.deliveries[1].commentary.status, "PENDING");
});

test("delivery response mapper exposes relevant public facts without internals", () => {
  const mapped = mapDeliveryHistory({
    id: "delivery-1",
    seq: 101,
    cycleId: "cycle-1",
    inningsId: "innings-1",
    innings: { inningsNumber: 2 },
    overNumber: 17,
    attemptNumber: 1,
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    bowlerId: "bowler-1",
    batterRuns: 4,
    totalRuns: 4,
    isLegal: true,
    isFreeHit: true,
    extras: [{ type: "WIDE", runs: 1 }],
    dismissals: [
      {
        dismissedPlayerId: "batter-1",
        type: "CAUGHT",
        primaryFielderId: "fielder-1",
        assistingFielderId: null,
        isBowlerCredited: true,
        incidentContext: { location: "long-on" },
      },
    ],
  });

  assert.equal(mapped.seq, 101);
  assert.equal(mapped.inningsNumber, 2);
  assert.equal(mapped.extras[0].type, "WIDE");
  assert.equal(mapped.isFreeHit, true);
  assert.equal(mapped.dismissal.type, "CAUGHT");
  assert.equal("matchId" in mapped, false);
});

test("unknown public match returns not-found history error", async () => {
  const db = {
    match: { findUnique: async () => null },
  };
  await assert.rejects(
    () => getDeliveryHistory("missing", { afterSeq: 0, limit: 20 }, db),
    (error) =>
      error instanceof DeliveryHistoryError &&
      error.code === "MATCH_NOT_FOUND" &&
      error.status === 404,
  );
});

test("historical delivery retrieval is ascending and sequence-filtered", async () => {
  const db = {
    match: {
      findUnique: async () => ({ id: "match-1", publicId: "demo", cycles: [] }),
    },
    delivery: {
      findMany: async ({ where, orderBy, take, include }) => {
        assert.equal(where.matchId, "match-1");
        assert.equal(where.seq.gt, 100);
        assert.equal(orderBy.seq, "asc");
        assert.equal(take, 20);
        assert.ok(include.striker && include.nonStriker && include.bowler);
        return [
          {
            id: "delivery-101",
            seq: 101,
            cycleId: "cycle-1",
            inningsId: "innings-1",
            innings: { inningsNumber: 1 },
            overNumber: 17,
            attemptNumber: 1,
            strikerId: "batter-1",
            nonStrikerId: "batter-2",
            bowlerId: "bowler-1",
            striker: { id: "batter-1", name: "Batter One" },
            nonStriker: { id: "batter-2", name: "Batter Two" },
            bowler: { id: "bowler-1", name: "Bowler One" },
            batterRuns: 4,
            totalRuns: 4,
            isLegal: true,
            extras: [],
            dismissals: [],
          },
        ];
      },
    },
  };

  const history = await getDeliveryHistory(
    "demo",
    { afterSeq: 100, limit: 20 },
    db,
  );
  assert.equal(history.deliveries[0].seq, 101);
  assert.equal(history.deliveries[0].inningsNumber, 1);
  assert.equal(history.deliveries[0].striker.name, "Batter One");
  assert.equal(history.deliveries[0].nonStriker.name, "Batter Two");
  assert.equal(history.deliveries[0].bowler.name, "Bowler One");
});

test("empty delivery history returns an empty collection", async () => {
  const db = {
    match: { findUnique: async () => ({ id: "match-1", publicId: "demo" }) },
    delivery: { findMany: async () => [] },
  };

  const history = await getDeliveryHistory(
    "demo",
    { afterSeq: 100, limit: 20 },
    db,
  );
  assert.deepEqual(history.deliveries, []);
});

test("history controller returns standard success and 404 envelopes", async () => {
  const db = {
    match: {
      findUnique: async ({ where }) =>
        where.publicId === "demo" ? { id: "match-1", publicId: "demo" } : null,
    },
    delivery: { findMany: async () => [] },
  };
  const handler = deliveryHistoryController({ db });

  const success = responseMock();
  await handler(
    {
      params: { publicId: "demo" },
      query: { afterSeq: "100", limit: "20" },
      requestId: "request-1",
      get: () => null,
    },
    success,
  );
  assert.equal(success.statusCode, 200);
  assert.deepEqual(success.body.data.deliveries, []);
  assert.equal(success.body.meta.requestId, "request-1");

  const missing = responseMock();
  await handler(
    {
      params: { publicId: "missing" },
      query: {},
      requestId: "request-2",
      get: () => null,
    },
    missing,
  );
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.error.code, "MATCH_NOT_FOUND");
});

test("history controller rejects invalid pagination", async () => {
  const handler = deliveryHistoryController({ db: {} });
  const response = responseMock();
  await handler(
    {
      params: { publicId: "demo" },
      query: { limit: "101" },
      requestId: "request-3",
      get: () => null,
    },
    response,
  );
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.error.code, "LIMIT_TOO_LARGE");
});

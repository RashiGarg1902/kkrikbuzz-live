import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateJobRetryDelay,
  claimPendingJob,
  classifyJobError,
  completeJob,
  createJobWorker,
  enqueueJob,
  failJob,
  renewJobClaim,
  retryJob,
} from "../../modules/jobs/index.js";
import {
  createCommentaryJobHandler,
} from "../../modules/jobs/index.js";
import { commentaryJobDedupeKey } from "../../modules/match/index.js";

test("commentary job dedupe key is stable by delivery identity", () => {
  assert.equal(
    commentaryJobDedupeKey("delivery-1"),
    "commentary:delivery-1",
  );
  assert.equal(
    commentaryJobDedupeKey("delivery-1"),
    commentaryJobDedupeKey("delivery-1"),
  );
});

test("commentary worker loads committed facts and persists provider output", async () => {
  let persisted = null;
  const db = {
    delivery: {
      findUnique: async () => ({
        id: "delivery-1",
        seq: 5,
        overNumber: 1,
        attemptNumber: 1,
        batterRuns: 4,
        totalRuns: 4,
        isLegal: true,
        extras: [],
        dismissals: [],
      }),
    },
    $transaction: async (callback) => callback({
      delivery: {
        findUnique: async () => ({
          id: "delivery-1",
          matchId: "match-1",
          seq: 5,
          match: { publicId: "demo" },
        }),
      },
      commentary: {
        findUnique: async () => null,
        upsert: async ({ create }) => {
          persisted = create;
          return { id: "commentary-1", ...create };
        },
      },
      outboxEvent: { create: async () => ({ id: "event-1" }) },
    }),
  };
  const handler = createCommentaryJobHandler({
    db,
    adapter: {
      generateCommentary: async (facts) => ({
        text: `${facts.batterRuns} runs scored.`,
        model: "test-model",
      }),
    },
  });

  const result = await handler({
    matchId: "match-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    deliveryId: "delivery-1",
  });

  assert.equal(result.commentaryStatus, "GENERATED");
  assert.equal(persisted.deliveryId, "delivery-1");
  assert.equal(persisted.content, "4 runs scored.");
  assert.equal(persisted.model, "test-model");
});

test("job repository enqueues with stable dedupe key and atomic claim", async () => {
  const queries = [];
  const db = {
    $queryRaw: async (strings) => {
      const sql = strings.join("?");
      queries.push(sql);
      if (sql.includes("INSERT INTO")) {
        return [{ id: "job-1", type: "ASK_MATCH", dedupeKey: "ask-1" }];
      }
      return [{
        id: "job-1",
        type: "ASK_MATCH",
        payload: { matchId: "match-1", question: "Who won?" },
        attempts: 1,
        maxAttempts: 5,
      }];
    },
  };

  const enqueued = await enqueueJob({
    type: "ASK_MATCH",
    payload: { matchId: "match-1", question: "Who won?" },
    dedupeKey: "ask-1",
    db,
  });
  const claimed = await claimPendingJob({
    workerId: "worker-1",
    claimDurationMs: 30000,
    jobTypes: ["ASK_MATCH"],
    db,
  });

  assert.equal(enqueued.dedupeKey, "ask-1");
  assert.equal(claimed.attempts, 1);
  assert.match(queries[0], /ON CONFLICT \("dedupeKey"\)/);
  assert.match(queries[1], /FOR UPDATE SKIP LOCKED/);
  assert.match(queries[1], /"availableAt" <= NOW\(\)/);
  assert.match(queries[1], /"lockedAt" \+ \(\? \* interval '1 millisecond'\)/);
  assert.match(queries[1], /"attempts" < "maxAttempts"/);
  assert.match(queries[1], /Claim expired after maximum attempts/);
  assert.match(queries[1], /"type" = ANY\(\?::"JobType"\[\]\)/);
  assert.match(queries[1], /UPDATE "Commentary"/);
  assert.match(queries[1], /"Commentary"\."status" <> 'GENERATED'/);
  assert.match(queries[1], /Commentary job exhausted after maximum attempts/);
});

test("job lifecycle transitions are owner checked", async () => {
  const queries = [];
  const db = {
    $queryRaw: async (strings) => {
      const sql = strings.join("?");
      queries.push(sql);
      return [{ id: "job-1", status: "COMPLETED" }];
    },
  };

  await renewJobClaim({ jobId: "job-1", workerId: "worker-1", db });
  await completeJob({
    jobId: "job-1",
    workerId: "worker-1",
    result: { answer: "Team A" },
    db,
  });
  await retryJob({
    jobId: "job-1",
    workerId: "worker-1",
    retryDelayMs: 1000,
    errorMessage: "temporary",
    db,
  });
  await failJob({
    jobId: "job-1",
    workerId: "worker-1",
    errorMessage: "permanent",
    db,
  });

  for (const sql of queries) {
    assert.match(sql, /"lockedBy" = \?/);
  }
  assert.match(queries[1], /"completedAt" = NOW\(\)/);
  assert.match(queries[2], /"status" = 'PENDING'/);
  assert.match(queries[3], /"status" = 'FAILED'/);
});

test("worker completes a valid job outside the claim transaction", async () => {
  let handlerCalls = 0;
  let completeCalls = 0;
  let claimedTypes = null;
  const worker = createJobWorker({
    db: {},
    workerId: "worker-1",
    claimJob: async ({ jobTypes }) => {
      claimedTypes = jobTypes;
      return {
        id: "job-1",
        type: "ASK_MATCH",
        payload: { matchId: "match-1", question: "Who won?" },
        dedupeKey: "ask-1",
        attempts: 1,
        maxAttempts: 5,
      };
    },
    handlers: {
      ASK_MATCH: async (payload) => {
        handlerCalls += 1;
        return { answer: payload.question };
      },
    },
    complete: async ({ result }) => {
      completeCalls += 1;
      return { id: "job-1", result };
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const result = await worker.executeOne();
  assert.equal(result.completed, true);
  assert.equal(handlerCalls, 1);
  assert.equal(completeCalls, 1);
  assert.deepEqual(claimedTypes, ["ASK_MATCH"]);
});

test("worker schedules transient errors and terminally fails permanent errors", async () => {
  let attempt = 0;
  let retryCalls = 0;
  let failCalls = 0;
  let terminalCalls = 0;
  const worker = createJobWorker({
    db: {},
    workerId: "worker-1",
    baseDelayMs: 10,
    maxDelayMs: 100,
    rng: () => 0,
    claimJob: async () => ({
      id: "job-1",
      type: "ASK_MATCH",
      payload: { matchId: "match-1", question: "Who won?" },
      attempts: ++attempt,
      maxAttempts: 5,
    }),
    handlers: {
      ASK_MATCH: async () => {
        const error = new Error("provider unavailable");
        error.code = "PROVIDER_UNAVAILABLE";
        throw error;
      },
    },
    retry: async () => {
      retryCalls += 1;
    },
    fail: async () => {
      failCalls += 1;
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const transient = await worker.executeOne();
  assert.equal(transient.retried, true);
  assert.equal(retryCalls, 1);

  const permanentWorker = createJobWorker({
    db: {},
    workerId: "worker-2",
    claimJob: async () => ({
      id: "job-2",
      type: "ASK_MATCH",
      payload: { matchId: "match-1", question: "Who won?" },
      attempts: 1,
      maxAttempts: 5,
    }),
    handlers: {
      ASK_MATCH: async () => {
        const error = new Error("invalid request");
        error.code = "INVALID_PAYLOAD";
        throw error;
      },
    },
    retry: async () => {
      throw new Error("must not retry");
    },
    fail: async () => {
      failCalls += 1;
    },
    onTerminalFailure: async () => {
      terminalCalls += 1;
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const permanent = await permanentWorker.executeOne();
  assert.equal(permanent.failed, true);
  assert.equal(failCalls, 1);
  assert.equal(terminalCalls, 1);
});

test("job error classification and retry delay are bounded", () => {
  assert.equal(classifyJobError({ code: "INVALID_PAYLOAD" }), "PERMANENT");
  assert.equal(classifyJobError({ code: "ECONNRESET" }), "TRANSIENT");
  assert.equal(
    calculateJobRetryDelay({
      attempts: 3,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      rng: () => 0,
    }),
    400,
  );
  assert.equal(
    calculateJobRetryDelay({
      attempts: 20,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      rng: () => 0.99,
    }),
    1000,
  );
});

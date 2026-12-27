import test from "node:test";
import assert from "node:assert/strict";

import {
  createOrderedDispatchQueue,
  OrderedDispatchOverflowError,
} from "../../modules/realtime/index.js";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("same-match dispatches preserve invocation order", async () => {
  const observed = [];
  const queue = createOrderedDispatchQueue({
    dispatch: async ({ matchId, seq }) => {
      if (seq === 10) await delay(40);
      observed.push(`${matchId}:${seq}`);
    },
  });

  await Promise.all([
    queue.enqueue("demo", { matchId: "demo", seq: 10 }, 10),
    queue.enqueue("demo", { matchId: "demo", seq: 11 }, 10),
    queue.enqueue("demo", { matchId: "demo", seq: 12 }, 10),
  ]);

  assert.deepEqual(observed, ["demo:10", "demo:11", "demo:12"]);
});

test("different matches dispatch concurrently", async () => {
  let demoStarted = false;
  let otherFinished = false;
  const queue = createOrderedDispatchQueue({
    dispatch: async ({ matchId }) => {
      if (matchId === "demo") {
        demoStarted = true;
        await delay(50);
      } else {
        otherFinished = true;
      }
    },
  });

  const demo = queue.enqueue("demo", { matchId: "demo" }, 10);
  const other = queue.enqueue("other", { matchId: "other" }, 10);
  await other;

  assert.equal(demoStarted, true);
  assert.equal(otherFinished, true);
  await demo;
});

test("bounded queue rejects overflow and invokes the slow-client policy", () => {
  let overflowMatch = null;
  const queue = createOrderedDispatchQueue({
    dispatch: async () => delay(50),
    maxPendingPerMatch: 1,
    maxPendingBytesPerMatch: 100,
    onOverflow: (matchId) => {
      overflowMatch = matchId;
    },
  });

  queue.enqueue("demo", {}, 10);
  assert.throws(
    () => queue.enqueue("demo", {}, 10),
    (error) =>
      error instanceof OrderedDispatchOverflowError &&
      error.code === "DISPATCH_QUEUE_LIMIT",
  );
  assert.equal(overflowMatch, "demo");
});

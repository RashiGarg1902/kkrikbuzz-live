import test from "node:test";
import assert from "node:assert/strict";

import {
  MatchRepositoryError,
  createOrGetMatch,
  getMatchByPublicId,
  createDemoMatch,
  getMatchByPublicIdOrThrow,
  getMatchSubscriptionCursors,
  allocateNextBallSequence,
  allocateNextChatSequence,
} from "../../modules/match/index.js";

function matchDb(initialMatch = null) {
  const stored = initialMatch ? { ...initialMatch } : null;
  return {
    match: {
      upsert: async ({ where, create }) => {
        if (stored) return stored;
        Object.assign(create, { id: "match-1", cycles: [] });
        return { ...create, cycles: [] };
      },
      findUnique: async ({ where }) => {
        if (!stored || stored.publicId !== where.publicId) return null;
        return stored;
      },
    },
  };
}

test("demo match is initialized only once through public ID upsert", async () => {
  const db = {
    match: {
      upsert: async ({ create }) => ({
        id: "demo-match",
        ...create,
        cycles: [],
      }),
    },
  };

  const first = await createDemoMatch(db);
  const second = await createDemoMatch(db);

  assert.equal(first.id, "demo-match");
  assert.equal(second.id, "demo-match");
  assert.equal(first.publicId, "demo");
  assert.equal(first.nextBallSeq, 1);
  assert.equal(first.nextChatSeq, 1);
});

test("public match creation rejects an empty public ID", async () => {
  await assert.rejects(
    () => createOrGetMatch({ publicId: "  " }, matchDb()),
    (error) =>
      error instanceof MatchRepositoryError &&
      error.code === "INVALID_PUBLIC_ID",
  );
});

test("public ID lookup distinguishes unknown matches", async () => {
  const db = matchDb({ id: "match-1", publicId: "demo", cycles: [] });
  assert.equal((await getMatchByPublicId("demo", db)).id, "match-1");
  assert.equal(await getMatchByPublicId("missing", db), null);

  await assert.rejects(
    () => getMatchByPublicIdOrThrow("missing", db),
    (error) =>
      error instanceof MatchRepositoryError && error.code === "MATCH_NOT_FOUND",
  );
});

test("public ID lookup normalizes surrounding whitespace", async () => {
  const db = matchDb({ id: "match-1", publicId: "demo", cycles: [] });
  assert.equal((await getMatchByPublicId("  DEMO  ", db)).id, "match-1");
});

test("subscription cursors are derived from the next sequence values", async () => {
  const db = matchDb({
    id: "match-1",
    publicId: "demo",
    nextBallSeq: 9,
    nextChatSeq: 4,
    cycles: [],
  });

  assert.deepEqual(await getMatchSubscriptionCursors("demo", db), {
    matchId: "demo",
    currentBallSeq: 8,
    currentChatSeq: 3,
  });
});

test("ball and chat sequence allocators return monotonically increasing values", async () => {
  let ballCounter = 1;
  let chatCounter = 1;
  const tx = {
    $queryRaw: async (strings) => {
      const sql = strings.join("");
      if (sql.includes('"nextBallSeq"')) {
        const seq = ballCounter;
        ballCounter += 1;
        return [{ seq }];
      }
      if (sql.includes('"nextChatSeq"')) {
        const seq = chatCounter;
        chatCounter += 1;
        return [{ seq }];
      }
      return [];
    },
  };

  assert.equal(await allocateNextBallSequence(tx, "match-1"), 1);
  assert.equal(await allocateNextBallSequence(tx, "match-1"), 2);
  assert.equal(await allocateNextChatSequence(tx, "match-1"), 1);
  assert.equal(await allocateNextChatSequence(tx, "match-1"), 2);
});

test("sequence allocation rejects missing match references", async () => {
  await assert.rejects(
    () => allocateNextBallSequence({}, null),
    (error) =>
      error instanceof MatchRepositoryError &&
      error.code === "INVALID_MATCH_REFERENCE",
  );
});

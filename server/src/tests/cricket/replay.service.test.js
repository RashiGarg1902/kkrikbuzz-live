import test from "node:test";
import assert from "node:assert/strict";

import {
  getDeliveryReplay,
  getCommentaryReplay,
  getMatchSnapshot,
} from "../../modules/match/index.js";

test("delivery replay reads committed payloads in sequence order", async () => {
  let rawCall = 0;
  const db = {
    match: {
      findUnique: async () => ({
        id: "match-1",
        publicId: "demo",
        nextBallSeq: 106,
        nextChatSeq: 1,
      }),
    },
    $queryRaw: async (strings) => {
      rawCall += 1;
      const sql = strings.join("");
      if (sql.includes("MIN(")) {
        return [{ oldestBallSeq: 101 }];
      }
      assert.match(sql, /"payload"->>'ballSeq'\)::BIGINT >/);
      assert.match(sql, /ORDER BY \("payload"->>'ballSeq'\)::BIGINT ASC/);
      return [
        { payload: { eventId: "event-101", ballSeq: 101 } },
        { payload: { eventId: "event-102", ballSeq: 102 } },
      ];
    },
  };

  const replay = await getDeliveryReplay("demo", {
    afterSeq: 100,
    throughSeq: 105,
  }, db);

  assert.equal(rawCall, 2);
  assert.deepEqual(
    replay.events.map((event) => event.payload.ballSeq),
    [101, 102],
  );
  assert.equal(replay.oldestBallSeq, 101);
});

test("match snapshot exposes current cursors and current innings score", async () => {
  let findUniqueCalls = 0;
  const db = {
    match: {
      findUnique: async ({ where }) => {
        findUniqueCalls += 1;
        if (where.publicId) {
          return {
            id: "match-1",
            publicId: "demo",
            nextBallSeq: 106,
            nextChatSeq: 10,
          };
        }
        assert.equal(where.id, "match-1");
        return {
          cycles: [{
            cycleNumber: 3,
            status: "LIVE",
            homeTeam: {
              id: "team-home",
              name: "Blue Lions",
              shortName: "BL",
            },
            awayTeam: {
              id: "team-away",
              name: "Red Tigers",
              shortName: "RT",
            },
            innings: [{
              runs: 140,
              wickets: 2,
              legalBalls: 105,
              target: null,
              status: "LIVE",
              currentStrikerId: "batter-1",
              currentNonStrikerId: "batter-2",
              currentBowlerId: "bowler-1",
            }],
          }],
        };
      },
    },
  };

  const snapshot = await getMatchSnapshot("demo", db);

  assert.equal(findUniqueCalls, 2);
  assert.equal(snapshot.currentBallSeq, 105);
  assert.equal(snapshot.currentChatSeq, 9);
  assert.equal(snapshot.score.runs, 140);
  assert.equal(snapshot.match.publicId, "demo");
  assert.equal(snapshot.match.cycle.cycleNumber, 3);
  assert.equal(snapshot.match.cycle.status, "LIVE");
  assert.equal(snapshot.match.cycle.homeTeam.name, "Blue Lions");
  assert.equal(snapshot.match.cycle.awayTeam.name, "Red Tigers");
});

test("commentary replay is bounded by delivery high-water mark, not a lower cursor", async () => {
  let query;
  const db = {
    match: {
      findUnique: async () => ({
        id: "match-1",
        publicId: "demo",
      }),
    },
    commentary: {
      findMany: async (args) => {
        query = args;
        return [];
      },
    },
  };

  await getCommentaryReplay("demo", {
    afterSeq: 10,
    throughSeq: 15,
  }, db);

  assert.deepEqual(query.where.delivery.seq, { lte: 15 });
  assert.deepEqual(query.orderBy, { delivery: { seq: "asc" } });
});

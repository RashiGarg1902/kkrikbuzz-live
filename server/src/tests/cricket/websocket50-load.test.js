import test from "node:test";
import assert from "node:assert/strict";

import { runWebSocketLoad } from "../../load-tests/websocket50-clients.js";

test("50-client WebSocket load harness maintains connections and receives ordered events", { timeout: 30000 }, async () => {
  const report = await runWebSocketLoad({
    clientCount: 50,
    durationMs: 3000,
    eventIntervalMs: 250,
    reconnectCount: 1,
  });

  assert.equal(report.story, "KB-11-002");
  assert.equal(report.connectionsOpened, 50);
  assert.equal(report.activeConnections, 50);
  assert.ok(report.eventsGenerated >= 10);
  assert.ok(report.receives > 0);
  assert.equal(report.connectionErrors, 0);
  assert.equal(report.duplicates, 0);
  assert.equal(report.gaps, 0);
  assert.equal(report.pass, true);
});

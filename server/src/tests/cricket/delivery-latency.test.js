import test from "node:test";
import assert from "node:assert/strict";

import { runLatencyLoad } from "../../load-tests/delivery-latency.js";

test("delivery latency harness reports loopback metrics without false database acceptance", { timeout: 30000 }, async () => {
  const report = await runLatencyLoad({
    clientCount: 50,
    eventCount: 20,
    eventIntervalMs: 50,
  });

  assert.equal(report.story, "KB-11-003");
  assert.equal(report.formalPassPercentile, "p95");
  assert.equal(report.clientCount, 50);
  assert.ok(report.commitToClientMs.p50 >= 0);
  assert.ok(report.commitToClientMs.p95 <= 1000);
  assert.ok(report.commitToClientMs.p99 <= 1000);
  assert.equal(report.databaseCommitMeasured, false);
  assert.equal(report.evidenceType, "loopback-synthetic-not-database-commit");
  assert.equal(report.pass, false);
});

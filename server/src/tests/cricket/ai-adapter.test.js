import test from "node:test";
import assert from "node:assert/strict";

import {
  createOpenAIAdapter,
  OpenAIAdapterError,
  validateCommentaryText,
} from "../../modules/ai/index.js";
import { classifyJobError } from "../../modules/jobs/index.js";
import {
  getAIJobMetrics,
  recordAIJobMetric,
  resetAIJobMetrics,
} from "../../modules/ai/index.js";

test("OpenAI adapter normalizes provider outage and timeout responses", async () => {
  const outage = createOpenAIAdapter({
    apiKey: "test-key",
    timeoutMs: 100,
    fetchImpl: async () => ({ status: 503, ok: false }),
  });
  await assert.rejects(
    () => outage.generateCommentary({ deliveryId: "delivery-1" }),
    (error) => error instanceof OpenAIAdapterError &&
      error.code === "PROVIDER_UNAVAILABLE",
  );

  const missingKey = createOpenAIAdapter({ apiKey: null });
  await assert.rejects(
    () => missingKey.generateAnswer({ question: "What is the score?", facts: {} }),
    (error) => error instanceof OpenAIAdapterError &&
      error.code === "AI_NOT_CONFIGURED",
  );
});

test("OpenAI adapter validates one-line commentary and rejects malformed output", () => {
  assert.equal(validateCommentaryText("  A boundary.  ", 200), "A boundary.");
  assert.throws(
    () => validateCommentaryText("line one\nline two", 200),
    (error) => error instanceof OpenAIAdapterError &&
      error.code === "INVALID_RESPONSE",
  );
  assert.throws(
    () => validateCommentaryText("x".repeat(201), 200),
    (error) => error instanceof OpenAIAdapterError &&
      error.code === "INVALID_RESPONSE",
  );
});

test("AI permanent and transient provider errors use job retry classification", () => {
  assert.equal(classifyJobError({ code: "INVALID_RESPONSE" }), "PERMANENT");
  assert.equal(classifyJobError({ code: "AI_NOT_CONFIGURED" }), "PERMANENT");
  assert.equal(classifyJobError({ code: "PROVIDER_RATE_LIMIT" }), "TRANSIENT");
  assert.equal(classifyJobError({ code: "PROVIDER_UNAVAILABLE" }), "TRANSIENT");
});

test("AI job metrics expose queued, succeeded, retried and terminal failures", () => {
  resetAIJobMetrics();
  recordAIJobMetric("queued");
  recordAIJobMetric("succeeded");
  recordAIJobMetric("retried");
  recordAIJobMetric("terminalFailed");
  assert.deepEqual(getAIJobMetrics(), {
    queued: 1,
    succeeded: 1,
    retried: 1,
    terminalFailed: 1,
  });
});

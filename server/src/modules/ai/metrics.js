const aiJobMetrics = {
  queued: 0,
  succeeded: 0,
  retried: 0,
  terminalFailed: 0,
};

export function recordAIJobMetric(name) {
  if (Object.prototype.hasOwnProperty.call(aiJobMetrics, name)) {
    aiJobMetrics[name] += 1;
  }
  return getAIJobMetrics();
}

export function getAIJobMetrics() {
  return { ...aiJobMetrics };
}

export function resetAIJobMetrics() {
  for (const name of Object.keys(aiJobMetrics)) aiJobMetrics[name] = 0;
  return getAIJobMetrics();
}

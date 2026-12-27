const simulatorLeaseMetrics = {
  acquired: 0,
  takenOver: 0,
  acquisitionFailed: 0,
  renewed: 0,
  renewalFailed: 0,
  released: 0,
  releaseFailed: 0,
  ownershipLost: 0,
};

export function recordSimulatorLeaseMetric(name) {
  if (Object.prototype.hasOwnProperty.call(simulatorLeaseMetrics, name)) {
    simulatorLeaseMetrics[name] += 1;
  }
  return getSimulatorLeaseMetrics();
}

export function getSimulatorLeaseMetrics() {
  return { ...simulatorLeaseMetrics };
}

export function resetSimulatorLeaseMetrics() {
  for (const name of Object.keys(simulatorLeaseMetrics)) {
    simulatorLeaseMetrics[name] = 0;
  }
  return getSimulatorLeaseMetrics();
}

function validateRunCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer.`);
  }
}

export function calculateCompletedRuns({
  batterRuns = 0,
  wideRuns = 0,
  noBallRuns = 0,
  byeRuns = 0,
  legByeRuns = 0,
}) {
  for (const [label, value] of Object.entries({
    batterRuns,
    wideRuns,
    noBallRuns,
    byeRuns,
    legByeRuns,
  })) {
    validateRunCount(value, label);
  }

  const completedRuns =
    batterRuns +
    byeRuns +
    legByeRuns +
    Math.max(0, wideRuns - 1) +
    Math.max(0, noBallRuns - 1);

  validateRunCount(completedRuns, "completedRuns");
  return completedRuns;
}

export function rotateBattingEnds({
  strikerId,
  nonStrikerId,
  completedRuns = 0,
  overCompleted = false,
}) {
  if (!strikerId || !nonStrikerId || strikerId === nonStrikerId) {
    throw new TypeError("Two different batter IDs are required.");
  }
  validateRunCount(completedRuns, "completedRuns");

  const endsExchange = Boolean(completedRuns % 2) !== Boolean(overCompleted);

  return {
    strikerId: endsExchange ? nonStrikerId : strikerId,
    nonStrikerId: endsExchange ? strikerId : nonStrikerId,
    strikeChanged: endsExchange,
  };
}

export function getBatterEndAfterOver(end, overCompleted) {
  if (end !== "STRIKER_END" && end !== "NON_STRIKER_END") {
    throw new TypeError("end must be STRIKER_END or NON_STRIKER_END.");
  }

  if (!overCompleted) return end;
  return end === "STRIKER_END" ? "NON_STRIKER_END" : "STRIKER_END";
}

export function placeBattersAfterWicket({
  survivorId,
  survivorEnd,
  incomingBatterId,
  overCompleted = false,
}) {
  const finalSurvivorEnd = getBatterEndAfterOver(survivorEnd, overCompleted);
  const incomingEnd =
    finalSurvivorEnd === "STRIKER_END" ? "NON_STRIKER_END" : "STRIKER_END";

  return {
    strikerAfterId:
      finalSurvivorEnd === "STRIKER_END" ? survivorId : incomingBatterId,
    nonStrikerAfterId:
      finalSurvivorEnd === "NON_STRIKER_END" ? survivorId : incomingBatterId,
    survivorEnd: finalSurvivorEnd,
    incomingEnd,
  };
}

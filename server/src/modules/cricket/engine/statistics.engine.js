import { DISMISSAL_TYPES, MATCH_RULES } from "../constants/rules.js";
import { getDismissalDetails } from "./dismissal.engine.js";
import { calculateDeliveryRuns, isLegalDelivery } from "./runs.engine.js";

export function calculateStrikeRate(runs, ballsFaced) {
  if (
    !Number.isSafeInteger(runs) ||
    runs < 0 ||
    !Number.isSafeInteger(ballsFaced) ||
    ballsFaced < 0
  ) {
    throw new RangeError("Runs and ballsFaced must be non-negative integers.");
  }

  if (ballsFaced === 0) return 0;
  return Number(((runs / ballsFaced) * 100).toFixed(2));
}

export function getBowlingOvers(legalBalls) {
  if (!Number.isSafeInteger(legalBalls) || legalBalls < 0) {
    throw new RangeError("legalBalls must be a non-negative integer.");
  }

  const overs = Math.floor(legalBalls / MATCH_RULES.BALLS_PER_OVER);
  const balls = legalBalls % MATCH_RULES.BALLS_PER_OVER;
  return `${overs}.${balls}`;
}

export function calculateEconomyRate(runsConceded, legalBalls) {
  if (
    !Number.isSafeInteger(runsConceded) ||
    runsConceded < 0 ||
    !Number.isSafeInteger(legalBalls) ||
    legalBalls < 0
  ) {
    throw new RangeError(
      "runsConceded and legalBalls must be non-negative integers.",
    );
  }

  if (legalBalls === 0) return 0;
  return Number(
    ((runsConceded * MATCH_RULES.BALLS_PER_OVER) / legalBalls).toFixed(2),
  );
}

export function createBatterStatistics() {
  return {
    runs: 0,
    ballsFaced: 0,
    legalBallsFaced: 0,
    fours: 0,
    sixes: 0,
    dismissed: false,
    dismissalStatus: "NOT_OUT",
    dismissalType: null,
    primaryFielderId: null,
    assistingFielderId: null,
    strikeRate: 0,
  };
}

export function createBowlingStatistics() {
  return {
    legalBalls: 0,
    overs: "0.0",
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    maidens: 0,
    economyRate: 0,
  };
}

export function createFieldingStatistics() {
  return { catches: 0, runOuts: 0, stumpings: 0 };
}

function getOrCreate(object, key, defaults) {
  if (!object[key]) {
    object[key] = { ...defaults };
  } else {
    object[key] = { ...defaults, ...object[key] };
  }

  return object[key];
}

export function recordFieldingDismissal(fieldingStats, dismissal) {
  if (!dismissal) return;

  const fielders =
    dismissal.type === DISMISSAL_TYPES.RUN_OUT
      ? [dismissal.primaryFielderId, dismissal.assistingFielderId]
      : [dismissal.primaryFielderId];

  for (const fielderId of new Set(fielders.filter(Boolean))) {
    const fielder = getOrCreate(
      fieldingStats,
      fielderId,
      createFieldingStatistics(),
    );

    if (dismissal.type === DISMISSAL_TYPES.CAUGHT) fielder.catches += 1;
    if (dismissal.type === DISMISSAL_TYPES.RUN_OUT) fielder.runOuts += 1;
    if (dismissal.type === DISMISSAL_TYPES.STUMPED) fielder.stumpings += 1;
  }
}

export function updateStatistics(innings, delivery) {
  const cloneStats = (stats) =>
    Object.fromEntries(
      Object.entries(stats ?? {}).map(([playerId, values]) => [
        playerId,
        { ...values },
      ]),
    );

  const battingStats = cloneStats(innings.battingStats);
  const bowlingStats = cloneStats(innings.bowlingStats);
  const fieldingStats = cloneStats(innings.fieldingStats);

  for (const batterId of [delivery.strikerId, delivery.nonStrikerId]) {
    getOrCreate(battingStats, batterId, createBatterStatistics());
  }
  const batter = getOrCreate(
    battingStats,
    delivery.strikerId,
    createBatterStatistics(),
  );

  const bowler = getOrCreate(
    bowlingStats,
    delivery.bowlerId,
    createBowlingStatistics(),
  );

  const scoring = delivery.scoring ?? calculateDeliveryRuns(delivery);
  const { wideRuns, noBallRuns, byeRuns, legByeRuns } = scoring;

  const isWide = wideRuns > 0;
  const isLegal = isLegalDelivery(delivery.extras);

  // A batter faces every delivery except a wide.
  if (!isWide) {
    batter.ballsFaced += 1;
  }
  if (isLegal) {
    batter.legalBallsFaced += 1;
  }

  batter.runs += delivery.batterRuns;

  if (delivery.batterRuns === 4) batter.fours += 1;
  if (delivery.batterRuns === 6) batter.sixes += 1;
  batter.strikeRate = calculateStrikeRate(batter.runs, batter.ballsFaced);

  if (isLegal) bowler.legalBalls += 1;

  // Byes, leg-byes and penalty runs are not charged to the bowler.
  bowler.runsConceded += delivery.batterRuns + wideRuns + noBallRuns;

  bowler.wides += wideRuns;
  bowler.noBalls += noBallRuns;
  bowler.overs = getBowlingOvers(bowler.legalBalls);
  bowler.economyRate = calculateEconomyRate(
    bowler.runsConceded,
    bowler.legalBalls,
  );

  const dismissal = getDismissalDetails(delivery.dismissal);

  if (dismissal) {
    const dismissedBatter = getOrCreate(
      battingStats,
      dismissal.dismissedPlayerId,
      createBatterStatistics(),
    );
    dismissedBatter.dismissed = true;
    dismissedBatter.dismissalStatus = "DISMISSED";
    dismissedBatter.dismissalType = dismissal.type;
    dismissedBatter.primaryFielderId = dismissal.primaryFielderId;
    dismissedBatter.assistingFielderId = dismissal.assistingFielderId;
    dismissedBatter.strikeRate = calculateStrikeRate(
      dismissedBatter.runs,
      dismissedBatter.ballsFaced,
    );

    if (dismissal.isBowlerCredited) {
      bowler.wickets += 1;
    }

    recordFieldingDismissal(fieldingStats, dismissal);
  }

  return {
    battingStats,
    bowlingStats,
    fieldingStats,
    extrasBreakdown: {
      byType: scoring.byType,
      totalExtraRuns: scoring.totalExtraRuns,
      noneRuns: scoring.noneRuns,
      penaltyRuns: scoring.penaltyRuns,
      wideRuns,
      noBallRuns,
      byeRuns,
      legByeRuns,
    },
    isLegal,
  };
}

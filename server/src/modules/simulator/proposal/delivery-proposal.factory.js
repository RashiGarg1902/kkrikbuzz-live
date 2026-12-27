import { MATCH_RULES, INNINGS_STATUS } from "../../cricket/index.js";
import { drawDeliveryOutcome } from "./outcome-distribution.js";

export class ProposalGenerationError extends Error {
  constructor(message, code = "PROPOSAL_GENERATION_ERROR", details = {}) {
    super(message);
    this.name = "ProposalGenerationError";
    this.code = code;
    this.details = details;
  }
}

function getPlayer(state, playerId) {
  return (state.participatingPlayers ?? []).find(
    (player) => (player.id ?? player.playerId) === playerId,
  );
}

function assertEligibleBatter(state, playerId, label) {
  const player = getPlayer(state, playerId);
  if (
    !player ||
    player.teamId !== state.battingTeamId ||
    player.isPlaying === false ||
    (state.dismissedPlayerIds ?? []).includes(playerId) ||
    (state.retiredPlayerIds ?? []).includes(playerId)
  ) {
    throw new ProposalGenerationError(
      `${label} is not eligible for the active innings.`,
      "INELIGIBLE_BATTER",
      { playerId },
    );
  }
}

function selectRandom(entries, rng) {
  if (entries.length === 0) return null;
  const random = rng();
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new ProposalGenerationError(
      "Random source must return a value in [0, 1).",
      "INVALID_RANDOM_SOURCE",
    );
  }
  return entries[Math.floor(random * entries.length)];
}

export function selectNextBowler(state, rng = Math.random) {
  const overIncomplete =
    state.legalBalls % MATCH_RULES.BALLS_PER_OVER !== 0;
  if (overIncomplete && state.currentBowlerId) {
    const current = getPlayer(state, state.currentBowlerId);
    if (
      current &&
      current.teamId === state.bowlingTeamId &&
      current.isPlaying !== false &&
      (state.bowlingStats?.[current.id ?? current.playerId]?.legalBalls ?? 0) <
        MATCH_RULES.MAX_BALLS_PER_BOWLER
    ) {
      return state.currentBowlerId;
    }
  }

  const eligible = (state.participatingPlayers ?? []).filter((player) => {
    const playerId = player.id ?? player.playerId;
    return (
      player.teamId === state.bowlingTeamId &&
      player.isPlaying !== false &&
      (state.bowlingStats?.[playerId]?.legalBalls ?? 0) <
        MATCH_RULES.MAX_BALLS_PER_BOWLER &&
      playerId !== state.lastCompletedOverBowlerId
    );
  });
  const selected = selectRandom(eligible, rng);
  if (!selected) {
    throw new ProposalGenerationError(
      "No eligible bowler is available.",
      "NO_ELIGIBLE_BOWLER",
    );
  }
  return selected.id ?? selected.playerId;
}

function selectFielder(state, rng, wicketKeeperOnly = false) {
  const eligible = (state.participatingPlayers ?? []).filter((player) => {
    const wicketKeeper =
      player.isWicketKeeper === true || player.role === "WICKET_KEEPER";
    return (
      player.teamId === state.bowlingTeamId &&
      player.isPlaying !== false &&
      (!wicketKeeperOnly || wicketKeeper)
    );
  });
  const selected = selectRandom(eligible, rng);
  if (!selected) {
    throw new ProposalGenerationError(
      "No eligible fielder is available.",
      "NO_ELIGIBLE_FIELDER",
    );
  }
  return selected.id ?? selected.playerId;
}

function buildDismissal(state, dismissal, rng) {
  if (!dismissal) return null;
  const type = dismissal.type;
  if (!type) {
    throw new ProposalGenerationError(
      "Dismissal type is required.",
      "INVALID_DISMISSAL",
    );
  }

  if (type === "RUN_OUT") {
    const dismissedPlayerId =
      dismissal.dismissedPlayerId ??
      selectRandom(
        [state.currentStrikerId, state.currentNonStrikerId],
        rng,
      );
    const wicketBrokenAt =
      dismissedPlayerId === state.currentStrikerId
        ? "STRIKER_END"
        : "NON_STRIKER_END";
    return {
      dismissal: {
        type,
        dismissedPlayerId,
        primaryFielderId:
          dismissal.primaryFielderId ?? selectFielder(state, rng),
      },
      incident: {
        incidentType: "DELIVERY",
        wicketBrokenAt,
        strikerEndBatterIdAtIncident: state.currentStrikerId,
        nonStrikerEndBatterIdAtIncident: state.currentNonStrikerId,
        batterOutOfGroundId: dismissedPlayerId,
        crossedAtIncident: false,
        runInProgress: false,
        completedRunsBeforeIncident: 0,
      },
    };
  }

  const dismissalData = {
    type,
    dismissedPlayerId: state.currentStrikerId,
  };
  if (["CAUGHT", "RUN_OUT", "STUMPED"].includes(type)) {
    dismissalData.primaryFielderId =
      dismissal.primaryFielderId ??
      selectFielder(state, rng, type === "STUMPED");
  }
  return { dismissal: dismissalData, incident: undefined };
}

export function createDeliveryProposal({
  state,
  probabilityProfile,
  rng = Math.random,
}) {
  if (
    !state ||
    [INNINGS_STATUS.COMPLETED, INNINGS_STATUS.ABANDONED].includes(state.status)
  ) {
    throw new ProposalGenerationError(
      "Cannot generate a proposal for a terminal innings.",
      "INNINGS_TERMINAL",
    );
  }
  if (!state.id || !state.cycleId || !state.matchId) {
    throw new ProposalGenerationError(
      "Proposal state requires match, cycle and innings identifiers.",
      "INVALID_STATE_REFERENCE",
    );
  }

  assertEligibleBatter(state, state.currentStrikerId, "Striker");
  assertEligibleBatter(state, state.currentNonStrikerId, "Non-striker");
  const bowlerId = selectNextBowler(state, rng);
  const outcome = drawDeliveryOutcome(probabilityProfile, rng);
  const builtDismissal = buildDismissal(state, outcome.dismissal, rng);

  const command = {
    strikerId: state.currentStrikerId,
    nonStrikerId: state.currentNonStrikerId,
    bowlerId,
    batterRuns: outcome.batterRuns,
    extras: outcome.extras,
    dismissal: builtDismissal?.dismissal ?? null,
  };
  if (builtDismissal?.incident) command.incident = builtDismissal.incident;

  return {
    matchId: state.matchId,
    cycleId: state.cycleId,
    targetInningsId: state.id,
    command,
  };
}

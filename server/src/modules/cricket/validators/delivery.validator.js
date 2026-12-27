import {
  EXTRA_TYPES,
  DISMISSAL_TYPES,
  MATCH_RULES,
  INNINGS_STATUS,
} from "../constants/rules.js";
import { deliveryCommandSchema } from "./delivery.schema.js";
import { normalizeExtras } from "../engine/extras.engine.js";

const validExtraTypes = new Set([
  EXTRA_TYPES.WIDE,
  EXTRA_TYPES.NO_BALL,
  EXTRA_TYPES.BYE,
  EXTRA_TYPES.LEG_BYE,
  EXTRA_TYPES.PENALTY,
  EXTRA_TYPES.NONE,
]);
const validDismissalTypes = new Set(Object.values(DISMISSAL_TYPES));
const fielderRequiredDismissals = new Set([
  DISMISSAL_TYPES.CAUGHT,
  DISMISSAL_TYPES.RUN_OUT,
  DISMISSAL_TYPES.STUMPED,
]);
const noBallDismissals = new Set([
  DISMISSAL_TYPES.RUN_OUT,
  DISMISSAL_TYPES.OBSTRUCTING_FIELD,
  DISMISSAL_TYPES.HIT_THE_BALL_TWICE,
]);
const wideDismissals = new Set([
  DISMISSAL_TYPES.RUN_OUT,
  DISMISSAL_TYPES.STUMPED,
  DISMISSAL_TYPES.HIT_WICKET,
  DISMISSAL_TYPES.OBSTRUCTING_FIELD,
]);

export class CricketDomainError extends Error {
  constructor(message, { code = "CRICKET_DOMAIN_ERROR", details = {} } = {}) {
    super(message);
    this.name = "CricketDomainError";
    this.code = code;
    this.details = details;
  }
}

export class CricketValidationError extends CricketDomainError {
  constructor(message, details = {}) {
    super(message, { code: "INVALID_DELIVERY", details });
    this.name = "CricketValidationError";
  }
}

function assert(condition, message, details = {}) {
  if (!condition) {
    throw new CricketValidationError(message, details);
  }
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function getParticipatingPlayers(innings) {
  return innings.participatingPlayers ?? innings.players ?? [];
}

function getPlayerRecord(innings, playerId) {
  return getParticipatingPlayers(innings).find(
    (player) => player && (player.id ?? player.playerId) === playerId,
  );
}

function validatePlayer(innings, playerId, teamId, label, options = {}) {
  const player = getPlayerRecord(innings, playerId);

  assert(player, `${label} must be a participating player.`, {
    field: `${label}Id`,
    playerId,
  });
  assert(
    player.teamId === teamId,
    `${label} must belong to the correct team.`,
    {
      field: `${label}Id`,
      playerId,
      expectedTeamId: teamId,
    },
  );
  assert(
    player.isPlaying !== false,
    `${label} is not eligible to participate.`,
    {
      field: `${label}Id`,
      playerId,
    },
  );
  if (options.requireWicketKeeper) {
    assert(
      player.isWicketKeeper === true || player.role === "WICKET_KEEPER",
      `${label} must be the participating wicketkeeper.`,
      { field: `${label}Id`, playerId },
    );
  }
}

export function validateDeliveryCommand(innings, command) {
  assert(
    innings && typeof innings === "object" && !Array.isArray(innings),
    "Invalid innings state.",
    {
      field: "innings",
    },
  );
  assert(
    innings.freeHitPending === undefined ||
      typeof innings.freeHitPending === "boolean",
    "Innings free-hit state must be a boolean.",
    { field: "freeHitPending" },
  );
  assert(
    command && typeof command === "object" && !Array.isArray(command),
    "Invalid delivery command.",
    {
      field: "command",
    },
  );

  const parsedCommand = deliveryCommandSchema.safeParse(command);
  assert(parsedCommand.success, "Invalid delivery command structure.", {
    field: "command",
    issues: parsedCommand.success
      ? []
      : parsedCommand.error.issues.map(({ path, message }) => ({
          path,
          message,
        })),
  });
  command = parsedCommand.data;
  command = { ...command, extras: normalizeExtras(command.extras) };

  assert(
    innings.status !== INNINGS_STATUS.COMPLETED &&
      innings.status !== INNINGS_STATUS.ABANDONED,
    "Cannot add a delivery to a completed or abandoned innings.",
    { field: "status", status: innings.status },
  );
  assert(
    innings.inningsNumber !== 2 ||
      (Number.isSafeInteger(innings.target) && innings.target >= 1),
    "A second innings requires a positive target.",
    { field: "target" },
  );
  assert(
    [INNINGS_STATUS.NOT_STARTED, INNINGS_STATUS.LIVE].includes(innings.status),
    "Invalid innings status.",
    { field: "status", status: innings.status },
  );
  assert(
    innings.battingTeamId &&
      innings.bowlingTeamId &&
      innings.battingTeamId !== innings.bowlingTeamId,
    "Innings must have distinct batting and bowling teams.",
    { field: "teams" },
  );
  assert(
    Array.isArray(getParticipatingPlayers(innings)),
    "Innings participating players must be an array.",
    { field: "participatingPlayers" },
  );
  assert(
    getParticipatingPlayers(innings).every(
      (player) =>
        player &&
        typeof player === "object" &&
        typeof (player.id ?? player.playerId) === "string" &&
        (player.id ?? player.playerId).length > 0 &&
        typeof player.teamId === "string" &&
        player.teamId.length > 0,
    ),
    "Innings contains an invalid participating player.",
    { field: "participatingPlayers" },
  );

  assert(
    Number.isInteger(innings.runs) && innings.runs >= 0,
    "Innings runs must be a non-negative integer.",
  );

  assert(
    Number.isInteger(innings.wickets) &&
      innings.wickets >= 0 &&
      innings.wickets <= MATCH_RULES.MAX_WICKETS,
    "Invalid innings wicket count.",
  );

  assert(
    Number.isInteger(innings.legalBalls) &&
      innings.legalBalls >= 0 &&
      innings.legalBalls <=
        MATCH_RULES.OVERS_PER_INNINGS * MATCH_RULES.BALLS_PER_OVER,
    "Invalid innings legal-ball count.",
  );
  assert(
    innings.wickets < MATCH_RULES.MAX_WICKETS,
    "Cannot add a delivery after all wickets have fallen.",
    { field: "wickets" },
  );
  assert(
    innings.inningsNumber !== 2 ||
      !Number.isInteger(innings.target) ||
      innings.runs < innings.target,
    "Cannot add a delivery after the target has been reached.",
    { field: "target" },
  );
  assert(
    innings.legalBalls <
      MATCH_RULES.OVERS_PER_INNINGS * MATCH_RULES.BALLS_PER_OVER,
    "Cannot add a delivery after the allotted overs are complete.",
    { field: "legalBalls" },
  );
  assert(
    Array.isArray(innings.dismissedPlayerIds ?? []) &&
      Array.isArray(innings.retiredPlayerIds ?? []),
    "Dismissed and retired player state must be arrays.",
    { field: "playerAvailability" },
  );

  const { strikerId, nonStrikerId, bowlerId } = command;

  assert(strikerId !== nonStrikerId, "Striker and non-striker must differ.");
  assert(
    ![strikerId, nonStrikerId].includes(bowlerId),
    "Bowler cannot be one of the batters.",
  );

  validatePlayer(innings, strikerId, innings.battingTeamId, "Striker");
  validatePlayer(innings, nonStrikerId, innings.battingTeamId, "Non-striker");
  validatePlayer(innings, bowlerId, innings.bowlingTeamId, "Bowler");

  assert(
    strikerId === innings.currentStrikerId &&
      nonStrikerId === innings.currentNonStrikerId,
    "Delivery batters must match the current innings batters.",
    {
      field: "batters",
      currentStrikerId: innings.currentStrikerId,
      currentNonStrikerId: innings.currentNonStrikerId,
    },
  );

  if (command.incident?.incidentType === "PRE_DELIVERY") {
    assert(
      false,
      "Pre-delivery run-outs must use the pre-delivery dismissal operation.",
      { field: "incident.incidentType" },
    );
  }

  const unavailablePlayerIds = new Set([
    ...(innings.dismissedPlayerIds ?? []),
    ...(innings.retiredPlayerIds ?? []),
  ]);
  assert(
    !unavailablePlayerIds.has(strikerId),
    "A dismissed or retired striker cannot participate in another delivery.",
    { field: "strikerId", playerId: strikerId },
  );
  assert(
    !unavailablePlayerIds.has(nonStrikerId),
    "A dismissed or retired non-striker cannot participate in another delivery.",
    { field: "nonStrikerId", playerId: nonStrikerId },
  );

  const bowlerBalls = innings.bowlingStats?.[bowlerId]?.legalBalls ?? 0;
  assert(
    Number.isInteger(bowlerBalls) &&
      bowlerBalls < MATCH_RULES.MAX_BALLS_PER_BOWLER,
    "Bowler has already completed the maximum four overs.",
    { field: "bowlerId", playerId: bowlerId },
  );
  assert(
    !(
      innings.legalBalls % MATCH_RULES.BALLS_PER_OVER === 0 &&
      innings.legalBalls > 0 &&
      innings.lastCompletedOverBowlerId === bowlerId
    ),
    "A bowler cannot bowl consecutive overs.",
    { field: "bowlerId", playerId: bowlerId },
  );
  const currentOverNumber =
    Math.floor(innings.legalBalls / MATCH_RULES.BALLS_PER_OVER) + 1;
  const currentOver = innings.overRecords?.[currentOverNumber];
  assert(
    !currentOver || currentOver.bowlerId === bowlerId,
    "The same bowler must complete the current over.",
    { field: "bowlerId", playerId: bowlerId },
  );

  assert(
    Number.isInteger(command.batterRuns) &&
      command.batterRuns >= 0 &&
      command.batterRuns <= 6,
    "batterRuns must be an integer from 0 through 6.",
    { field: "batterRuns", value: command.batterRuns },
  );

  assert(Array.isArray(command.extras ?? []), "extras must be an array.");

  const extras = command.extras ?? [];
  const seenTypes = new Set();

  const noneExtra = extras.find((extra) => extra.type === EXTRA_TYPES.NONE);
  assert(
    !noneExtra || (extras.length === 1 && noneExtra.runs === 0),
    "NONE must be the only extra and must award zero runs.",
  );

  for (const extra of extras) {
    assert(extra && typeof extra === "object", "Invalid extra.");
    assert(
      validExtraTypes.has(extra.type),
      `Unknown extra type: ${extra.type}`,
    );
    assert(
      isNonNegativeInteger(extra.runs),
      "Extra runs must be non-negative.",
    );
    assert(!seenTypes.has(extra.type), `Duplicate extra type: ${extra.type}`);

    seenTypes.add(extra.type);
  }

  const hasWide = seenTypes.has(EXTRA_TYPES.WIDE);
  const hasNoBall = seenTypes.has(EXTRA_TYPES.NO_BALL);
  const hasBye = seenTypes.has(EXTRA_TYPES.BYE);
  const hasLegBye = seenTypes.has(EXTRA_TYPES.LEG_BYE);
  const hasPenalty = seenTypes.has(EXTRA_TYPES.PENALTY);

  assert(
    !(hasWide && (hasBye || hasLegBye)),
    "A wide cannot also be recorded as byes or leg-byes.",
  );
  assert(
    !(hasBye && hasLegBye),
    "A delivery cannot be both byes and leg-byes.",
  );

  if (hasWide) {
    const wide = extras.find((extra) => extra.type === EXTRA_TYPES.WIDE);
    assert(wide.runs >= 1, "A wide must award at least one run.");
    assert(
      command.batterRuns === 0,
      "Batter runs cannot be scored from a wide.",
    );
  }

  if (hasNoBall) {
    const noBall = extras.find((extra) => extra.type === EXTRA_TYPES.NO_BALL);
    assert(noBall.runs >= 1, "A no-ball must award at least one run.");
  }

  if (hasPenalty) {
    const penalty = extras.find((extra) => extra.type === EXTRA_TYPES.PENALTY);
    assert(penalty.runs >= 1, "A penalty must award at least one run.");
  }

  if (command.dismissal) {
    let dismissal = command.dismissal;

    assert(
      validDismissalTypes.has(dismissal.type),
      `Unknown dismissal type: ${dismissal.type}`,
    );

    if (dismissal.type === DISMISSAL_TYPES.CAUGHT) {
      assert(
        command.batterRuns === 0 &&
          extras.every(
            (extra) =>
              extra.type === EXTRA_TYPES.PENALTY ||
              extra.type === EXTRA_TYPES.NONE,
          ),
        "Runs completed before a catch cannot be scored.",
        { field: "dismissal.type" },
      );
    }

    if (dismissal.type === DISMISSAL_TYPES.RUN_OUT) {
      const incident = command.incident;
      assert(
        incident && incident.incidentType === "DELIVERY",
        "A delivery run-out requires DELIVERY incident context.",
        { field: "incident" },
      );
      assert(
        incident.wicketBrokenAt &&
          incident.strikerEndBatterIdAtIncident &&
          incident.nonStrikerEndBatterIdAtIncident &&
          incident.batterOutOfGroundId &&
          typeof incident.crossedAtIncident === "boolean" &&
          typeof incident.runInProgress === "boolean" &&
          Number.isSafeInteger(incident.completedRunsBeforeIncident) &&
          incident.completedRunsBeforeIncident >= 0,
        "Run-out incident context is incomplete.",
        { field: "incident" },
      );
      const incidentBatters = [
        incident.strikerEndBatterIdAtIncident,
        incident.nonStrikerEndBatterIdAtIncident,
      ];
      assert(
        incidentBatters[0] !== incidentBatters[1] &&
          incidentBatters.includes(strikerId) &&
          incidentBatters.includes(nonStrikerId),
        "Run-out end occupancy must identify the two active batters exactly once.",
        { field: "incident.endOccupancy" },
      );
      const expectedStrikerEndAfterCompletedRuns =
        incident.completedRunsBeforeIncident % 2 === 0
          ? strikerId
          : nonStrikerId;
      const expectedStrikerEndAtIncident =
        incident.runInProgress && incident.crossedAtIncident
          ? expectedStrikerEndAfterCompletedRuns === strikerId
            ? nonStrikerId
            : strikerId
          : expectedStrikerEndAfterCompletedRuns;
      assert(
        incident.strikerEndBatterIdAtIncident === expectedStrikerEndAtIncident &&
          incident.nonStrikerEndBatterIdAtIncident !==
            expectedStrikerEndAtIncident,
        "Run-out end occupancy must agree with completed runs and crossing at the incident.",
        { field: "incident.endOccupancy" },
      );
      const batterAtBrokenEnd =
        incident.wicketBrokenAt === "STRIKER_END"
          ? incident.strikerEndBatterIdAtIncident
          : incident.nonStrikerEndBatterIdAtIncident;
      assert(
        incident.batterOutOfGroundId === batterAtBrokenEnd,
        "The batter out of ground must occupy the end where the wicket was broken.",
        {
          field: "incident.batterOutOfGroundId",
          wicketBrokenAt: incident.wicketBrokenAt,
          batterAtBrokenEnd,
        },
      );
      assert(
        !dismissal.dismissedPlayerId ||
          dismissal.dismissedPlayerId === incident.batterOutOfGroundId,
        "dismissedPlayerId assertion does not match the run-out incident.",
        { field: "dismissal.dismissedPlayerId" },
      );
      dismissal = {
        ...dismissal,
        dismissedPlayerId: incident.batterOutOfGroundId,
      };
      command = { ...command, dismissal };
    } else {
      assert(
        [strikerId, nonStrikerId].includes(dismissal.dismissedPlayerId),
        "The dismissed player must be one of the two batters.",
        {
          field: "dismissal.dismissedPlayerId",
          playerId: dismissal.dismissedPlayerId,
        },
      );
      if (
        [
          DISMISSAL_TYPES.BOWLED,
          DISMISSAL_TYPES.CAUGHT,
          DISMISSAL_TYPES.LBW,
          DISMISSAL_TYPES.STUMPED,
          DISMISSAL_TYPES.HIT_WICKET,
        ].includes(dismissal.type)
      ) {
        assert(
          dismissal.dismissedPlayerId === strikerId,
          `${dismissal.type} must dismiss the striker.`,
          { field: "dismissal.dismissedPlayerId", type: dismissal.type },
        );
      }
    }

    if (fielderRequiredDismissals.has(dismissal.type)) {
      assert(
        dismissal.primaryFielderId,
        `${dismissal.type} dismissal requires primaryFielderId (fielderId).`,
        { field: "dismissal.primaryFielderId", type: dismissal.type },
      );
    }

    if (dismissal.primaryFielderId) {
      validatePlayer(
        innings,
        dismissal.primaryFielderId,
        innings.bowlingTeamId,
        "Fielder",
        { requireWicketKeeper: dismissal.type === DISMISSAL_TYPES.STUMPED },
      );
    }

    if (dismissal.assistingFielderId) {
      validatePlayer(
        innings,
        dismissal.assistingFielderId,
        innings.bowlingTeamId,
        "Assisting fielder",
      );
    }

    if (hasNoBall || innings.freeHitPending === true) {
      assert(
        noBallDismissals.has(dismissal.type),
        `${dismissal.type} is not valid on a no-ball or free-hit delivery.`,
      );
    } else if (hasWide) {
      assert(
        wideDismissals.has(dismissal.type),
        `${dismissal.type} is not valid on a wide.`,
      );
    }
  }

  const totalExtraRuns = extras.reduce((sum, extra) => sum + extra.runs, 0);

  return {
    strikerId,
    nonStrikerId,
    bowlerId,
    batterRuns: command.batterRuns,
    extras,
    dismissal: command.dismissal ?? null,
    incident: command.incident ?? null,
    totalExtraRuns,
  };
}

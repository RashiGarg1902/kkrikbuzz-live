import { DISMISSAL_TYPES } from "../constants/rules.js";

const BOWLER_CREDITED_DISMISSALS = new Set([
  DISMISSAL_TYPES.BOWLED,
  DISMISSAL_TYPES.CAUGHT,
  DISMISSAL_TYPES.LBW,
  DISMISSAL_TYPES.STUMPED,
  DISMISSAL_TYPES.HIT_WICKET,
]);

export function getDismissalDetails(dismissal) {
  if (!dismissal) return null;
  const dismissedPlayerId = dismissal.dismissedPlayerId ?? dismissal.playerId;
  const primaryFielderId =
    dismissal.primaryFielderId ?? dismissal.fielderId ?? null;

  if (
    !dismissedPlayerId ||
    !Object.values(DISMISSAL_TYPES).includes(dismissal.type)
  ) {
    throw new TypeError(
      "Dismissal must have a supported type and dismissed player.",
    );
  }

  const isBowlerCredited = BOWLER_CREDITED_DISMISSALS.has(dismissal.type);

  return {
    dismissedPlayerId,
    type: dismissal.type,
    primaryFielderId,
    assistingFielderId: dismissal.assistingFielderId ?? null,
    isBowlerCredited,
  };
}

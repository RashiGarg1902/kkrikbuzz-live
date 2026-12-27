import prisma from "../../../lib/prisma.js";
import { completeMatchCycle } from "./cycle.service.js";
import { initializeInnings } from "./innings.service.js";
import {
  getCycleInnings,
  getInningsById,
} from "../repositories/innings.repository.js";

export class InningsTransitionError extends Error {
  constructor(message, code = "INNINGS_TRANSITION_ERROR", details = {}) {
    super(message);
    this.name = "InningsTransitionError";
    this.code = code;
    this.details = details;
  }
}

function validateTransition(input) {
  if (
    !input?.cycleId ||
    !input?.inningsId ||
    !Number.isInteger(input?.inningsNumber) ||
    input.inningsNumber < 1 ||
    input.inningsNumber > 2
  ) {
    throw new InningsTransitionError(
      "Cycle, innings and innings number are required.",
      "INVALID_TRANSITION_REFERENCE",
    );
  }
  if (!input.inningsTransition?.completed) {
    throw new InningsTransitionError(
      "Only completed innings transitions can be orchestrated.",
      "TRANSITION_NOT_COMPLETED",
    );
  }
}

export async function orchestrateInningsTransition({
  cycleId,
  inningsId,
  inningsNumber,
  inningsTransition,
  db = prisma,
  getInnings = getInningsById,
  getSecondInnings = getCycleInnings,
  initializeSecondInnings = initializeInnings,
  completeCycle = completeMatchCycle,
}) {
  validateTransition({
    cycleId,
    inningsId,
    inningsNumber,
    inningsTransition,
  });

  if (inningsNumber === 1) {
    const existing = await getSecondInnings(cycleId, 2, db);
    if (existing) {
      return {
        type: "SECOND_INNINGS_STARTED",
        innings: existing,
        alreadyInitialized: true,
      };
    }

    const firstInnings = await getInnings(inningsId, db);
    if (
      !firstInnings ||
      firstInnings.status !== "COMPLETED" ||
      firstInnings.inningsNumber !== 1 ||
      firstInnings.cycleId !== cycleId
    ) {
      throw new InningsTransitionError(
        "The persisted first innings is not durably completed.",
        "FIRST_INNINGS_NOT_COMPLETED",
      );
    }

    try {
      const secondInnings = await initializeSecondInnings(
        {
          cycleId,
          inningsNumber: 2,
          battingTeamId: firstInnings.bowlingTeamId,
          bowlingTeamId: firstInnings.battingTeamId,
        },
        db,
      );
      return {
        type: "SECOND_INNINGS_STARTED",
        innings: secondInnings,
        alreadyInitialized: false,
      };
    } catch (error) {
      if (
        error?.code !== "INNINGS_ALREADY_INITIALIZED" &&
        error?.code !== "P2002"
      ) {
        throw error;
      }
      const secondInnings = await getSecondInnings(cycleId, 2, db);
      if (!secondInnings) throw error;
      return {
        type: "SECOND_INNINGS_STARTED",
        innings: secondInnings,
        alreadyInitialized: true,
      };
    }
  }

  const cycle = await completeCycle(cycleId, null, db);
  return {
    type: "CYCLE_COMPLETED",
    cycle,
  };
}

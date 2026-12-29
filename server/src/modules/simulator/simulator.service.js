import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { INNINGS_STATUS } from "../cricket/index.js";
import { persistAcceptedDelivery } from "../match/index.js";
import { orchestrateInningsTransition } from "../match/index.js";
import { loadSimulatorConfig } from "./config/simulator.config.js";
import { createDeliveryProposal } from "./proposal/delivery-proposal.factory.js";
import { loadSimulatorState } from "./state/simulator-state.repository.js";
import { recordSimulatorLeaseMetric } from "./metrics.js";
import {
  acquireSimulatorLease,
  hasValidSimulatorLease,
  renewSimulatorLease,
  releaseSimulatorLease,
} from "./lease/simulator-lease.repository.js";
import { runDeliveryLoop } from "./scheduler/delivery-loop.js";
import { createNextCycleOrchestrator } from "./next-cycle.service.js";

export class SimulatorLeaseLostError extends Error {
  constructor(message = "Simulator lease ownership was lost.") {
    super(message);
    this.name = "SimulatorLeaseLostError";
    this.code = "LEASE_LOST";
  }
}

export class SimulatorProposalError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "SimulatorProposalError";
    this.code = "PROPOSAL_RECOVERY_EXHAUSTED";
    this.cause = cause;
  }
}

function isInvalidProposal(error) {
  return [
    "INVALID_DELIVERY",
    "DELIVERY_REJECTED",
    "CONCURRENT_INNINGS_UPDATE",
  ].includes(error?.code);
}

function correlation(state) {
  return {
    matchId: state?.matchId,
    cycleId: state?.cycleId,
    inningsId: state?.id,
  };
}

function consumeCommittedTransitions(state, result) {
  const batterChanges = result.batterChanges ?? result.engineResult?.batterChanges;
  const bowlerChanges =
    result.bowlerChanges ?? result.engineResult?.bowlerChanges;

  if (batterChanges) {
    if (
      batterChanges.strikerAfterId &&
      batterChanges.nonStrikerAfterId
    ) {
      state = {
        ...state,
        currentStrikerId: batterChanges.strikerAfterId,
        currentNonStrikerId: batterChanges.nonStrikerAfterId,
      };
    }
    if (batterChanges.incomingBatterId) {
      state = {
        ...state,
        battedPlayerIds: [
          ...new Set([
            ...(state.battedPlayerIds ?? []),
            batterChanges.incomingBatterId,
          ]),
        ],
      };
    }
  }

  if (bowlerChanges?.currentBowlerId) {
    state = {
      ...state,
      currentBowlerId: bowlerChanges.currentBowlerId,
    };
  }
  return state;
}

export function createSimulatorService({
  config,
  db,
  stateLoader = loadSimulatorState,
  applyDelivery = persistAcceptedDelivery,
  leaseGuard = hasValidSimulatorLease,
  leaseAcquire = acquireSimulatorLease,
  leaseRenew = renewSimulatorLease,
  leaseRelease = releaseSimulatorLease,
  transitionOrchestrator = orchestrateInningsTransition,
  nextCycleOrchestrator = null,
  logger = console,
  rng = Math.random,
  ownerId = config.ownerId || randomUUID(),
  maxProposalAttempts = 3,
}) {
  const cycleHandoff =
    nextCycleOrchestrator ??
    createNextCycleOrchestrator({
      db,
      config,
      logger,
      resumeSimulator: () => startSimulator({ db, config, logger }),
    });
  let state = null;
  let running = false;
  let controller = null;
  let loopPromise = null;
  let heartbeatTimer = null;
  let leaseMatchId = null;
  let leaseOwned = true;

  const log = (level, message, details = {}) => {
    logger?.[level]?.(message, details);
  };

  async function releaseOwnedLease() {
    if (!leaseMatchId || !leaseOwned) return;
    try {
      const released = await leaseRelease({
        matchId: leaseMatchId,
        ownerId,
        db,
      });
      if (released) {
        recordSimulatorLeaseMetric("released");
        log("info", "Simulator lease released.", {
          ownerId,
          matchId: leaseMatchId,
        });
      } else {
        recordSimulatorLeaseMetric("releaseFailed");
        log("warn", "Simulator lease release found no owned lease.", {
          ownerId,
          matchId: leaseMatchId,
        });
      }
      leaseOwned = false;
    } catch (error) {
      recordSimulatorLeaseMetric("releaseFailed");
      log("error", "Simulator lease release failed.", {
        ownerId,
        matchId: leaseMatchId,
        errorCode: error?.code,
        errorMessage: error?.message,
      });
      throw error;
    }
  }

  async function reloadState() {
    state = await stateLoader(config.publicMatchId, db);
    return state;
  }

  async function runOnce() {
    if (!state) await reloadState();
    if (
      [INNINGS_STATUS.COMPLETED, INNINGS_STATUS.ABANDONED].includes(
        state.status,
      )
    ) {
      if (state.status === INNINGS_STATUS.COMPLETED) {
        leaseMatchId ??= state.matchId;
        const transition = await transitionOrchestrator({
          cycleId: state.cycleId,
          inningsId: state.id,
          inningsNumber: state.inningsNumber,
          inningsTransition: { completed: true },
          db,
        });
        log("info", "Innings transition orchestrated.", {
          ...correlation(state),
          transitionType: transition.type,
          inningsNumber: state.inningsNumber,
        });
        if (transition.type === "SECOND_INNINGS_STARTED") {
          state = await reloadState();
          return { terminal: false, state };
        }
        if (transition.type === "CYCLE_COMPLETED") {
          await releaseOwnedLease();
          await cycleHandoff.orchestrate();
          return { terminal: true, state };
        }
      }
      return { terminal: true, state };
    }

    let lastError;
    for (let attempt = 1; attempt <= maxProposalAttempts; attempt += 1) {
      try {
        if (!leaseOwned) throw new SimulatorLeaseLostError();
        leaseMatchId ??= state.matchId;
        const ownsLease = await leaseGuard({
          matchId: state.matchId,
          ownerId,
          db,
        });
        if (!ownsLease) {
          leaseOwned = false;
          recordSimulatorLeaseMetric("ownershipLost");
          log("error", "Simulator lease ownership was lost.", {
            ownerId,
            matchId: state.matchId,
          });
          throw new SimulatorLeaseLostError();
        }

        const proposal = createDeliveryProposal({
          state,
          probabilityProfile: config.probabilityProfile,
          rng,
        });
        log("info", "Generated simulator delivery proposal.", {
          ...correlation(state),
          attempt,
          targetInningsId: proposal.targetInningsId,
          command: proposal.command,
        });
        if (!leaseOwned) throw new SimulatorLeaseLostError();

        const result = await applyDelivery(
          {
            matchId: proposal.matchId,
            cycleId: proposal.cycleId,
            inningsId: proposal.targetInningsId,
            inningsState: state,
            command: proposal.command,
          },
          db,
        );
        const committedInnings =
          result.committedInnings ??
          result.engineResult?.innings ??
          result.innings;
        if (!committedInnings) {
          throw new SimulatorProposalError(
            "ApplyDelivery did not return committed innings state.",
          );
        }
        state = consumeCommittedTransitions(
          committedInnings,
          result,
        );
        const inningsTransition =
          result.inningsTransition ??
          result.engineResult?.inningsTransition;
        if (inningsTransition?.completed) {
          const transition = await transitionOrchestrator({
            cycleId: state.cycleId,
            inningsId: state.id,
            inningsNumber: state.inningsNumber,
            inningsTransition,
            db,
          });
          log("info", "Innings transition orchestrated.", {
            ...correlation(state),
            transitionType: transition.type,
            inningsNumber: state.inningsNumber,
          });
          if (transition.type === "SECOND_INNINGS_STARTED") {
            state = await reloadState();
          }
          if (transition.type === "CYCLE_COMPLETED") {
            await releaseOwnedLease();
            await cycleHandoff.orchestrate();
          }
        }
        log("info", "Committed simulator delivery.", {
          ...correlation(state),
          seq: result.seq,
          version: state.version,
        });
        return {
          terminal: [
            INNINGS_STATUS.COMPLETED,
            INNINGS_STATUS.ABANDONED,
          ].includes(state.status),
          state,
          delayMs: result.engineResult?.overTransition?.completed &&
            !inningsTransition?.completed
            ? (config.overIntervalMs ?? 15000)
            : config.cadenceMs,
        };
      } catch (error) {
        lastError = error;
        if (!isInvalidProposal(error)) throw error;
        log("warn", "Rejected simulator delivery proposal.", {
          ...correlation(state),
          attempt,
          errorCode: error?.code,
          errorMessage: error?.message,
        });
        state = null;
        await reloadState();
      }
    }
    throw new SimulatorProposalError(
      `Proposal recovery exhausted after ${maxProposalAttempts} attempts.`,
      lastError,
    );
  }

  async function start() {
    if (running) return service;
    await reloadState();
    leaseMatchId = state.matchId;
    leaseOwned = false;
    const acquired = await leaseAcquire({
      matchId: leaseMatchId,
      ownerId,
      leaseDurationMs: config.leaseDurationMs ?? 30000,
      db,
    });
    if (!acquired) {
      recordSimulatorLeaseMetric("acquisitionFailed");
      log("warn", "Simulator lease acquisition failed.", {
        ownerId,
        matchId: leaseMatchId,
      });
      throw new SimulatorLeaseLostError(
        "Simulator lease could not be acquired.",
      );
    }
    leaseOwned = true;
    const leaseAction = acquired.created === false ? "takenOver" : "acquired";
    recordSimulatorLeaseMetric(leaseAction);
    log("info", leaseAction === "takenOver"
      ? "Simulator lease taken over."
      : "Simulator lease acquired.", {
      ownerId,
      matchId: leaseMatchId,
      expiresAt: acquired.expiresAt,
    });
    running = true;
    controller = new AbortController();
    heartbeatTimer = setInterval(async () => {
      if (!running || !leaseOwned) return;
      try {
        const renewed = await leaseRenew({
          matchId: leaseMatchId,
          ownerId,
          leaseDurationMs: config.leaseDurationMs ?? 30000,
          db,
        });
        if (!renewed) {
          leaseOwned = false;
          running = false;
          controller.abort();
          recordSimulatorLeaseMetric("renewalFailed");
          recordSimulatorLeaseMetric("ownershipLost");
          log("error", "Simulator lease renewal failed.", {
            ownerId,
            matchId: leaseMatchId,
          });
        } else {
          recordSimulatorLeaseMetric("renewed");
          log("info", "Simulator lease renewed.", {
            ownerId,
            matchId: leaseMatchId,
            expiresAt: renewed.expiresAt,
          });
        }
      } catch (error) {
        leaseOwned = false;
        running = false;
        controller.abort();
        recordSimulatorLeaseMetric("renewalFailed");
        log("error", "Simulator lease heartbeat error.", {
          ownerId,
          matchId: leaseMatchId,
          errorCode: error?.code,
          errorMessage: error?.message,
        });
      }
    }, config.leaseRenewIntervalMs ?? 10000);

    loopPromise = runDeliveryLoop({
      runOnce,
      cadenceMs: config.cadenceMs,
      shouldContinue: () => running,
      signal: controller.signal,
      onError: (error) => {
        log("error", "Simulator delivery loop error.", {
          ownerId,
          errorCode: error?.code,
          errorMessage: error?.message,
        });
      },
    }).finally(() => {
      running = false;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    });
    return service;
  }

  async function stop() {
    running = false;
    controller?.abort();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    await loopPromise;
    await releaseOwnedLease();
  }

  const service = {
    start,
    stop,
    runOnce,
    getState: () => state,
    getOwnerId: () => ownerId,
    acquireLease: async () => {
      const current = await reloadState();
      return leaseAcquire({
        matchId: current.matchId,
        ownerId,
        leaseDurationMs: config.leaseDurationMs ?? 30000,
        db,
      });
    },
  };
  return service;
}

// During a rolling deploy the previous instance still holds the lease.
export async function startSimulatorWithRetry({
  signal,
  retryDelayMs = 10000,
  start = startSimulator,
  ...options
} = {}) {
  while (!signal?.aborted) {
    try {
      return await start(options);
    } catch (error) {
      if (error?.code !== "LEASE_LOST") throw error;
      options.logger?.info?.("Simulator lease is busy; retrying.", {
        retryDelayMs,
      });
      // Rejects only when aborted, which ends the loop.
      await delay(retryDelayMs, undefined, { signal }).catch(() => {});
    }
  }
  return null;
}

export async function startSimulator(options = {}) {
  if (!options.db) {
    const error = new Error(
      "startSimulator requires a Prisma client. Pass { db: prisma } from server bootstrap.",
    );
    error.code = "SIMULATOR_DATABASE_DEPENDENCY_MISSING";
    throw error;
  }

  const config = options.config ?? loadSimulatorConfig();
  if (!config.enabled) return null;
  const service = createSimulatorService({ ...options, config });
  try {
    await service.start();
    return service;
  } catch (error) {
    if (error?.code !== "ACTIVE_STATE_NOT_FOUND") throw error;
    const handoff = createNextCycleOrchestrator({
      db: options.db,
      config,
      logger: options.logger,
      resumeSimulator: () => startSimulator({ ...options, config }),
    });
    const result = await handoff.orchestrate();
    return result.simulator;
  }
}

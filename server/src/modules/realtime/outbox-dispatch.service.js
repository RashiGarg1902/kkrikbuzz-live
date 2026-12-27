import prisma from "../../lib/prisma.js";
import { getMatchByPublicIdOrThrow } from "../match/services/match.service.js";
import { createOutboxPublisher } from "../outbox/outbox-publisher.js";

const LIFECYCLE_EVENT_TYPES = new Set(["InningsCompleted", "CycleCompleted"]);

export async function startOutboxDispatchLoop({
  gateway,
  publicMatchId = "demo",
  db = prisma,
  matchLookup = getMatchByPublicIdOrThrow,
  publisherFactory = createOutboxPublisher,
  intervalMs = 250,
  logger = console,
}) {
  if (!gateway || typeof gateway.dispatch !== "function") {
    throw new TypeError("A realtime gateway with dispatch is required.");
  }

  const publisher = publisherFactory({
    db,
    publish: async (event) => {
      if (LIFECYCLE_EVENT_TYPES.has(event?.eventType)) {
        logger?.info?.("Lifecycle outbox event acknowledged.", {
          eventId: event.id,
          matchId: event.matchId,
          eventType: event.eventType,
        });
        return;
      }
      return gateway.dispatch(event);
    },
    logger,
  });
  let stopped = false;
  let inFlight = null;
  let timer = null;

  const poll = async () => {
    if (stopped || inFlight) return;
    inFlight = (async () => {
      let matches;
      if (typeof db?.match?.findMany === "function") {
        try {
          matches = await db.match.findMany({
            select: { id: true },
          });
        } catch (error) {
          logger?.error?.("Outbox match discovery failed.", {
            code: error?.code,
            errorMessage: error?.message,
          });
        }
      }
      if (!matches) {
        try {
          const match = await matchLookup(publicMatchId, db);
          matches = match ? [match] : [];
        } catch (error) {
          logger?.error?.("Outbox match discovery failed.", {
            code: error?.code,
            errorMessage: error?.message,
          });
          return;
        }
      }

      for (const match of matches) {
        await publisher.publishOnce(match.id).catch((error) => {
          logger?.error?.("Outbox dispatch loop failed.", {
            code: error?.code,
            errorMessage: error?.message,
          });
        });
      }
    })();
    await inFlight;
    inFlight = null;
  };

  timer = setInterval(poll, intervalMs);
  timer.unref?.();
  await poll();

  return {
    stop: async () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (inFlight) await inFlight;
    },
  };
}

import prisma from "../../../lib/prisma.js";

export class SimulatorLeaseError extends Error {
  constructor(message, code = "SIMULATOR_LEASE_ERROR", details = {}) {
    super(message);
    this.name = "SimulatorLeaseError";
    this.code = code;
    this.details = details;
  }
}

function validateLeaseReference(matchId, ownerId) {
    if (!matchId || !ownerId) {
      throw new SimulatorLeaseError(
        "Match and owner identifiers are required.",
        "INVALID_LEASE_REFERENCE",
      );
    }
}

function validateDuration(leaseDurationMs) {
    if (
      !Number.isSafeInteger(leaseDurationMs) ||
      leaseDurationMs <= 0
    ) {
      throw new SimulatorLeaseError(
        "Lease duration must be a positive integer.",
        "INVALID_LEASE_DURATION",
      );
    }
}

export async function acquireSimulatorLease({
    matchId,
    ownerId,
    leaseDurationMs,
    db = prisma,
  }) {
    validateLeaseReference(matchId, ownerId);
    validateDuration(leaseDurationMs);

    const rows = await db.$queryRaw`
      INSERT INTO "SimulatorLease"
        ("id", "matchId", "ownerId", "expiresAt", "heartbeatAt", "createdAt", "updatedAt")
      VALUES
        (
          md5(random()::text || clock_timestamp()::text),
          ${matchId},
          ${ownerId},
          NOW() + (${leaseDurationMs} * interval '1 millisecond'),
          NOW(),
          NOW(),
          NOW()
        )
      ON CONFLICT ("matchId") DO UPDATE
      SET
        "ownerId" = EXCLUDED."ownerId",
        "expiresAt" = EXCLUDED."expiresAt",
        "heartbeatAt" = EXCLUDED."heartbeatAt",
        "updatedAt" = NOW()
      WHERE "SimulatorLease"."expiresAt" <= NOW()
      RETURNING "matchId", "ownerId", "expiresAt", "heartbeatAt",
                ("createdAt" = "updatedAt") AS "created"
    `;
    return rows?.[0] ?? null;
}

export async function renewSimulatorLease({
    matchId,
    ownerId,
    leaseDurationMs,
    db = prisma,
  }) {
    validateLeaseReference(matchId, ownerId);
    validateDuration(leaseDurationMs);

    const rows = await db.$queryRaw`
      UPDATE "SimulatorLease"
      SET
        "expiresAt" = NOW() + (${leaseDurationMs} * interval '1 millisecond'),
        "heartbeatAt" = NOW(),
        "updatedAt" = NOW()
      WHERE
        "matchId" = ${matchId}
        AND "ownerId" = ${ownerId}
        AND "expiresAt" > NOW()
      RETURNING "matchId", "ownerId", "expiresAt", "heartbeatAt"
    `;
    return rows?.[0] ?? null;
}

export async function releaseSimulatorLease({
    matchId,
    ownerId,
    db = prisma,
  }) {
    validateLeaseReference(matchId, ownerId);

    const rows = await db.$queryRaw`
      DELETE FROM "SimulatorLease"
      WHERE "matchId" = ${matchId} AND "ownerId" = ${ownerId}
      RETURNING "matchId", "ownerId"
    `;
    return rows?.[0] ?? null;
}

export async function hasValidSimulatorLease(
  { matchId, ownerId, db = prisma },
) {
  validateLeaseReference(matchId, ownerId);

  const rows = await db.$queryRaw`
    SELECT EXISTS (
      SELECT 1
      FROM "SimulatorLease"
      WHERE
        "matchId" = ${matchId}
        AND "ownerId" = ${ownerId}
        AND "expiresAt" > NOW()
    ) AS valid
  `;
  return rows?.[0]?.valid === true;
}

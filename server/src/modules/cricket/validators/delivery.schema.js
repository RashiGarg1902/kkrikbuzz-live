import { z } from "zod";

export const SUPPORTED_EXTRA_TYPES = Object.freeze([
  "WIDE",
  "NO_BALL",
  "BYE",
  "LEG_BYE",
  "PENALTY",
  "NONE",
]);

export const MAX_BATTER_RUNS_PER_DELIVERY = 6;

const deliveryExtraSchema = z
  .object({
    type: z.enum(SUPPORTED_EXTRA_TYPES),
    runs: z.number().int().nonnegative().safe(),
  })
  .strict();

const endOccupancySchema = z
  .object({
    strikerEndBatterId: z.string().min(1),
    nonStrikerEndBatterId: z.string().min(1),
  })
  .strict();

export const dismissalIncidentSchema = z
  .object({
    incidentType: z.enum(["DELIVERY", "PRE_DELIVERY"]).optional(),
    wicketBrokenAt: z.enum(["STRIKER_END", "NON_STRIKER_END"]).optional(),
    strikerEndBatterIdAtIncident: z.string().min(1).optional(),
    nonStrikerEndBatterIdAtIncident: z.string().min(1).optional(),
    endOccupancy: endOccupancySchema.optional(),
    batterOutOfGroundId: z.string().min(1).optional(),
    crossedAtIncident: z.boolean().optional(),
    runInProgress: z.boolean().optional(),
    completedRunsBeforeIncident: z
      .number()
      .int()
      .nonnegative()
      .safe()
      .optional(),
  })
  .strict()
  .transform((incident) => ({
    ...incident,
    strikerEndBatterIdAtIncident:
      incident.strikerEndBatterIdAtIncident ??
      incident.endOccupancy?.strikerEndBatterId,
    nonStrikerEndBatterIdAtIncident:
      incident.nonStrikerEndBatterIdAtIncident ??
      incident.endOccupancy?.nonStrikerEndBatterId,
  }));

const dismissalSchema = z
  .object({
    type: z.enum([
      "BOWLED",
      "CAUGHT",
      "LBW",
      "RUN_OUT",
      "STUMPED",
      "HIT_WICKET",
      "OBSTRUCTING_FIELD",
      "HIT_THE_BALL_TWICE",
    ]),
    dismissedPlayerId: z.string().min(1).optional(),
    playerId: z.string().min(1).optional(),
    primaryFielderId: z.string().min(1).optional(),
    fielderId: z.string().min(1).optional(),
    assistingFielderId: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((dismissal, context) => {
    if (
      dismissal.type !== "RUN_OUT" &&
      !dismissal.dismissedPlayerId &&
      !dismissal.playerId
    ) {
      context.addIssue({
        code: "custom",
        path: ["dismissedPlayerId"],
        message: "A dismissal must identify the dismissed player.",
      });
    }
    if (
      dismissal.dismissedPlayerId &&
      dismissal.playerId &&
      dismissal.dismissedPlayerId !== dismissal.playerId
    ) {
      context.addIssue({
        code: "custom",
        path: ["dismissedPlayerId"],
        message: "Dismissed player aliases must match.",
      });
    }
    if (
      dismissal.primaryFielderId &&
      dismissal.fielderId &&
      dismissal.primaryFielderId !== dismissal.fielderId
    ) {
      context.addIssue({
        code: "custom",
        path: ["primaryFielderId"],
        message: "Primary fielder aliases must match.",
      });
    }
  })
  .transform(
    ({
      dismissedPlayerId,
      playerId,
      primaryFielderId,
      fielderId,
      ...rest
    }) => ({
      ...rest,
      dismissedPlayerId: dismissedPlayerId ?? playerId,
      ...((primaryFielderId ?? fielderId)
        ? { primaryFielderId: primaryFielderId ?? fielderId }
        : {}),
    }),
  );

export const deliveryCommandSchema = z
  .object({
    strikerId: z.string().min(1),
    nonStrikerId: z.string().min(1),
    bowlerId: z.string().min(1),
    batterRuns: z
      .number()
      .int()
      .min(0)
      .max(MAX_BATTER_RUNS_PER_DELIVERY)
      .safe(),
    extras: z.array(deliveryExtraSchema).default([]),
    dismissal: dismissalSchema.nullable().optional().default(null),
    incident: dismissalIncidentSchema.optional(),
  })
  .strict();

export const preDeliveryRunOutSchema = z
  .object({
    bowlerId: z.string().min(1),
    dismissal: dismissalSchema,
    incident: dismissalIncidentSchema,
  })
  .strict();

import { z } from "zod";
import { PREDICTION_BUCKET_VALUES } from "../../modules/match/services/predictionBuckets.js";

export const publicMatchParamsSchema = z
  .object({
    publicId: z
      .string()
      .trim()
      .min(1, "publicId is required")
      .max(128, "publicId is too long")
      .regex(/^[a-zA-Z0-9_-]+$/, "publicId has invalid characters"),
  })
  .strict();

export const predictionBucketSchema = z.enum([...PREDICTION_BUCKET_VALUES]);

export const leaderboardQuerySchema = z
  .object({
    limit: z
      .string()
      .regex(/^\d+$/, "limit must be a positive integer")
      .transform(Number)
      .pipe(z.number().safe().int().min(1).max(100))
      .default("50"),
    cycleId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const chatHistoryQuerySchema = z
  .object({
    since: z
      .string()
      .regex(/^\d+$/, "since must be a non-negative integer")
      .transform(Number)
      .pipe(z.number().safe().int().min(0))
      .default("0"),
    limit: z
      .string()
      .regex(/^\d+$/, "limit must be a positive integer")
      .transform(Number)
      .pipe(z.number().safe().int().min(1).max(100))
      .default("50"),
  })
  .strict();

export const deliveryHistoryQuerySchema = z
  .object({
    afterSeq: z
      .string()
      .regex(/^\d+$/, "afterSeq must be a non-negative integer")
      .transform(Number)
      .pipe(z.number().safe().min(0))
      .optional(),
    beforeSeq: z
      .string()
      .regex(/^\d+$/, "beforeSeq must be a positive integer")
      .transform(Number)
      .pipe(z.number().safe().int().min(1))
      .optional(),
    limit: z
      .string()
      .regex(/^\d+$/, "limit must be a positive integer")
      .transform(Number)
      .pipe(z.number().safe().int().min(1).max(100))
      .default("20"),
  })
  .strict()
  .refine((query) => query.afterSeq === undefined || query.beforeSeq === undefined, {
    message: "Use either afterSeq or beforeSeq, not both.",
  });

import { z } from "zod";

export const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "name is required")
      .max(100, "name is too long"),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("email must be valid")
      .max(254, "email is too long"),
    password: z
      .string()
      .min(1, "password is required")
      .max(72, "password is too long"),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("email must be valid")
      .max(254, "email is too long"),
    password: z
      .string()
      .min(1, "password is required")
      .max(72, "password is too long"),
  })
  .strict();

import { config } from "../../../config/index.js";
import {
  hashPassword,
  PasswordValidationError,
  verifyPassword,
} from "./password.service.js";
import {
  createUser,
  findUserByEmail,
  UserRepositoryError,
} from "../repositories/user.repository.js";
import { mapSafeUser } from "../mappers/safeUser.mapper.js";
import { findLoginUserByEmail } from "../repositories/user.repository.js";
import { signAccessToken } from "./jwt.service.js";

export class AuthRegistrationError extends Error {
  constructor(message, code = "REGISTRATION_ERROR", status = 500, details) {
    super(message);
    this.name = "AuthRegistrationError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : email;
}

export async function registerUser(input, db, passwordOptions = {}) {
  const email = normalizeEmail(input.email);
  const existing = await findUserByEmail(email, db);
  if (existing) {
    throw new AuthRegistrationError(
      "An account with this email already exists.",
      "EMAIL_ALREADY_EXISTS",
      409,
    );
  }

  let passwordHash;
  try {
    passwordHash = await hashPassword(input.password, {
      rounds: passwordOptions.rounds ?? config.auth.bcryptRounds,
      maxBytes: passwordOptions.maxBytes ?? config.auth.passwordMaxBytes,
    });
  } catch (error) {
    if (error instanceof PasswordValidationError) {
      throw new AuthRegistrationError(
        error.message,
        error.code,
        400,
        error.details,
      );
    }
    throw error;
  }

  try {
    const user = await createUser(
      {
        name: input.name.trim(),
        email,
        passwordHash,
        role: "FAN",
      },
      db,
    );
    return mapSafeUser(user);
  } catch (error) {
    if (
      error instanceof UserRepositoryError &&
      error.code === "EMAIL_ALREADY_EXISTS"
    ) {
      throw new AuthRegistrationError(error.message, error.code, 409);
    }
    throw error;
  }
}

export async function loginUser(input, db, passwordOptions = {}) {
  const email = normalizeEmail(input.email);
  const user = await findLoginUserByEmail(email, db);
  let matches = false;
  if (user) {
    try {
      matches = await verifyPassword(input.password, user.passwordHash, {
        maxBytes: passwordOptions.maxBytes ?? config.auth.passwordMaxBytes,
      });
    } catch (error) {
      if (!(error instanceof PasswordValidationError)) {
        throw error;
      }
    }
  }

  if (!matches) {
    throw new AuthRegistrationError(
      "Invalid email or password.",
      "INVALID_CREDENTIALS",
      401,
    );
  }

  const safeUser = mapSafeUser(user);
  return {
    token: signAccessToken(safeUser),
    user: safeUser,
  };
}

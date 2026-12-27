import bcrypt from "bcryptjs";

export const DEFAULT_PASSWORD_MAX_BYTES = 72;
export const DEFAULT_BCRYPT_ROUNDS = 12;

export class PasswordValidationError extends Error {
  constructor(message, code = "INVALID_PASSWORD", details) {
    super(message);
    this.name = "PasswordValidationError";
    this.code = code;
    this.details = details;
  }
}

function passwordByteLength(value) {
  return Buffer.byteLength(value, "utf8");
}

export function validatePasswordInput(
  plainText,
  { maxBytes = DEFAULT_PASSWORD_MAX_BYTES } = {},
) {
  if (typeof plainText !== "string" || plainText.length === 0) {
    throw new PasswordValidationError(
      "Password is required.",
      "PASSWORD_REQUIRED",
      { field: "password" },
    );
  }

  const bytes = passwordByteLength(plainText);
  if (bytes > maxBytes) {
    throw new PasswordValidationError(
      `Password must not exceed ${maxBytes} UTF-8 bytes.`,
      "PASSWORD_TOO_LONG",
      { field: "password", maxBytes },
    );
  }

  return plainText;
}

export async function hashPassword(
  plainText,
  {
    rounds = DEFAULT_BCRYPT_ROUNDS,
    maxBytes = DEFAULT_PASSWORD_MAX_BYTES,
  } = {},
) {
  validatePasswordInput(plainText, { maxBytes });
  return bcrypt.hash(plainText, rounds);
}

export async function verifyPassword(
  plainText,
  encodedHash,
  { maxBytes = DEFAULT_PASSWORD_MAX_BYTES } = {},
) {
  validatePasswordInput(plainText, { maxBytes });
  if (typeof encodedHash !== "string" || encodedHash.length === 0) {
    return false;
  }
  try {
    return await bcrypt.compare(plainText, encodedHash);
  } catch {
    return false;
  }
}

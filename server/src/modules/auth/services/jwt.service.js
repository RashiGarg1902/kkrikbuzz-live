import jwt from "jsonwebtoken";
import { config } from "../../../config/index.js";

export class JwtError extends Error {
  constructor(message = "Unable to issue authentication token.", code = "JWT_ERROR") {
    super(message);
    this.name = "JwtError";
    this.code = code;
  }
}

export function signAccessToken(
  user,
  {
    secret = config.auth.jwtSecret,
    expiresInSeconds = config.auth.jwtExpiresInSeconds,
  } = {},
) {
  if (!user?.id || !user?.role) {
    throw new JwtError("Cannot issue token for an invalid identity.", "INVALID_JWT_SUBJECT");
  }
  return jwt.sign(
    { role: user.role },
    secret,
    {
      algorithm: "HS256",
      subject: user.id,
      expiresIn: expiresInSeconds,
    },
  );
}

export function verifyAccessToken(
  token,
  {
    secret = config.auth.jwtSecret,
  } = {},
) {
  if (typeof token !== "string" || token.length === 0) {
    throw new JwtError("Invalid authentication token.", "INVALID_TOKEN");
  }

  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      !["FAN", "ADMIN"].includes(payload.role)
    ) {
      throw new JwtError(
        "Invalid authentication token.",
        "INVALID_TOKEN",
      );
    }
    return {
      userId: payload.sub,
      role: payload.role,
    };
  } catch (error) {
    if (error instanceof JwtError) {
      throw error;
    }
    throw new JwtError("Invalid or expired authentication token.", "INVALID_TOKEN");
  }
}

import { AppError } from "../../lib/errors.js";
import { verifyAccessToken } from "../../modules/auth/services/jwt.service.js";

export function authenticateMiddleware({ jwtSecret } = {}) {
  return (req, _res, next) => {
    const header = req.get?.("authorization");
    if (typeof header !== "string") {
      return next(
        new AppError("Authentication required.", {
          statusCode: 401,
          code: "UNAUTHORIZED",
        }),
      );
    }

    const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
    if (!match) {
      return next(
        new AppError("Authentication required.", {
          statusCode: 401,
          code: "UNAUTHORIZED",
        }),
      );
    }

    try {
      req.auth = verifyAccessToken(match[1], jwtSecret ? { secret: jwtSecret } : {});
      return next();
    } catch {
      return next(
        new AppError("Authentication required.", {
          statusCode: 401,
          code: "UNAUTHORIZED",
        }),
      );
    }
  };
}

export function optionalAuthenticateMiddleware({ jwtSecret } = {}) {
  return (req, _res, next) => {
    const header = req.get?.("authorization");
    if (typeof header !== "string" || header.trim() === "") {
      return next();
    }

    const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
    if (!match) {
      return next(
        new AppError("Invalid authentication credentials.", {
          statusCode: 401,
          code: "UNAUTHORIZED",
        }),
      );
    }

    try {
      req.auth = verifyAccessToken(match[1], jwtSecret ? { secret: jwtSecret } : {});
      return next();
    } catch {
      return next(
        new AppError("Invalid authentication credentials.", {
          statusCode: 401,
          code: "UNAUTHORIZED",
        }),
      );
    }
  };
}

import { AppError } from "../../lib/errors.js";

export function requireRole(...allowedRoles) {
  const roles = new Set(allowedRoles);

  return (req, _res, next) => {
    if (!req.auth || typeof req.auth.role !== "string" || !roles.has(req.auth.role)) {
      return next(
        new AppError("Insufficient permissions.", {
          statusCode: 403,
          code: "FORBIDDEN",
        }),
      );
    }
    return next();
  };
}

export function requireAdmin() {
  return requireRole("ADMIN");
}

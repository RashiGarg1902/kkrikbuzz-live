import { randomUUID } from "node:crypto";
import {
  registerUser,
  AuthRegistrationError,
  loginUser,
} from "../services/auth.service.js";
import {
  AppError,
  ConflictError,
  ValidationError,
} from "../../../lib/errors.js";

export function authController({ db } = {}) {
  return async function signup(req, res, next) {
    const requestId = req.requestId || req.get?.("x-request-id") || randomUUID();
    try {
      const user = await registerUser(req.body, db);
      return res.status(201).json({
        data: { user },
        meta: { requestId },
      });
    } catch (error) {
      if (error instanceof AuthRegistrationError) {
        if (error.status === 409) {
          return next(new ConflictError(error.message, error.code));
        }
        if (error.status === 400) {
          return next(new ValidationError(error.message, error.details));
        }
        return next(
          new AppError(error.message, {
            statusCode: error.status,
            code: error.code,
          }),
        );
      }
      return next(error);
    }
  };
}

export function loginController({ db } = {}) {
  return async function login(req, res, next) {
    const requestId = req.requestId || req.get?.("x-request-id") || randomUUID();
    try {
      const result = await loginUser(req.body, db);
      return res.status(200).json({
        data: result,
        meta: { requestId },
      });
    } catch (error) {
      if (error instanceof AuthRegistrationError) {
        if (error.status === 401) {
          return next(
            new AppError(error.message, {
              statusCode: 401,
              code: error.code,
            }),
          );
        }
      }
      return next(error);
    }
  };
}

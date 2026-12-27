import { Router } from "express";
import { validateInput } from "../../../api/middleware/validate.middleware.js";
import { signupSchema, loginSchema } from "../../../api/schemas/auth.schemas.js";
import { authController, loginController } from "../controllers/auth.controller.js";
import { authenticateMiddleware } from "../../../api/middleware/authenticate.middleware.js";
import { requireAdmin } from "../../../api/middleware/authorize.middleware.js";

export function createAuthRouter({ db } = {}) {
  const router = Router();
  router.post(
    "/api/auth/signup",
    validateInput({ body: signupSchema }),
    authController({ db }),
  );
  router.post(
    "/api/auth/login",
    validateInput({ body: loginSchema }),
    loginController({ db }),
  );
  router.get(
    "/api/admin/access-check",
    authenticateMiddleware(),
    requireAdmin(),
    (_req, res) => res.status(200).json({
      data: { authorized: true },
    }),
  );
  return router;
}

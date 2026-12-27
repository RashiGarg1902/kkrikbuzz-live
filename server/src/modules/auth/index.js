export {
  DEFAULT_PASSWORD_MAX_BYTES,
  DEFAULT_BCRYPT_ROUNDS,
  PasswordValidationError,
  validatePasswordInput,
  hashPassword,
  verifyPassword,
} from "./services/password.service.js";
export {
  SAFE_USER_SELECT,
  mapSafeUser,
} from "./mappers/safeUser.mapper.js";
export {
  UserRepositoryError,
  findUserByEmail,
  createUser,
  findLoginUserByEmail,
} from "./repositories/user.repository.js";
export {
  AuthRegistrationError,
  normalizeEmail,
  registerUser,
  loginUser,
} from "./services/auth.service.js";
export {
  authController,
  loginController,
} from "./controllers/auth.controller.js";
export { createAuthRouter } from "./routes/auth.routes.js";
export {
  JwtError,
  signAccessToken,
  verifyAccessToken,
} from "./services/jwt.service.js";
export {
  authenticateMiddleware,
  optionalAuthenticateMiddleware,
} from "../../api/middleware/authenticate.middleware.js";
export {
  requireRole,
  requireAdmin,
} from "../../api/middleware/authorize.middleware.js";

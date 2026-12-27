import prisma from "../../../lib/prisma.js";
import { SAFE_USER_SELECT } from "../mappers/safeUser.mapper.js";

export class UserRepositoryError extends Error {
  constructor(message, code = "USER_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "UserRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export async function findUserByEmail(email, db = prisma) {
  return db.user.findUnique({
    where: { email },
    select: SAFE_USER_SELECT,
  });
}

export async function findLoginUserByEmail(email, db = prisma) {
  return db.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
    },
  });
}

export async function createUser(
  { name, email, passwordHash, role = "FAN" },
  db = prisma,
) {
  try {
    return await db.user.create({
      data: { name, email, passwordHash, role },
      select: SAFE_USER_SELECT,
    });
  } catch (error) {
    if (error?.code === "P2002") {
      throw new UserRepositoryError(
        "An account with this email already exists.",
        "EMAIL_ALREADY_EXISTS",
        error,
      );
    }
    throw error;
  }
}

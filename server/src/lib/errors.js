export class AppError extends Error {
  constructor(
    message,
    { statusCode = 500, code = "INTERNAL_ERROR", details, operational = true } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.operational = operational;
  }
}

export class ValidationError extends AppError {
  constructor(message = "The request is invalid.", details) {
    super(message, { statusCode: 400, code: "VALIDATION_ERROR", details });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found.", code = "NOT_FOUND") {
    super(message, { statusCode: 404, code });
  }
}

export class ConflictError extends AppError {
  constructor(message = "The request conflicts with existing data.", code = "CONFLICT") {
    super(message, { statusCode: 409, code });
  }
}

export class DependencyUnavailableError extends AppError {
  constructor(message = "A required dependency is unavailable.") {
    super(message, {
      statusCode: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
  }
}

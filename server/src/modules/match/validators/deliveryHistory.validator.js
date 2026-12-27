export class DeliveryHistoryValidationError extends Error {
  constructor(message, code = "INVALID_DELIVERY_HISTORY_QUERY", field) {
    super(message);
    this.name = "DeliveryHistoryValidationError";
    this.code = code;
    this.details = field ? { field } : undefined;
  }
}

export function validateDeliveryHistoryQuery(query = {}) {
  const rawAfterSeq = query.afterSeq ?? 0;
  const rawBeforeSeq = query.beforeSeq;
  const rawLimit = query.limit ?? 20;

  const afterSeq =
    typeof rawAfterSeq === "string" && /^\d+$/.test(rawAfterSeq)
      ? Number(rawAfterSeq)
      : rawAfterSeq;
  const limit =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Number(rawLimit)
      : rawLimit;
  const beforeSeq =
    typeof rawBeforeSeq === "string" && /^\d+$/.test(rawBeforeSeq)
      ? Number(rawBeforeSeq)
      : rawBeforeSeq;

  if (query.afterSeq !== undefined && beforeSeq !== undefined) {
    throw new DeliveryHistoryValidationError(
      "Use either afterSeq or beforeSeq, not both.",
      "INVALID_CURSOR",
    );
  }
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) {
    throw new DeliveryHistoryValidationError(
      "afterSeq must be a non-negative safe integer.",
      "INVALID_AFTER_SEQ",
      "afterSeq",
    );
  }
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new DeliveryHistoryValidationError(
      "limit must be a positive safe integer.",
      "INVALID_LIMIT",
      "limit",
    );
  }
  if (limit > 100) {
    throw new DeliveryHistoryValidationError(
      "limit cannot exceed 100.",
      "LIMIT_TOO_LARGE",
      "limit",
    );
  }

  if (beforeSeq !== undefined) {
    if (!Number.isSafeInteger(beforeSeq) || beforeSeq < 1) {
      throw new DeliveryHistoryValidationError(
        "beforeSeq must be a positive safe integer.",
        "INVALID_BEFORE_SEQ",
        "beforeSeq",
      );
    }
    return { beforeSeq, limit };
  }
  return { afterSeq, limit };
}

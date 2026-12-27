import { randomUUID } from "node:crypto";
import {
  validateDeliveryHistoryQuery,
  DeliveryHistoryValidationError,
} from "../validators/deliveryHistory.validator.js";
import { getDeliveryHistory, DeliveryHistoryError } from "../services/deliveryHistory.service.js";
import { AppError, NotFoundError, ValidationError } from "../../../lib/errors.js";

function requestId(req) {
  return req.get?.("x-request-id") || req.requestId || randomUUID();
}

export function deliveryHistoryController({ db } = {}) {
  return async function getDeliveryHistoryHandler(req, res, next) {
    const id = requestId(req);
    try {
      const query = validateDeliveryHistoryQuery(req.query);
      const history = await getDeliveryHistory(req.params.publicId, query, db);
      return res.status(200).json({
        data: { deliveries: history.deliveries },
        meta: { requestId: id, publicId: history.publicId, ...query },
      });
    } catch (error) {
      if (typeof next === "function") {
        if (error instanceof DeliveryHistoryValidationError) {
          return next(new ValidationError(error.message, error.details));
        }
        if (error instanceof DeliveryHistoryError) {
          if (error.status === 404) {
            return next(new NotFoundError(error.message, error.code));
          }
          return next(new AppError(error.message, {
            statusCode: error.status,
            code: error.code,
          }));
        }
        return next(error);
      }
      if (error instanceof DeliveryHistoryError) {
        return res.status(error.status).json({
          error: { code: error.code, message: error.message },
          meta: { requestId: id },
        });
      }
      if (["INVALID_AFTER_SEQ", "INVALID_BEFORE_SEQ", "INVALID_CURSOR", "INVALID_LIMIT", "LIMIT_TOO_LARGE"].includes(error?.code)) {
        return res.status(400).json({
          error: { code: error.code, message: error.message, details: error.details },
          meta: { requestId: id },
        });
      }
      return res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "Unable to retrieve delivery history." },
        meta: { requestId: id },
      });
    }
  };
}

import { z } from "zod";
import { ValidationError } from "../../lib/errors.js";

export function validateInput({ params, query, body } = {}) {
  return (req, _res, next) => {
    const fields = {};

    for (const [sourceName, schema] of [
      ["params", params],
      ["query", query],
      ["body", body],
    ]) {
      if (!schema) continue;
      const source = req[sourceName];
      const result = schema.safeParse(source ?? (sourceName === "body" ? {} : undefined));
      if (!result.success) {
        for (const issue of result.error.issues) {
          const path = [sourceName, ...issue.path].join(".");
          fields[path] = fields[path] ?? [];
          fields[path].push(issue.message);
        }
        continue;
      }
      if (sourceName === "query") {
        Object.defineProperty(req, "query", {
          value: result.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        req[sourceName] = result.data;
      }
    }

    if (Object.keys(fields).length > 0) {
      return next(
        new ValidationError("The request contains invalid input.", { fields }),
      );
    }
    return next();
  };
}

export function optionalUnknownFields(schema) {
  return schema;
}

export { z };

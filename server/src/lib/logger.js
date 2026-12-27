const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });
const SENSITIVE_KEY =
  /(authorization|cookie|password|passwd|secret|token|jwt|api[_-]?key|database[_-]?url|connection[_-]?string)/i;

function redact(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    return value
      .replace(/postgres(?:ql)?:\/\/[^@\s]+@[^\s]+/gi, "[REDACTED_DATABASE_URL]")
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer=[REDACTED]")
      .replace(/(authorization|cookie|password|passwd|secret|token|jwt|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen));
  }
  const result = {};
  for (const [key, nested] of Object.entries(value)) {
    result[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redact(nested, seen);
  }
  return result;
}

export function createLogger({
  level = "info",
  sink = (record) => console.log(JSON.stringify(record)),
} = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function write(severity, message, context = {}) {
    if (LEVELS[severity] < threshold) return;
    const record = {
      ...redact(context),
      timestamp: new Date().toISOString(),
      severity,
      message: redact(message),
    };
    try {
      sink(record);
    } catch {
      // Logging must not interrupt request processing.
    }
  }

  return {
    debug: (message, context) => write("debug", message, context),
    info: (message, context) => write("info", message, context),
    warn: (message, context) => write("warn", message, context),
    error: (message, context) => write("error", message, context),
    child: (context = {}) => ({
      debug: (message, childContext = {}) =>
        write("debug", message, { ...context, ...childContext }),
      info: (message, childContext = {}) =>
        write("info", message, { ...context, ...childContext }),
      warn: (message, childContext = {}) =>
        write("warn", message, { ...context, ...childContext }),
      error: (message, childContext = {}) =>
        write("error", message, { ...context, ...childContext }),
    }),
  };
}

export const logger = createLogger({
  level: "info",
});

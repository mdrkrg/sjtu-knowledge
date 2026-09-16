import pino from "pino";

const LEVELS = new Set(["debug", "info", "warn", "error", "silent"]);

/**
 * LOG_LEVEL overrides; tests default to silent so vitest output stays clean,
 * everything else logs info and above. An invalid value fails at startup.
 */
export function resolveLogLevel(env: NodeJS.ProcessEnv = process.env): string {
  const fallback = env.NODE_ENV === "test" ? "silent" : "info";
  const value = env.LOG_LEVEL ?? fallback;
  if (!LEVELS.has(value)) throw new Error(`Invalid LOG_LEVEL: ${value}`);
  return value;
}

/**
 * JSON lines on stdout. OAuth artifacts and credentials must never be logged;
 * the redact list is a backstop, callers still avoid passing them.
 */
export const logger = pino({
  level: resolveLogLevel(),
  base: { service: process.env.SERVICE_NAME ?? "know-log-portal" },
  redact: {
    paths: [
      "code",
      "state",
      "cookie",
      "access_token",
      "refresh_token",
      "*.access_token",
      "*.refresh_token",
      "*.code",
      "*.state",
    ],
    censor: "[REDACTED]",
  },
});

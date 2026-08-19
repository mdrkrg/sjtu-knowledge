import pino from "pino";
import type { LogLevel } from "./config.ts";

/**
 * A pino logger writing JSON lines to stdout, with an optional pretty
 * transport for terminal use (LOG_PRETTY). Messages below the configured
 * level are dropped; LOG_LEVEL defaults to info so debug traces are opt-in.
 */
export function createLogger(level: LogLevel, pretty: boolean): pino.Logger {
  return pino({
    level,
    ...(pretty ? { transport: { target: "pino-pretty" } } : {}),
  });
}

import { vi } from "vitest";

/** Stand-in for the pino logger with the method surface the app uses. */
export const testLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

/** Factory for `vi.mock("@/server/logger", mockPortalLogger)`. */
export function mockPortalLogger(): { logger: typeof testLogger } {
  return { logger: testLogger };
}

type Level = keyof typeof testLogger;

/** The last (fields, event) pair logged at the level, or null when silent. */
export function lastLog(level: Level): { fields: Record<string, unknown>; event: string } | null {
  const call = testLogger[level].mock.calls.at(-1);
  if (!call) return null;
  return { fields: call[0] as Record<string, unknown>, event: call[1] as string };
}

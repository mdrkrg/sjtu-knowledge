import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createOperationId,
  enterLogContext,
  errorFields,
  getLogContext,
  logger,
  runWithLogContext,
  setLogSinkForTests,
} from "./logging";

const records: Array<Record<string, unknown>> = [];

afterEach(() => {
  setLogSinkForTests();
  records.length = 0;
  vi.unstubAllEnvs();
});

describe("structured logging", () => {
  it("emits trusted envelope fields and preserves asynchronous context isolation", async () => {
    setLogSinkForTests((record) => records.push(record));
    await Promise.all([
      runWithLogContext({ request_id: "request-a", workspace_id: "1" }, async () => {
        await Promise.resolve();
        logger.info("request.completed", { request_id: "forged", status: 200 });
      }),
      runWithLogContext({ request_id: "request-b", workspace_id: "2" }, async () => {
        await Promise.resolve();
        logger.warn("request.completed", { status: 403 });
      }),
    ]);

    expect(records).toHaveLength(2);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          event: "request.completed",
          request_id: "request-a",
          workspace_id: "1",
          status: 200,
        }),
        expect.objectContaining({
          level: "warn",
          event: "request.completed",
          request_id: "request-b",
          workspace_id: "2",
          status: 403,
        }),
      ]),
    );
    expect(records.every((record) => typeof record.timestamp === "string")).toBe(true);
  });

  it("redacts nested secrets, strips line breaks, and safely normalizes unusual values", () => {
    setLogSinkForTests((record) => records.push(record));
    const circular: Record<string, unknown> = { authorization: "Bearer secret", count: 1n };
    circular.self = circular;
    logger.error("provider.failed", {
      password: "pw",
      nested: { apiKey: "key", cookie: "session=secret" },
      error: new Error("failed\nwith injected line"),
      circular,
    });

    const serialized = JSON.stringify(records[0]);
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("pw");
    expect(serialized).not.toContain("key");
    expect(serialized).not.toContain("\n");
    expect(records[0]).toMatchObject({
      password: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", cookie: "[REDACTED]" },
      circular: { authorization: "[REDACTED]", count: "1", self: "[Circular]" },
    });
  });

  it("never emits content fields and limits the serialized record size", () => {
    setLogSinkForTests((record) => records.push(record));
    logger.info("safe.event", {
      query: "private question",
      rewrite_query: "private rewrite",
      prompt: "private prompt",
      output: "private output",
      message: "x".repeat(30_000),
      status: 200,
    });

    const serialized = JSON.stringify(records[0]);
    expect(serialized).not.toContain("private");
    expect(Buffer.byteLength(serialized)).toBeLessThanOrEqual(16 * 1024);
    expect(records[0]).toMatchObject({
      query: "[REDACTED]",
      rewrite_query: "[REDACTED]",
      prompt: "[REDACTED]",
      output: "[REDACTED]",
      status: 200,
    });
  });

  it("filters records below LOG_LEVEL without evaluating a remote sink", () => {
    vi.stubEnv("LOG_LEVEL", "warn");
    setLogSinkForTests((record) => records.push(record));
    logger.info("ignored");
    logger.warn("kept");
    expect(records.map((record) => record.event)).toEqual(["kept"]);
  });

  it("creates operation IDs and extends the active context", async () => {
    await runWithLogContext({ request_id: "request" }, async () => {
      const operationId = createOperationId();
      await runWithLogContext({ operation_id: operationId }, async () => {
        expect(getLogContext()).toMatchObject({ request_id: "request", operation_id: operationId });
      });
    });
  });

  it("supports every severity and explicit context entry", () => {
    setLogSinkForTests((record) => records.push(record));
    enterLogContext({ request_id: "entered" });
    logger.debug("debug.event");
    logger.error("error.event");
    logger.fatal("fatal.event");
    expect(records.map(({ level }) => level)).toEqual(["debug", "error", "fatal"]);
    expect(records.every(({ request_id }) => request_id === "entered")).toBe(true);
  });

  it("formats Error and unknown failures as safe structured fields", () => {
    expect(errorFields(new TypeError("bad input"), "INVALID", false)).toMatchObject({
      error: { type: "TypeError", code: "INVALID", message: "bad input", retryable: false },
    });
    expect(errorFields("failure", "UNKNOWN", true)).toEqual({
      error: {
        type: "UnknownError",
        code: "UNKNOWN",
        message: "failure",
        retryable: true,
      },
    });
  });
});

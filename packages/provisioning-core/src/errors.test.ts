import { describe, expect, it } from "vitest";
import { describeError } from "./errors.js";

describe("describeError", () => {
  it("returns the message of a regular error", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
  });

  it("joins the causes of an aggregate error with an empty message", () => {
    const aggregate = new AggregateError([
      new Error("connect ECONNREFUSED ::1:5432"),
      new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    ]);
    expect(describeError(aggregate)).toBe(
      "connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432",
    );
  });

  it("falls back to the code when the message is empty", () => {
    const error = new Error();
    Object.assign(error, { code: "ECONNREFUSED" });
    expect(describeError(error)).toBe("ECONNREFUSED");
  });

  it("falls back to the name when nothing else is available", () => {
    expect(describeError(new Error())).toBe("Error");
  });
});

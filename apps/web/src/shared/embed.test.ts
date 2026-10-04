import { afterEach, describe, expect, it } from "vitest";
import { isEmbeddedInIframe } from "./embed";

const originalTop = Object.getOwnPropertyDescriptor(window, "top");

function setTop(value: unknown) {
  Object.defineProperty(window, "top", { value, configurable: true });
}

describe("isEmbeddedInIframe", () => {
  afterEach(() => {
    if (originalTop) Object.defineProperty(window, "top", originalTop);
  });

  it("is false in a top-level document", () => {
    setTop(window);
    expect(isEmbeddedInIframe()).toBe(false);
  });

  it("is true when window.top is a foreign frame", () => {
    setTop({ framed: true });
    expect(isEmbeddedInIframe()).toBe(true);
  });

  it("treats an unreadable window.top as embedded", () => {
    Object.defineProperty(window, "top", {
      configurable: true,
      get() {
        throw new Error("cross-origin frame");
      },
    });
    expect(isEmbeddedInIframe()).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { bubblePosition, clipRect } from "./geometry";

const viewport = { left: 0, top: 0, width: 1280, height: 720 };
const bubble = { width: 340, height: 190 };

describe("guide positioning", () => {
  it("places a bubble above a composer and beside a tall source", () => {
    expect(
      bubblePosition({ left: 400, top: 600, width: 400, height: 100 }, bubble, viewport, false),
    ).toEqual({ left: "400px", top: "398px" });
    expect(
      bubblePosition({ left: 900, top: 100, width: 380, height: 550 }, bubble, viewport, false),
    ).toEqual({ left: "548px", top: "100px" });
  });

  it("docks in the visible viewport, including zoom offsets", () => {
    const visible = { left: 50, top: 30, width: 390, height: 600 };
    expect(
      bubblePosition({ left: 600, top: -50, width: 40, height: 30 }, bubble, visible, true),
    ).toEqual({ left: "88px", top: "428px" });
  });

  it("clips spotlight bounds instead of overflowing the viewport", () => {
    expect(clipRect({ left: -10, top: -10, width: 2000, height: 2000 }, viewport)).toEqual(
      viewport,
    );
    expect(clipRect({ left: 2000, top: 2000, width: 10, height: 10 }, viewport)).toEqual({
      left: 1280,
      top: 720,
      width: 0,
      height: 0,
    });
  });
});

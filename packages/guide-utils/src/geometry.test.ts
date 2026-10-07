import { describe, expect, it } from "vitest";
import {
  bubblePosition,
  clipRect,
  type GuideDock,
  type GuideRect,
  guideDock,
  rectStyle,
  rectVariables,
  sceneRect,
} from "./geometry.js";

const viewport: GuideRect = { left: 0, top: 0, width: 1280, height: 720 };
const bubble = { width: 340, height: 190 };
const fixed = (docked: boolean): GuideDock => ({ docked, side: false });

describe("bubblePosition", () => {
  it("places the bubble above a composer and beside a tall source", () => {
    expect(
      bubblePosition(
        { left: 400, top: 600, width: 400, height: 100 },
        bubble,
        viewport,
        fixed(false),
      ),
    ).toEqual({ left: 400, top: 398 });
    expect(
      bubblePosition(
        { left: 900, top: 100, width: 380, height: 550 },
        bubble,
        viewport,
        fixed(false),
      ),
    ).toEqual({ left: 548, top: 100 });
  });

  it("docks in the visible viewport, including zoom offsets", () => {
    const visible: GuideRect = { left: 50, top: 30, width: 390, height: 600 };
    expect(
      bubblePosition({ left: 600, top: -50, width: 40, height: 30 }, bubble, visible, fixed(true)),
    ).toEqual({ left: 88, top: 428 });
  });

  it.each([
    { left: 0, top: 0, width: 1440, height: 900 },
    { left: 0, top: 0, width: 390, height: 844 },
    { left: 0, top: 0, width: 720, height: 360 },
    { left: 12, top: 24, width: 320, height: 568 },
  ] satisfies GuideRect[])("keeps the scene and bubble inside the viewport: %j", (view) => {
    const size = { width: Math.min(view.width - 24, view.height < 480 ? 260 : 340), height: 240 };
    const dock = guideDock(view);
    const scene = sceneRect(view, size, dock);
    const target = { ...scene, width: 100, height: 32 };
    const position = bubblePosition(target, size, view, dock);
    expect(scene.left).toBeGreaterThanOrEqual(view.left);
    expect(scene.top).toBeGreaterThanOrEqual(view.top);
    expect(scene.left + scene.width).toBeLessThanOrEqual(view.left + view.width);
    expect(scene.top + scene.height).toBeLessThanOrEqual(view.top + view.height);
    expect(position.left).toBeGreaterThanOrEqual(view.left);
    expect(position.top).toBeGreaterThanOrEqual(view.top);
    expect(position.left + size.width).toBeLessThanOrEqual(view.left + view.width);
    expect(position.top + size.height).toBeLessThanOrEqual(view.top + view.height);
    if (dock.docked) {
      expect(
        scene.left + scene.width <= position.left || scene.top + scene.height <= position.top,
      ).toBe(true);
    }
  });
});

describe("clipRect", () => {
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

describe("rect serialization", () => {
  const rect: GuideRect = { left: 1, top: 2, width: 3, height: 4 };

  it("offsets with absolute pixel styles", () => {
    expect(rectStyle(rect)).toEqual({ left: "1px", top: "2px", width: "3px", height: "4px" });
  });

  it("publishes custom properties for CSS-driven layout", () => {
    expect(rectVariables(rect)).toEqual({
      "--guide-x": "1px",
      "--guide-y": "2px",
      "--guide-width": "3px",
      "--guide-height": "4px",
    });
  });
});

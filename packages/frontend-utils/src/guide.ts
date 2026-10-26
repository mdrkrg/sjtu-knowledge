/**
 * `@sjtu-knowledge/frontend-utils/guide`: pure geometry that keeps the tutorial
 * bubble, spotlight, and scene box inside the visible viewport.
 */

export interface GuideRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GuideBubbleSize {
  width: number;
  height: number;
}

/** Whether the guide scene and bubble must dock against the viewport edges. */
export interface GuideDock {
  docked: boolean;
  side: boolean;
}

const GAP = 12;
const MAX_SCENE_WIDTH = 1200;

/**
 * Docking thresholds for the narrow or short viewports the guides support.
 * Callers with their own layout breakpoints (the web guide docks below 1280px)
 * pass an explicit {@link GuideDock} instead.
 */
export function guideDock(viewport: GuideRect): GuideDock {
  return {
    side: viewport.height < 480 && viewport.width >= 480,
    docked: viewport.width < 1100 || viewport.height < 600,
  };
}

export const rectStyle = (rect: GuideRect) => ({
  left: `${rect.left}px`,
  top: `${rect.top}px`,
  width: `${rect.width}px`,
  height: `${rect.height}px`,
});

export const rectVariables = (rect: GuideRect) => ({
  "--guide-x": `${rect.left}px`,
  "--guide-y": `${rect.top}px`,
  "--guide-width": `${rect.width}px`,
  "--guide-height": `${rect.height}px`,
});

export function clipRect(rect: GuideRect, bounds: GuideRect): GuideRect {
  const left = Math.max(bounds.left, Math.min(rect.left, bounds.left + bounds.width));
  const top = Math.max(bounds.top, Math.min(rect.top, bounds.top + bounds.height));
  return {
    left,
    top,
    width: Math.max(0, Math.min(rect.left + rect.width, bounds.left + bounds.width) - left),
    height: Math.max(0, Math.min(rect.top + rect.height, bounds.top + bounds.height) - top),
  };
}

/** The in-place scene box: centered when there is room, docked top-left when not. */
export function sceneRect(
  viewport: GuideRect,
  bubble: GuideBubbleSize,
  dock: GuideDock,
): GuideRect {
  const width = Math.max(
    0,
    Math.min(MAX_SCENE_WIDTH, viewport.width - (dock.side ? bubble.width + GAP * 3 : GAP * 2)),
  );
  return {
    left: viewport.left + (dock.docked ? GAP : (viewport.width - width) / 2),
    top: viewport.top + GAP,
    width,
    height: Math.max(
      0,
      viewport.height - (dock.docked && !dock.side ? bubble.height + GAP * 3 : GAP * 2),
    ),
  };
}

/**
 * Preferred bubble placement: below, above, then beside the target, falling back
 * to a docked corner. The result is clamped into the viewport.
 */
export function bubblePosition(
  target: GuideRect,
  bubble: GuideBubbleSize,
  viewport: GuideRect,
  dock: GuideDock,
): { left: number; top: number } {
  const right = viewport.left + viewport.width;
  const bottom = viewport.top + viewport.height;
  const candidates = [
    { left: target.left, top: target.top + target.height + GAP },
    { left: target.left, top: target.top - bubble.height - GAP },
    { left: target.left - bubble.width - GAP, top: target.top },
    { left: target.left + target.width + GAP, top: target.top },
  ];
  const position = dock.docked
    ? {
        left: right - bubble.width - GAP,
        top: dock.side ? viewport.top + GAP : bottom - bubble.height - GAP,
      }
    : (candidates.find(
        (candidate) =>
          candidate.left >= viewport.left + GAP &&
          candidate.left + bubble.width <= right - GAP &&
          candidate.top >= viewport.top + GAP &&
          candidate.top + bubble.height <= bottom - GAP,
      ) ?? candidates[0]);
  return {
    left: Math.max(viewport.left + GAP, Math.min(position.left, right - bubble.width - GAP)),
    top: Math.max(viewport.top + GAP, Math.min(position.top, bottom - bubble.height - GAP)),
  };
}

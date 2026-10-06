export interface GuideRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const rectStyle = (rect: GuideRect) => ({
  left: `${rect.left}px`,
  top: `${rect.top}px`,
  width: `${rect.width}px`,
  height: `${rect.height}px`,
});

export function clipRect(rect: GuideRect, viewport: GuideRect): GuideRect {
  const left = Math.max(viewport.left, Math.min(rect.left, viewport.left + viewport.width));
  const top = Math.max(viewport.top, Math.min(rect.top, viewport.top + viewport.height));
  return {
    left,
    top,
    width: Math.max(0, Math.min(rect.left + rect.width, viewport.left + viewport.width) - left),
    height: Math.max(0, Math.min(rect.top + rect.height, viewport.top + viewport.height) - top),
  };
}

export function bubblePosition(
  target: GuideRect,
  bubble: { width: number; height: number },
  viewport: GuideRect,
  docked: boolean,
) {
  const gap = 12;
  const right = viewport.left + viewport.width;
  const bottom = viewport.top + viewport.height;
  const clampX = (x: number) =>
    Math.max(viewport.left + gap, Math.min(x, right - bubble.width - gap));
  const clampY = (y: number) =>
    Math.max(viewport.top + gap, Math.min(y, bottom - bubble.height - gap));
  const candidates = [
    { left: target.left, top: target.top + target.height + gap },
    { left: target.left, top: target.top - bubble.height - gap },
    { left: target.left - bubble.width - gap, top: target.top },
    { left: target.left + target.width + gap, top: target.top },
  ];
  const position = docked
    ? { left: right - bubble.width - gap, top: bottom - bubble.height - gap }
    : (candidates.find(
        (candidate) =>
          candidate.left >= viewport.left + gap &&
          candidate.left + bubble.width <= right - gap &&
          candidate.top >= viewport.top + gap &&
          candidate.top + bubble.height <= bottom - gap,
      ) ?? candidates[0]);
  return { left: `${clampX(position.left)}px`, top: `${clampY(position.top)}px` };
}

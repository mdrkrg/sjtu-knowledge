import { expect, type Page } from "@playwright/test";

/**
 * The Portal must never overflow the viewport horizontally; content that cannot
 * fit (e.g. the roster table) scrolls inside its own container instead.
 */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.locator("html").evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

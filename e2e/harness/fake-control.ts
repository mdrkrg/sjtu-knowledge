import type { FakeCanvasSeedResult, FakeCanvasSeedSpec } from "../fakes/canvas";
import type { E2eConfig } from "./config";

/** Seed the fake Canvas with a per-test fixture world (seed appends, it does not replace). */
export async function seedCanvas(
  config: E2eConfig,
  spec: FakeCanvasSeedSpec,
): Promise<FakeCanvasSeedResult> {
  const response = await fetch(`${config.canvasBaseUrl}/__test/seed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(spec),
  });
  if (!response.ok) {
    throw new Error(`canvas seed failed: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as FakeCanvasSeedResult;
}

/** Switch the fake Canvas auto-consent user (by Canvas user id). */
export async function configureCanvasLogin(
  config: E2eConfig,
  canvasUserId: number | null,
): Promise<void> {
  await postJson(`${config.canvasBaseUrl}/__test/config`, { loginAsUserId: canvasUserId });
}

/**
 * Drop the fake Canvas enrollments of one user in one course, modelling a
 * drop/conclusion; the next roster sweep treats absence as "left".
 */
export async function dropCanvasEnrollments(
  config: E2eConfig,
  courseId: number,
  userEmail: string,
): Promise<void> {
  await postJson(`${config.canvasBaseUrl}/__test/enrollments/drop`, {
    courseId,
    userEmail,
  });
}

async function postJson(url: string, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`canvas control call failed: ${response.status} ${await response.text()}`);
  }
}

export async function resetFakeCanvas(config: E2eConfig): Promise<void> {
  await postControl(config.canvasBaseUrl);
}

export async function resetFakeWeknora(config: E2eConfig): Promise<void> {
  await postControl(config.weknoraBaseUrl);
}

async function postControl(base: string): Promise<void> {
  const response = await fetch(`${base}/__test/reset`, { method: "POST" });
  if (!response.ok) {
    throw new Error(`fake reset failed: ${response.status} ${await response.text()}`);
  }
}

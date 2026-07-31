import { expect, type Page, test } from "@playwright/test";

const controlUrl = "http://127.0.0.1:4275";
const partialMarker = "E2E_PARTIAL_MARKER";
const durableAnswer = "E2E_DURABLE_ANSWER";

type ProviderRequest = {
  id: number;
  mode: "before-first" | "partial" | "complete";
  aborted: boolean;
  completed: boolean;
};

type HarnessState = {
  nextMode: ProviderRequest["mode"];
  answerRequests: ProviderRequest[];
  logs: Array<{ event?: string }>;
};

type SessionDetail = {
  active_turn: { id: string; status: string } | null;
  messages: {
    items: Array<{
      role: "user" | "assistant";
      turn_status: "pending" | "streaming" | "completed" | "failed" | "cancelled" | null;
      parts: Array<{ type: string; text: string }>;
    }>;
  };
};

async function harnessState(): Promise<HarnessState> {
  const response = await fetch(`${controlUrl}/__control/state`);
  expect(response.ok).toBe(true);
  return (await response.json()) as HarnessState;
}

async function setMode(mode: ProviderRequest["mode"]): Promise<void> {
  const response = await fetch(`${controlUrl}/__control/mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  expect(response.ok).toBe(true);
}

async function waitForProviderRequest(
  mode: ProviderRequest["mode"],
  afterId = 0,
): Promise<ProviderRequest> {
  let matched: ProviderRequest | undefined;
  await expect
    .poll(async () => {
      matched = (await harnessState()).answerRequests.find(
        (request) => request.id > afterId && request.mode === mode,
      );
      return matched;
    })
    .toBeDefined();
  return matched as ProviderRequest;
}

async function expectProviderAborted(requestId: number): Promise<void> {
  await expect
    .poll(async () => {
      const request = (await harnessState()).answerRequests.find(({ id }) => id === requestId);
      return request?.aborted;
    })
    .toBe(true);
}

async function fetchSession(page: Page, sessionId: string): Promise<SessionDetail> {
  const result = await page.evaluate(async (id) => {
    const response = await fetch(`/api/sessions/${id}?message_limit=50`);
    return {
      ok: response.ok,
      status: response.status,
      body: (await response.json()) as { data?: SessionDetail; error?: unknown },
    };
  }, sessionId);
  expect(result.ok, `Session detail request failed with ${result.status}`).toBe(true);
  return result.body.data as SessionDetail;
}

async function sendQuestion(page: Page, question: string): Promise<void> {
  await page.getByRole("textbox", { name: "消息内容" }).fill(question);
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByRole("button", { name: "回复中" })).toBeVisible();
}

test("APP-E2E-005 recovers after disconnecting before and during streamed output", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "邮箱" }).fill("stream-recovery@example.test");
  await page.getByLabel("密码").fill("stream-recovery-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "消息内容" })).toBeVisible();

  let sessionId: string | undefined;
  page.on("request", (request) => {
    const match = new URL(request.url()).pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
    if (request.method() === "POST" && match) sessionId = match[1];
  });

  const beforeFirstQuestion = `APP-E2E-005-before-first-${Date.now()}`;
  await setMode("before-first");
  await sendQuestion(page, beforeFirstQuestion);
  const beforeFirstRequest = await waitForProviderRequest("before-first");
  expect(sessionId).toBeDefined();
  await page.reload();
  await expectProviderAborted(beforeFirstRequest.id);
  await expect(page.getByRole("button", { name: "发送" })).toBeVisible();

  let detail = await fetchSession(page, sessionId as string);
  expect(detail.active_turn).toBeNull();
  expect(
    detail.messages.items.find((message) =>
      message.parts.some((part) => part.text.includes(beforeFirstQuestion)),
    )?.turn_status,
  ).toBe("cancelled");

  const partialQuestion = `APP-E2E-005-partial-${Date.now()}`;
  await setMode("partial");
  await sendQuestion(page, partialQuestion);
  const partialRequest = await waitForProviderRequest("partial", beforeFirstRequest.id);
  await expect(page.getByText(partialMarker, { exact: false })).toBeVisible();
  await page.reload();
  await expectProviderAborted(partialRequest.id);
  await expect(page.getByText(partialMarker, { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "发送" })).toBeVisible();

  detail = await fetchSession(page, sessionId as string);
  expect(detail.active_turn).toBeNull();
  expect(
    detail.messages.items.find((message) =>
      message.parts.some((part) => part.text.includes(partialQuestion)),
    )?.turn_status,
  ).toBe("cancelled");

  const completedQuestion = `APP-E2E-005-complete-${Date.now()}`;
  await setMode("complete");
  await sendQuestion(page, completedQuestion);
  await expect(page.getByText(durableAnswer, { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "发送" })).toBeVisible();

  detail = await fetchSession(page, sessionId as string);
  expect(detail.active_turn).toBeNull();
  expect(
    detail.messages.items.filter((message) => message.turn_status === "cancelled"),
  ).toHaveLength(2);
  expect(
    detail.messages.items.filter((message) => message.turn_status === "completed"),
  ).toHaveLength(2);
  expect(
    detail.messages.items.filter(
      (message) =>
        message.role === "assistant" &&
        message.parts.some((part) => part.text.includes(durableAnswer)),
    ),
  ).toHaveLength(1);
  expect(
    detail.messages.items.some(
      (message) =>
        message.role === "assistant" &&
        message.parts.some((part) => part.text.includes(partialMarker)),
    ),
  ).toBe(false);

  await expect
    .poll(
      async () =>
        (await harnessState()).logs.filter(({ event }) => event === "message.generation.cancelled")
          .length,
    )
    .toBeGreaterThanOrEqual(2);
});

import { request as httpRequest } from "node:http";
import { expect, test } from "@playwright/test";
import { parsePortalAction, startPortalControl } from "../dev/portal-control.ts";

const POLL_ACTION = { type: "command", command: "poll-once" };

async function createControlClient(origin: string) {
  const root = await fetch(origin);
  const cookie = root.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    cookie,
    post: (action: unknown, overrides: Record<string, string> = {}) =>
      fetch(`${origin}/api/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: cookie,
          ...overrides,
        },
        body: JSON.stringify(action),
      }),
    state: async () =>
      (await (await fetch(`${origin}/api/state`, { headers: { Cookie: cookie } })).json()) as {
        job: { status: string };
      },
  };
}

test("action schema accepts known actions without browser-supplied arguments", () => {
  expect(parsePortalAction(POLL_ACTION)).toEqual(POLL_ACTION);
  expect(parsePortalAction({ type: "reset", mode: "gallery", confirm: true })).toEqual({
    type: "reset",
    mode: "gallery",
  });
  for (const input of [
    { ...POLL_ACTION, argv: ["--loop"] },
    { type: "reset", mode: "gallery" },
    { ...POLL_ACTION, command: "retention-cleanup" },
  ])
    expect(() => parsePortalAction(input)).toThrow();
});

test("loopback HTTP requires its Host, Origin, and session cookie", async () => {
  let calls = 0;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {
      calls++;
    },
  });
  try {
    const controlClient = await createControlClient(control.origin);
    expect(controlClient.cookie).toMatch(/^portal_sandbox_session=/u);
    const root = await fetch(control.origin);
    expect(root.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    expect((await controlClient.post(POLL_ACTION, { Origin: "http://evil.local" })).status).toBe(
      403,
    );
    expect((await controlClient.post(POLL_ACTION, { Cookie: "" })).status).toBe(403);
    // fetch overwrites Host; use the raw HTTP client to exercise DNS-rebinding protection.
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(control.origin, { headers: { Host: "evil.local" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    expect(badHost).toBe(403);
    expect(calls).toBe(0);
  } finally {
    await control.close();
  }
});

test("concurrent actions serialize and report execution failures", async () => {
  let release = () => {};
  let calls = 0;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {
      calls++;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      throw new Error("fixture failure");
    },
  });
  try {
    const controlClient = await createControlClient(control.origin);
    const responses = await Promise.all([
      controlClient.post(POLL_ACTION),
      controlClient.post(POLL_ACTION),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);
    expect(calls).toBe(1);
    expect((await controlClient.state()).job.status).toBe("running");
    release();
    await expect.poll(async () => (await controlClient.state()).job.status).toBe("failed");
  } finally {
    release();
    await control.close();
  }
});

test("close aborts and awaits in-flight execution", async () => {
  let aborted = false;
  const control = await startPortalControl({
    port: 0,
    page: "console",
    state: () => ({ mode: "interactive", courses: [], ready: true }),
    execute: async (_action, _output, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            setTimeout(resolve, 50);
          },
          { once: true },
        ),
      );
    },
  });
  const controlClient = await createControlClient(control.origin);
  expect((await controlClient.post(POLL_ACTION)).status).toBe(202);
  await control.close();
  expect(aborted).toBe(true);
  await expect(fetch(control.origin)).rejects.toThrow();
});
